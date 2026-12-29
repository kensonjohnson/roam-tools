import { channels, type Match, type Message, type Request, type Result } from "./contract.ts";
import { fileInfo, safeLink } from "./files.ts";
import { methods, record, SlackError, slack } from "./transport.ts";

type Messages = Extract<Request, { kind: "search" | "history" | "thread" }>;
function ts(value: unknown): value is string {
	return typeof value === "string" && /^\d{1,16}\.\d{1,9}$/.test(value);
}
function channelId(value: unknown): value is string {
	return typeof value === "string" && /^[CDG][A-Z0-9]{1,31}$/.test(value);
}
function conversation(input: Exclude<Messages, { kind: "search" }>) {
	let channel = input.channel;
	let stamp = input.kind === "thread" ? input.ts : undefined;
	if (!channelId(channel)) {
		const url = URL.parse(channel);
		const match = url && /^\/archives\/([CDG][A-Z0-9]+)\/p(\d{10})(\d{6})\/?$/.exec(url.pathname);
		if (!url || !safeLink(channel) || !match) throw new SlackError("invalid_conversation");
		channel = match[1]!;
		if (input.kind === "thread") stamp ??= url.searchParams.get("thread_ts") ?? `${match[2]}.${match[3]}`;
	}
	if (!channelId(channel) || (input.kind === "thread" && !ts(stamp))) throw new SlackError("invalid_conversation");
	return { channel, stamp };
}
function entry(raw: unknown, team: string) {
	if (!record(raw) || (raw.team_id !== undefined && raw.team_id !== team)) throw new SlackError("bad_response");
	return raw;
}
function message(raw: Record<string, unknown>, historyChannel?: string): Message {
	const channel = historyChannel ?? raw.channel_id;
	const stamp = historyChannel ? raw.ts : raw.message_ts;
	if (!channelId(channel) || !ts(stamp)) throw new SlackError("bad_response");
	const text = historyChannel ? raw.text : raw.content;
	const user = historyChannel ? raw.user : raw.author_user_id;
	const item: Message = {
		channel,
		ts: stamp,
		text: typeof text === "string" ? text.slice(0, 12000) : "",
		truncated: typeof text !== "string" || text.length > 12000,
	};
	if (typeof user === "string" && /^[A-Z0-9]{1,32}$/.test(user)) item.user = user;
	if (typeof raw.author_name === "string") item.author = raw.author_name.slice(0, 256);
	if (typeof raw.channel_name === "string") item.channelName = raw.channel_name.slice(0, 256);
	if (typeof raw.is_author_bot === "boolean") item.bot = raw.is_author_bot;
	if (typeof raw.reply_count === "number" && Number.isSafeInteger(raw.reply_count) && raw.reply_count >= 0)
		item.replies = raw.reply_count;
	if (Array.isArray(raw.files)) {
		item.files = raw.files.slice(0, 10).map(fileInfo);
		item.truncated ||= raw.files.length > 10 || item.files.some((f) => f.truncated);
	}
	if (ts(raw.thread_ts)) item.thread = raw.thread_ts;
	const link = safeLink(raw.permalink);
	if (link && typeof raw.permalink === "string") {
		const url = new URL(raw.permalink);
		if (url.pathname === `/archives/${channel}/p${stamp.replace(".", "")}`) {
			const parent = url.searchParams.get("thread_ts");
			if (ts(parent)) item.thread = parent;
			item.permalink = link + (item.thread ? `?thread_ts=${item.thread}` : "");
		}
	}
	return item;
}
function match(raw: Record<string, unknown>, type: "files" | "channels" | "users"): Match {
	const item: Match = { truncated: false };
	const link = safeLink(raw.permalink);
	if (link) item.permalink = link;
	const id =
		type === "files"
			? raw.file_id
			: type === "channels"
				? (raw.channel_id ?? link?.match(/\/archives\/(C[A-Z0-9]+)$/)?.[1])
				: raw.user_id;
	if (typeof id === "string" && /^[A-Z0-9]{1,32}$/.test(id)) item.id = id;
	if (typeof raw.author_user_id === "string" && /^[A-Z0-9]{1,32}$/.test(raw.author_user_id))
		item.user = raw.author_user_id;
	for (const [key, value] of Object.entries({
		name: raw.name ?? raw.display_name,
		title: raw.title,
		fileType: raw.file_type,
		content: raw.content,
		topic: raw.topic,
		purpose: raw.purpose,
		author: raw.author_name,
	})) {
		if (typeof value !== "string") continue;
		const max = key === "content" ? 3000 : 256;
		item.truncated ||= value.length > max;
		Object.assign(item, { [key]: value.slice(0, max) });
	}
	return item;
}
export async function readMessages(
	input: Messages,
	team: string,
	access: string,
	signal?: AbortSignal,
): Promise<Result> {
	const search = input.kind === "search";
	const limit = input.limit ?? (search ? 20 : 100);
	if (search && !input.query.trim()) throw new SlackError("invalid_query");
	const target = search ? undefined : conversation(input);
	const types = search ? (input.contentTypes ?? ["messages"]) : ["messages"];
	const body = search
		? JSON.stringify({
				query: input.query.trim(),
				limit,
				cursor: input.cursor,
				content_types: types,
				channel_types: input.channelTypes ?? channels,
			})
		: new URLSearchParams({
				channel: target!.channel,
				limit: String(limit),
				...(target?.stamp ? { ts: target.stamp } : {}),
				...(input.cursor ? { cursor: input.cursor } : {}),
			});
	const data = await slack(methods[input.kind], body, signal, access);
	const results = search ? data.results : data;
	if (!record(results)) throw new SlackError("bad_response");
	const meta = record(data.response_metadata) ? data.response_metadata : {};
	const cursor = meta.next_cursor;
	if (cursor != null && (typeof cursor !== "string" || cursor.length > 1024)) throw new SlackError("bad_response");
	const result: Extract<Result, { kind: "messages" }> = {
		kind: "messages",
		team,
		messages: [],
		hasMore: Boolean(cursor || data.has_more || meta.page_limit_reached || data.page_limit_reached),
		truncated: false,
		...(cursor ? { nextCursor: cursor } : {}),
	};
	for (const type of ["messages", "files", "channels", "users"] as const) {
		if (!types.includes(type)) continue;
		const rows = results[type] ?? (search ? [] : undefined);
		if (!Array.isArray(rows)) throw new SlackError("bad_response");
		result.hasMore ||= rows.length > limit;
		const page = rows.slice(0, limit).map((raw) => entry(raw, team));
		if (type === "messages") result.messages = page.map((row) => message(row, target?.channel));
		else result[type] = page.map((row) => match(row, type));
		result.truncated ||= result[type]!.some((row) => row.truncated);
	}
	result.truncated ||= result.hasMore;
	return result;
}
