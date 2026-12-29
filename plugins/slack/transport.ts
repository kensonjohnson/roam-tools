import type { Result } from "./contract.ts";

type Failure = Extract<Result, { kind: "error" }>;
export class SlackError extends Error {
	readonly failure: Failure;
	constructor(code: Failure["code"], retryAfter?: number) {
		super(code);
		this.failure = { kind: "error", code, ...(retryAfter === undefined ? {} : { retryAfter }) };
	}
}
export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
export const methods = {
	search: "assistant.search.context",
	history: "conversations.history",
	thread: "conversations.replies",
} as const;
type Method = (typeof methods)[keyof typeof methods] | "oauth.v2.access" | "files.info";
function failure(error: unknown): SlackError {
	switch (error) {
		case "missing_scope":
		case "no_permission":
			return new SlackError("missing_scope");
		case "invalid_cursor":
			return new SlackError("invalid_cursor");
		case "file_not_found":
		case "channel_not_found":
		case "not_in_channel":
		case "thread_not_found":
			return new SlackError("not_found");
		case "not_authed":
		case "invalid_auth":
		case "token_revoked":
		case "token_expired":
		case "account_inactive":
		case "invalid_refresh_token":
			return new SlackError("reconnect");
		case "ratelimited":
		case "rate_limited":
			return new SlackError("rate_limited");
		default:
			return new SlackError("slack_error");
	}
}

// No generic proxy: fixed Slack methods, never follow a redirect with a credential.
export async function slack(method: Method, body: URLSearchParams | string, signal?: AbortSignal, token?: string) {
	const timeout = AbortSignal.timeout(10000);
	const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
	try {
		stop.throwIfAborted();
		const get = method === "files.info" || method === "conversations.history" || method === "conversations.replies";
		const response = await fetch(`https://slack.com/api/${method}${get ? `?${body}` : ""}`, {
			method: get ? "GET" : "POST",
			...(get ? {} : { body }),
			signal: stop,
			redirect: "error",
			headers: {
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				"Content-Type":
					typeof body === "string" ? "application/json; charset=utf-8" : "application/x-www-form-urlencoded",
			},
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			if (response.status === 429) {
				const retry = response.headers.get("retry-after");
				throw new SlackError("rate_limited", retry && /^\d{1,7}$/.test(retry) ? Number(retry) : undefined);
			}
			throw new SlackError("slack_error");
		}
		let size = 0;
		const chunks: Uint8Array[] = [];
		for await (const chunk of response.body) {
			size += chunk.byteLength;
			if (size > 1024 * 1024) throw new SlackError("too_large");
			chunks.push(chunk);
		}
		stop.throwIfAborted();
		const data: unknown = JSON.parse(Buffer.concat(chunks).toString());
		if (!record(data) || typeof data.ok !== "boolean") throw new SlackError("bad_response");
		if (!data.ok) throw failure(data.error);
		if (token) {
			// Check before truncation can hide a credential fragment.
			const serialized = JSON.stringify(data);
			if (serialized.includes(token) || /xox(?:[abprs]-|e[.-])[\w.-]{8,}/.test(serialized))
				throw new SlackError("bad_response");
		}
		return data;
	} catch (error) {
		if (signal?.aborted) throw new SlackError("cancelled");
		if (timeout.aborted) throw new SlackError("timeout");
		if (error instanceof SlackError) throw error;
		throw new SlackError(error instanceof SyntaxError ? "bad_response" : "network");
	}
}
