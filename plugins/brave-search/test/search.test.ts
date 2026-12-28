import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { DESCRIPTION_LIMIT, SearchInput, SearchResult, TITLE_LIMIT } from "../contract.ts";
import type { Get } from "../network.ts";
import { enrich, search } from "../search.ts";

const bytes = new TextEncoder().encode("synthetic-test-value");
const query = "  rain & wind?  ";
const hits = Array.from({ length: 6 }, (_, i) => ({
	title: `Hit ${i}`,
	url: `https://example.org/${i}`,
	description: "Short description",
}));
function reply(results: unknown[]) {
	return { status: 200, body: JSON.stringify({ web: { results } }) };
}

it("validates count, country and freshness at the tool and server boundary", async () => {
	for (const count of [0, 1.5, 21]) assert.ok(checkValue(SearchInput, { query, count }));
	for (const count of [1, 20]) assert.equal(checkValue(SearchInput, { query, count }), undefined);
	assert.ok(checkValue(SearchInput, { query, country: "UKZ" }));
	assert.ok(checkValue(SearchInput, { query, freshness: "today" }));
	assert.deepEqual(await search({ query: "   " }, bytes, undefined, async () => reply(hits)), {
		kind: "error",
		code: "invalid_query",
	});
});

it("sends encoded parameters to the fixed endpoint only; bounds the list and individual fields", async () => {
	let params: URLSearchParams | undefined;
	let authenticated = false;
	const request: Get = async (url, headers) => {
		params = url.searchParams;
		authenticated =
			url.origin + url.pathname === "https://api.search.brave.com/res/v1/web/search" &&
			headers["X-Subscription-Token"] === new TextDecoder().decode(bytes);
		return reply(hits);
	};
	const result = await search({ query }, bytes, undefined, request);
	assert.ok(authenticated);
	assert.deepEqual(Object.fromEntries(params!), {
		q: query.trim(),
		country: "US",
		count: "5",
		text_decorations: "false",
	});
	assert.equal(checkValue(SearchResult, result), undefined);
	assert.equal(result.kind, "search");
	assert.equal(result.results.length, 5);
	assert.equal(result.truncated, true);
	assert.deepEqual(result.results[0], { ...hits[0], truncated: false });
	await search({ query, count: 20, freshness: "pw", country: "ca" }, bytes, undefined, request);
	assert.deepEqual(Object.fromEntries(params!), {
		q: query.trim(),
		country: "CA",
		count: "20",
		text_decorations: "false",
		freshness: "pw",
	});
	const long = await search({ query }, bytes, undefined, async () =>
		reply([{ ...hits[0], title: "x".repeat(1024), description: "x".repeat(2000) }]),
	);
	assert.equal(long.kind, "search");
	assert.equal(long.results[0].title.length, TITLE_LIMIT);
	assert.equal(long.results[0].description.length, DESCRIPTION_LIMIT);
	assert.equal(long.results[0].truncated, true);
});

it("distinguishes no results from invalid data, redirects, refused credentials and rate limits", async () => {
	for (const body of ['{"web":{"results":[]}}', '{"query":{"original":"test"}}'])
		assert.deepEqual(await search({ query }, bytes, undefined, async () => ({ status: 200, body })), {
			kind: "search",
			results: [],
			truncated: false,
		});
	for (const body of [
		"not json",
		"{}",
		'{"query":null}',
		'{"error":"bad"}',
		'{"web":{}}',
		'{"web":{"results":[{}]}}',
		reply([{ ...hits[0], description: new TextDecoder().decode(bytes) }]).body,
	])
		assert.deepEqual(await search({ query }, bytes, undefined, async () => ({ status: 200, body })), {
			kind: "error",
			code: "bad_response",
		});
	for (const status of [302, 401, 403, 429, 503]) {
		let calls = 0;
		const result = await search({ query }, bytes, undefined, async () => {
			calls++;
			return { status, body: new TextDecoder().decode(bytes), location: hits[0].url };
		});
		assert.equal(calls, 1);
		assert.deepEqual(result, { kind: "error", code: status === 429 ? "rate_limited" : "http", status });
	}
	assert.deepEqual(
		await search({ query }, bytes, undefined, async () => {
			throw new Error("private diagnostic");
		}),
		{ kind: "error", code: "network" },
	);
});

it("does not start a cancelled search or return results after cancellation", async () => {
	const abort = new AbortController();
	let calls = 0;
	const request: Get = async () => {
		calls++;
		abort.abort();
		return reply(hits);
	};
	for (let i = 0; i < 2; i++)
		assert.deepEqual(await search({ query }, bytes, abort.signal, request), { kind: "error", code: "cancelled" });
	assert.equal(calls, 1);
});

it("rejects an echoed credential before truncation can expose a fragment", async () => {
	const title = "x".repeat(TITLE_LIMIT - 5) + new TextDecoder().decode(bytes);
	const result = await search({ query }, bytes, undefined, async () => reply([{ ...hits[0], title }]));
	assert.deepEqual(result, { kind: "error", code: "bad_response" });
});

it("enriches at most three hits and retains successes, failures and unvisited URLs in rank order", async () => {
	const result = await search({ query, fetch_content: true }, bytes, undefined, async () => reply(hits));
	const calls: string[] = [];
	const answer = await enrich(result, (url) => {
		calls.push(url);
		if (url === hits[1].url) throw new Error("unexpected failure");
		if (url === hits[2].url) return Promise.resolve({ kind: "error", code: "timeout" });
		return Promise.resolve({ kind: "article", url, title: "A", markdown: "body", truncated: false });
	});
	assert.deepEqual(
		calls,
		hits.slice(0, 3).map((hit) => hit.url),
	);
	assert.equal(answer.kind, "search");
	assert.deepEqual(
		answer.results.map((hit) => hit.title),
		hits.slice(0, 5).map((hit) => hit.title),
	);
	assert.deepEqual(
		answer.results.map((hit) => hit.article?.kind),
		["article", "error", "error", undefined, undefined],
	);
	assert.deepEqual(answer.results[2].article, { kind: "error", code: "timeout" });
	assert.equal(checkValue(SearchResult, answer), undefined);
});
