import { createHash, randomBytes } from "node:crypto";
import { listenForLoopbackSignIn, waitForLoopbackSignIn } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, returnPageHtml } from "@earendil-works/pi-roam/v1/server/auth";
import { flow } from "./contract.ts";
import { redirectUrl, scopes } from "./manifest.ts";
import { messages } from "./messages.ts";
import { record, SlackError, slack } from "./transport.ts";

export type Grant = {
	client: string;
	team: string;
	name?: string;
	user: string;
	access: string;
	refresh?: string;
	expires?: number;
};
const clientPattern = /^\d{1,32}\.\d{1,32}$/;
function token(value: unknown): value is string {
	return typeof value === "string" && /^[!-~]{1,4096}$/.test(value);
}
export function validGrant(value: unknown): value is Grant {
	return (
		record(value) &&
		(value.name === undefined || (typeof value.name === "string" && value.name.length <= 256)) &&
		typeof value.client === "string" &&
		clientPattern.test(value.client) &&
		typeof value.team === "string" &&
		/^T[A-Z0-9]{1,31}$/.test(value.team) &&
		typeof value.user === "string" &&
		/^[UW][A-Z0-9]{1,31}$/.test(value.user) &&
		token(value.access) &&
		((value.refresh === undefined && value.expires === undefined) ||
			(token(value.refresh) && Number.isSafeInteger(value.expires)))
	);
}
// User grants can be nested or, on refresh, at the top level. Slack enforces scopes per method.
export function grant(data: Record<string, unknown>, client: string, old?: Grant): Grant {
	const user = record(data.authed_user) ? data.authed_user : old && data.token_type === "user" ? data : undefined;
	const team = record(data.team) ? data.team.id : data.team === undefined ? old?.team : undefined;
	if (!user || (user.token_type !== undefined && user.token_type !== "user") || !token(user.access_token))
		throw new SlackError("reconnect");
	const id = user.id ?? old?.user;
	if (typeof team !== "string" || typeof id !== "string" || (old && (old.team !== team || old.user !== id)))
		throw new SlackError("reconnect");
	const name = record(data.team) && typeof data.team.name === "string" ? data.team.name.slice(0, 256) : old?.name;
	const result: Grant = { team, user: id, client, access: user.access_token, ...(name ? { name } : {}) };
	if (old || user.refresh_token !== undefined || user.expires_in !== undefined) {
		if (
			!token(user.refresh_token) ||
			typeof user.expires_in !== "number" ||
			!Number.isSafeInteger(user.expires_in) ||
			user.expires_in <= 0
		)
			throw new SlackError("reconnect");
		result.refresh = user.refresh_token;
		result.expires = Date.now() + user.expires_in * 1000;
	}
	if (!validGrant(result)) throw new SlackError("reconnect");
	return result;
}
export async function refresh(old: Grant, signal?: AbortSignal) {
	if (!old.refresh) throw new SlackError("reconnect");
	const body = new URLSearchParams({ client_id: old.client, grant_type: "refresh_token", refresh_token: old.refresh });
	return grant(await slack("oauth.v2.access", body, signal), old.client, old);
}
export const signIn: CredentialFlow = {
	flow,
	methods: [{ method: "oauth", label: messages.message("signIn") }],
	failures: "own",
	async run(interaction, { thing, target }) {
		if (!thing) throw new Error("Start sign-in in Slack Reader settings.");
		const reconnect = record(target) ? target : undefined;
		const client =
			typeof reconnect?.client === "string"
				? reconnect.client
				: (
						await interaction.prompt({
							type: "text",
							message: "Slack app Client ID (not the client secret)",
							placeholder: "123456.789012",
						})
					).trim();
		if (!clientPattern.test(client))
			throw new Error("Use the numeric Client ID in the Slack app’s Basic Information.");
		const verifier = randomBytes(32).toString("base64url");
		const state = randomBytes(32).toString("base64url");
		const url = new URL("https://slack.com/oauth/v2/authorize");
		url.search = new URLSearchParams({
			client_id: client,
			state,
			user_scope: scopes.join(","),
			redirect_uri: redirectUrl,
			code_challenge: createHash("sha256").update(verifier).digest("base64url"),
			code_challenge_method: "S256",
		}).toString();
		const { callback } = await listenForLoopbackSignIn({
			serverUrl: url.origin,
			settings: { callbackUrl: redirectUrl },
			store: { load: () => undefined, save: () => {} },
			renderPage: (page) => returnPageHtml(page.ok ? "received" : "failed"),
		}).catch(() => {
			throw new Error("Cannot listen for Slack on localhost:34119. Close other Slack sign-ins and try again.");
		});
		try {
			interaction.notify({
				type: "auth_url",
				url: url.href,
				instructions:
					"Review the workspace and permissions, including private conversations, DMs and files, before allowing access.",
			});
			const { code } = await waitForLoopbackSignIn({
				callback,
				authorization: { kind: "redirect", authorizationUrl: url.href, redirectUrl, state },
				signal: interaction.signal,
				promptForRedirectUrl: (signal) =>
					interaction.prompt({
						type: "manual_code",
						message: "Paste the full Slack redirect URL",
						placeholder: redirectUrl,
						signal,
					}),
			});
			interaction.notify({ type: "progress", message: "Finishing Slack sign-in…" });
			const data = await slack(
				"oauth.v2.access",
				new URLSearchParams({ client_id: client, code, code_verifier: verifier, redirect_uri: redirectUrl }),
				interaction.signal,
			);
			const value = grant(data, client);
			if (reconnect && (value.user !== reconnect.user || value.team !== reconnect.team))
				throw new SlackError("reconnect");
			return { ...value, previous: typeof reconnect?.previous === "string" ? reconnect.previous : "" };
		} catch (error) {
			if (reconnect && error instanceof SlackError && error.failure.code === "reconnect")
				throw new Error("Reconnect with the same Slack workspace and user.");
			throw new Error("Slack sign-in failed. Check the app, redirect URL and workspace approval, then try again.");
		} finally {
			await callback.close();
		}
	},
};
