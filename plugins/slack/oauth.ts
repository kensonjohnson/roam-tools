import { createHash, randomBytes } from "node:crypto";
import { listenForLoopbackSignIn, waitForLoopbackSignIn } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, returnPageHtml } from "@earendil-works/pi-roam/v1/server/auth";
import { record, SlackError, slack } from "./api.ts";
import { flow } from "./contract.ts";
import { redirectUrl, scopes } from "./manifest.ts";
import { messages } from "./messages.ts";

export type Grant = { client: string; team: string; user: string; access: string; refresh?: string; expires?: number };
const clientPattern = /^\d{1,32}\.\d{1,32}$/;
function token(value: unknown): value is string {
	return typeof value === "string" && /^[!-~]{1,4096}$/.test(value);
}
export function validGrant(value: unknown): value is Grant {
	return (
		record(value) &&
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
// Slack may return a refreshed user grant nested or at the top level. Never adopt a bot or a broader grant.
export function grant(data: Record<string, unknown>, client: string, old?: Grant): Grant {
	const user = record(data.authed_user) ? data.authed_user : old && data.token_type === "user" ? data : undefined;
	const team = record(data.team) ? data.team.id : data.team === undefined ? old?.team : undefined;
	if (!user || (user.token_type !== undefined && user.token_type !== "user") || !token(user.access_token))
		throw new SlackError("reconnect");
	const id = user.id ?? old?.user;
	if (typeof team !== "string" || typeof id !== "string" || (old && (old.team !== team || old.user !== id)))
		throw new SlackError("reconnect");
	const granted = typeof user.scope === "string" ? user.scope.split(/[ ,]+/) : [];
	if (granted.length !== scopes.length || !scopes.every((s) => granted.includes(s)))
		throw new SlackError("missing_scope");
	const result: Grant = { team, user: id, client, access: user.access_token };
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
	async run(interaction, { thing }) {
		if (!thing) throw new Error("Start sign-in in Slack Reader settings.");
		const client = (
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
				instructions: "Review the Slack workspace and public-channel permissions before allowing access.",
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
			return grant(data, client);
		} catch (error) {
			if (error instanceof SlackError && error.failure.code === "missing_scope")
				throw new Error("Use a dedicated Slack app with only the two requested user scopes.");
			throw new Error("Slack sign-in failed. Check the app, redirect URL and workspace approval, then try again.");
		} finally {
			await callback.close();
		}
	},
};
