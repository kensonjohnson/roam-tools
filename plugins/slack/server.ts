import { contribute, defineFacet, invalid, obj, str } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { readMessages } from "./api.ts";
import { Connection, flow, type Result } from "./contract.ts";
import { readFile } from "./files.ts";
import { messages } from "./messages.ts";
import { refresh, signIn, validGrant } from "./oauth.ts";
import { slackPlugin } from "./plugin.ts";
import { record, SlackError } from "./transport.ts";

// A connection stays pinned to its first Slack team, even when disconnected.
const Saved = slackPlugin.thingValue(Connection, "saved", {
	version: 1,
	schema: obj({ team: str(), token: str() }),
	empty: { team: "", token: "" },
});
export default defineFacet((host) => {
	contribute(host, slackPlugin.id("sign-in"), (self) => self.contribute(CredentialFlows, [signIn]));
	// Only Slack API calls can spend a rotating refresh token. Local workspace lookups need no lock.
	const busy = new Set<string>();
	thingServer(host, Connection, {
		// A v1 caller expects only public messages. Never send it the expanded results.
		accepts: {
			1: {
				methods: {
					readMessages: {
						args: () => ({ kind: "legacy" }),
						result: () => ({ kind: "error", code: "access_denied" }),
					},
				},
			},
			2: {
				methods: {
					readMessages: {
						result: (result) => {
							if (result.kind !== "download" && result.kind !== "error") return result;
							const { cleanupWarning: _warning, ...previous } = result;
							return previous;
						},
					},
				},
			},
		},
		values: [Saved],
		implement: ({ self, thing, workspace, caller }) => {
			const stored = Saved.at(self, thing);
			function person() {
				if (caller.kind !== "person") throw invalid("args", "Only a person can manage Slack.");
				return caller.person;
			}
			return {
				team: () => self.derive([stored.value], ([value]) => (value.token ? value.team : "")),
				startSignIn: async (_input, ctx) => {
					const previous = stored.value.value.token;
					const target = previous
						? await withSecret(
								await ctx.get(Secrets, {}),
								{ thing, token: previous },
								(bytes) => {
									const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
									if (!validGrant(value)) throw invalid("args", "Disconnect before signing in again.");
									return {
										key: "reconnect",
										value: { client: value.client, team: value.team, user: value.user, previous },
									};
								},
								ctx,
							)
						: undefined;
					const signs = await ctx.get(CredentialSignIns, { person: person() });
					return signs.start(
						{
							flow,
							thing,
							method: "oauth",
							...(target ? { target } : {}),
							...(ctx.admittedOrigin ? { browserOrigin: ctx.admittedOrigin } : {}),
						},
						ctx,
					);
				},
				signIn: async ({ attempt }, ctx) => {
					const vault = await ctx.get(Secrets, {});
					const {
						token,
						metadata: { team, previous },
					} = await saveSignInCredential(
						{ attempt, flow, thing, person: person(), binding: "thing" },
						(value) => {
							if (!record(value) || typeof value.previous !== "string")
								throw invalid("args", "Invalid Slack sign-in.");
							const { previous, ...credential } = value;
							if (!validGrant(credential)) throw invalid("args", "Invalid Slack sign-in.");
							return { value: credential, metadata: { team: credential.team, previous } };
						},
						ctx,
					);
					let accepted = false;
					await stored.update((current) => {
						accepted = current.token === previous && (!current.team || current.team === team);
						return accepted ? { team, token } : current;
					}, ctx);
					if (!accepted) {
						await vault.remove({ thing, token }, ctx);
						throw invalid("args", "Slack connection conflict.", { message: messages.message("conflict") });
					}
					if (previous) await vault.remove({ thing, token: previous }, ctx);
					return null;
				},
				disconnect: async (_input, ctx) => {
					person();
					let token = "";
					await stored.update((current) => {
						token = current.token;
						return { team: current.team, token: "" };
					}, ctx);
					if (token) await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
					return null;
				},
				readMessages: async (input, ctx): Promise<Result> => {
					// A known ID must not bypass a hidden connection via its original project.
					if (caller.kind !== "agent" || caller.session !== workspace || input.kind === "legacy")
						return { kind: "error", code: "access_denied" };
					const { team, token } = stored.value.value;
					if (!token) return { kind: "error", code: "not_connected" };
					if (input.kind !== "workspace") {
						if (busy.has(thing)) return { kind: "error", code: "busy" };
						busy.add(thing);
					}
					try {
						const canSave = async () => {
							const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
							return (
								device !== "" &&
								machineAvailable(
									caller,
									await machineAnswer(await ctx.get(Things, {}), workspace, device, caller, ctx),
								) &&
								stored.value.value.token === token
							);
						};
						if (input.kind === "download" && !(await canSave())) throw new SlackError("access_denied");
						const secrets = await ctx.get(Secrets, {});
						const binding = { thing, token };
						return await withSecret(
							secrets,
							binding,
							async (bytes) => {
								const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
								if (!validGrant(value) || value.team !== team) throw new SlackError("reconnect");
								if (input.kind === "workspace")
									return { kind: "workspace", teamId: team, name: value.name ?? team, userId: value.user };
								let access = value.access;
								if (value.expires && value.expires <= Date.now() + 60000) {
									const next = await refresh(value, ctx.abortSignal);
									const encoded = new TextEncoder().encode(JSON.stringify(next));
									try {
										await secrets.replace({ ...binding, value: encoded }, ctx);
									} finally {
										encoded.fill(0);
									}
									access = next.access;
								}
								if (stored.value.value.token !== token) throw new SlackError("not_connected");
								const answer =
									input.kind === "file" || input.kind === "download"
										? await readFile(input, team, access, ctx.abortSignal, canSave)
										: await readMessages(input, team, access, ctx.abortSignal);
								if (stored.value.value.token !== token) throw new SlackError("not_connected");
								return answer;
							},
							ctx,
						);
					} catch (error) {
						return error instanceof SlackError
							? error.failure
							: { kind: "error", code: "credentials_unavailable" };
					} finally {
						if (input.kind !== "workspace") busy.delete(thing);
					}
				},
			};
		},
	});
});
