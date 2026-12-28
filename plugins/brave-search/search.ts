import {
	DESCRIPTION_LIMIT,
	type Hit,
	type PageResult,
	type SearchInput,
	type SearchResult,
	TITLE_LIMIT,
	URL_LIMIT,
} from "./contract.ts";
import { failure, type Get, get, RequestError, requireSuccess } from "./network.ts";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";

function parse(body: string, count: number, key: string): SearchResult {
	let data: unknown;
	try {
		data = JSON.parse(body);
	} catch {
		throw new RequestError("bad_response");
	}
	if (!data || typeof data !== "object" || Array.isArray(data) || "error" in data)
		throw new RequestError("bad_response");
	// Brave may omit the web section altogether when it has no web hits.
	const web = "web" in data ? data.web : undefined;
	const query = "query" in data ? data.query : undefined;
	if (
		web === undefined &&
		query &&
		typeof query === "object" &&
		"original" in query &&
		typeof query.original === "string"
	)
		return { kind: "search", results: [], truncated: false };
	if (!web || typeof web !== "object" || !("results" in web) || !Array.isArray(web.results))
		throw new RequestError("bad_response");
	const results: Hit[] = [];
	for (const hit of web.results.slice(0, count)) {
		if (
			typeof hit?.url !== "string" ||
			!hit.url ||
			hit.url.length > URL_LIMIT ||
			typeof hit.title !== "string" ||
			(hit.description != null && typeof hit.description !== "string")
		)
			throw new RequestError("bad_response");
		const description: string = hit.description ?? "";
		// Check before clipping: an echoed credential could straddle the cut.
		if (hit.title.includes(key) || hit.url.includes(key) || description.includes(key))
			throw new RequestError("bad_response");
		results.push({
			url: hit.url,
			title: hit.title.slice(0, TITLE_LIMIT),
			description: description.slice(0, DESCRIPTION_LIMIT),
			truncated: hit.title.length > TITLE_LIMIT || description.length > DESCRIPTION_LIMIT,
		});
	}
	return { kind: "search", results, truncated: web.results.length > count || results.some((hit) => hit.truncated) };
}

// The only request with credentials. Never follow even a same-site redirect.
export async function search(
	input: SearchInput,
	bytes: Uint8Array,
	parent?: AbortSignal,
	request: Get = get,
): Promise<SearchResult> {
	const query = input.query.trim();
	if (!query) return { kind: "error", code: "invalid_query" };
	const count = input.count ?? 5;
	const url = new URL(ENDPOINT);
	url.search = new URLSearchParams({
		q: query,
		count: String(count),
		country: input.country?.toUpperCase() ?? "US",
		text_decorations: "false",
		...(input.freshness ? { freshness: input.freshness } : {}),
	}).toString();
	const timeout = AbortSignal.timeout(10000);
	const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
	try {
		const key = new TextDecoder().decode(bytes);
		if (!key) return { kind: "error", code: "missing_key" };
		signal.throwIfAborted();
		const { body, status } = await request(url, { Accept: "application/json", "X-Subscription-Token": key }, signal);
		signal.throwIfAborted();
		requireSuccess(status);
		return parse(body, count, key);
	} catch (error) {
		return failure(error, signal);
	}
}

// Match the CLI's three-page budget but keep every hit (and every independent outcome) in rank order.
export async function enrich(result: SearchResult, read: (url: string) => Promise<PageResult>): Promise<SearchResult> {
	if (result.kind === "error") return result;
	const first = result.results.slice(0, 3);
	await Promise.all(
		first.map(async (hit) => {
			try {
				hit.article = await read(hit.url);
			} catch {
				hit.article = { kind: "error", code: "unreadable" };
			}
		}),
	);
	return result;
}
