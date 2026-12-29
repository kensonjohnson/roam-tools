import type { Message, Request, Result } from "./contract.ts";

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
const methods = {
	search: "assistant.search.context",
	history: "conversations.history",
	thread: "conversations.replies",
} as const;
type Method = (typeof methods)[keyof typeof methods] | "oauth.v2.access";
function failure(error: unknown): SlackError {
	switch (error) {
		case "missing_scope":
		case "no_permission":
			return new SlackError("missing_scope");
		case "channel_not_found":
		case "not_in_channel":
		case "thread_not_found":
			return new SlackError("not_found");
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

// No generic proxy: four fixed Slack methods, never follow a redirect with a credential.
export async function slack(method: Method, body: URLSearchParams | string, signal?: AbortSignal, token?: string) {
	const timeout = AbortSignal.timeout(10000);
	const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
	try {
		stop.throwIfAborted();
		const get = method === "conversations.history" || method === "conversations.replies";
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
		return data;
	} catch (error) {
		if (signal?.aborted) throw new SlackError("cancelled");
		if (timeout.aborted) throw new SlackError("timeout");
		if (error instanceof SlackError) throw error;
		throw new SlackError(error instanceof SyntaxError ? "bad_response" : "network");
	}
}
function ts(value: unknown): value is string {
	return typeof value === "string" && /^\d{1,16}\.\d{1,9}$/.test(value);
}
function message(raw: unknown, request: Request, team: string): Message {
	if (!record(raw)) throw new SlackError("bad_response");
	const search = request.kind === "search";
	const channel = search ? raw.channel_id : request.channel;
	const stamp = search ? raw.message_ts : raw.ts;
	const user = search ? raw.author_user_id : raw.user;
	const text = search ? raw.content : raw.text;
	if (
		typeof channel !== "string" ||
		!/^C[A-Z0-9]{1,31}$/.test(channel) ||
		!ts(stamp) ||
		(search && raw.team_id !== undefined && raw.team_id !== team)
	)
		throw new SlackError("bad_response");
	const item: Message = {
		channel,
		ts: stamp,
		text: typeof text === "string" ? text.slice(0, 3000) : "",
		truncated: typeof text !== "string" || text.length > 3000,
	};
	if (typeof user === "string" && /^[A-Z0-9]{1,32}$/.test(user)) item.user = user;
	if (ts(raw.thread_ts)) item.thread = raw.thread_ts;
	if (search && typeof raw.permalink === "string" && raw.permalink.length <= 1024) {
		const url = URL.parse(raw.permalink);
		if (
			url?.protocol === "https:" &&
			url.hostname.endsWith(".slack.com") &&
			!url.port &&
			url.pathname === `/archives/${channel}/p${stamp.replace(".", "")}`
		) {
			const parent = url.searchParams.get("thread_ts");
			if (ts(parent)) item.thread = parent;
			item.permalink = url.origin + url.pathname + (item.thread ? `?thread_ts=${item.thread}` : "");
		}
	}
	return item;
}
export async function readMessages(
	input: Request,
	team: string,
	access: string,
	signal?: AbortSignal,
): Promise<Result> {
	const limit = input.limit ?? 10;
	if (input.kind === "search" && !input.query.trim()) throw new SlackError("invalid_query");
	const body =
		input.kind === "search"
			? JSON.stringify({
					query: input.query.trim(),
					limit,
					cursor: input.cursor,
					content_types: ["messages"],
					channel_types: ["public_channel"],
				})
			: new URLSearchParams({
					channel: input.channel,
					limit: String(limit),
					...(input.kind === "thread" ? { ts: input.ts } : {}),
					...(input.cursor ? { cursor: input.cursor } : {}),
				});
	const data = await slack(methods[input.kind], body, signal, access);
	// Reject an echoed key before truncation can turn it into an undetectable fragment.
	const serialized = JSON.stringify(data);
	if (serialized.includes(access) || /xox(?:[abprs]-|e[.-])[\w.-]{8,}/.test(serialized))
		throw new SlackError("bad_response");
	const results = input.kind === "search" ? data.results : data;
	if (!record(results) || !Array.isArray(results.messages)) throw new SlackError("bad_response");
	const meta = record(data.response_metadata) ? data.response_metadata : {};
	const cursor = meta.next_cursor;
	if (cursor != null && (typeof cursor !== "string" || cursor.length > 1024)) throw new SlackError("bad_response");
	const messages = results.messages.slice(0, limit).map((value) => message(value, input, team));
	const more = Boolean(
		cursor || data.has_more || meta.page_limit_reached || data.page_limit_reached || results.messages.length > limit,
	);
	return {
		kind: "messages",
		team,
		messages,
		...(cursor ? { nextCursor: cursor } : {}),
		hasMore: more,
		truncated: more || messages.some((m) => m.truncated),
	};
}
