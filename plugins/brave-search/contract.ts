import {
	admin,
	arr,
	bool,
	bytes,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { bravePlugin } from "./plugin.ts";

export const URL_LIMIT = 4096;
export const TITLE_LIMIT = 512;
export const DESCRIPTION_LIMIT = 1500;
export const MARKDOWN_LIMIT = 30000;
const Source = str({ min: 1, max: URL_LIMIT });
export const PageInput = obj({ url: Source });
export const SearchInput = obj({
	query: str({ min: 1, max: 400 }),
	count: opt(int({ min: 1, max: 20 })),
	country: opt(str({ pattern: "^[a-zA-Z]{2}$" })),
	freshness: opt(oneOf("pd", "pw", "pm", "py")),
	fetch_content: opt(bool()),
});
export type SearchInput = Static<typeof SearchInput>;
export const Failure = obj({
	kind: lit("error"),
	code: oneOf(
		"access_denied",
		"missing_key",
		"key_unavailable",
		"invalid_query",
		"blocked_url",
		"busy",
		"redirect_limit",
		"timeout",
		"cancelled",
		"too_large",
		"unsupported_content",
		"network",
		"rate_limited",
		"http",
		"bad_response",
		"unreadable",
	),
	status: opt(int()),
});
export type Failure = Static<typeof Failure>;
const Title = str({ max: TITLE_LIMIT });
export const PageResult = union([
	Failure,
	obj({ kind: lit("article"), url: Source, title: Title, markdown: str({ max: MARKDOWN_LIMIT }), truncated: bool() }),
]);
export type PageResult = Static<typeof PageResult>;
const Hit = obj({
	title: Title,
	url: Source,
	description: str({ max: DESCRIPTION_LIMIT }),
	truncated: bool(),
	article: opt(PageResult),
});
export type Hit = Static<typeof Hit>;
export const SearchResult = union([
	Failure,
	obj({ kind: lit("search"), results: arr(Hit, { max: 20 }), truncated: bool() }),
]);
export type SearchResult = Static<typeof SearchResult>;

// A person opts in at a place. Neither making nor overriding copies a credential.
export const ConnectionKind = bravePlugin.thing("connection", {
	version: 1,
	override: true,
	make: { atLeast: admin, for: "people" },
	state: { configured: bool() },
	methods: {
		search: method(SearchInput, SearchResult),
		readPage: method(PageInput, PageResult),
		setKey: method(obj({ value: bytes({ max: 512 }) })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), atLeast: viewer, gives: ["configured"] },
		use: { label: messages.message("tickUse"), atLeast: participant, gives: ["read", "search", "readPage"] },
		edit: { label: messages.message("tickEdit"), atLeast: admin, for: "people", gives: ["read", "setKey"] },
	},
});
