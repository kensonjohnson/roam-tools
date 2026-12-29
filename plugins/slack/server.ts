import { contribute, defineFacet, invalid, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { readMessages, SlackError } from "./api.ts";
import { Connection, flow, type Result } from "./contract.ts";
import { messages } from "./messages.ts";
import { refresh, signIn, validGrant } from "./oauth.ts";
import { slackPlugin } from "./plugin.ts";

// A connection stays pinned to its first Slack team, even when disconnected.
const Saved = slackPlugin.thingValue(Connection, "saved", {
	version: 1,
	schema: obj({ team: str(), token: str() }),
	empty: { team: "", token: "" },
});
export default defineFacet((host) => {
	contribute(host, slackPlugin.id("sign-in"), (self) => self.contribute(CredentialFlows, [signIn]));
	// One call per connection so two readers cannot spend the same rotating refresh token.
	const busy = new Set<string>();
	thingServer(host, Connection, {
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
					if (stored.value.value.token) throw invalid("args", "Disconnect before signing in again.");
					const signs = await ctx.get(CredentialSignIns, { person: person() });
					return signs.start(
						{
							flow,
							thing,
							method: "oauth",
							...(ctx.admittedOrigin ? { browserOrigin: ctx.admittedOrigin } : {}),
						},
						ctx,
					);
				},
				signIn: async ({ attempt }, ctx) => {
					const vault = await ctx.get(Secrets, {});
					const { token, metadata: team } = await saveSignInCredential(
						{ attempt, flow, thing, person: person(), binding: "thing" },
						(value) => {
							if (!validGrant(value)) throw invalid("args", "Invalid Slack sign-in.");
							return { value, metadata: value.team };
						},
						ctx,
					);
					let accepted = false;
					await stored.update((current) => {
						accepted = !current.token && (!current.team || current.team === team);
						return accepted ? { team, token } : current;
					}, ctx);
					if (!accepted) {
						await vault.remove({ thing, token }, ctx);
						throw invalid("args", "Slack connection conflict.", { message: messages.message("conflict") });
					}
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
					if (caller.kind !== "agent" || caller.session !== workspace)
						return { kind: "error", code: "access_denied" };
					const { team, token } = stored.value.value;
					if (!token) return { kind: "error", code: "not_connected" };
					if (busy.has(thing)) return { kind: "error", code: "busy" };
					busy.add(thing);
					try {
						const secrets = await ctx.get(Secrets, {});
						const binding = { thing, token };
						return await withSecret(
							secrets,
							binding,
							async (bytes) => {
								const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
								if (!validGrant(value) || value.team !== team) throw new SlackError("reconnect");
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
								const answer = await readMessages(input, team, access, ctx.abortSignal);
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
						busy.delete(thing);
					}
				},
			};
		},
	});
});
