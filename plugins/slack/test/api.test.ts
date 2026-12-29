import assert from "node:assert/strict";
import { it } from "node:test";
import { readMessages } from "../api.ts";
import { createAppUrl, redirectUrl, scopes } from "../manifest.ts";
import { grant } from "../oauth.ts";
import { SlackError } from "../transport.ts";

const key = "synthetic-access";
const search = { kind: "search", query: "in:demo launch", cursor: "second=", limit: 1 } as const;
const read = (signal?: AbortSignal) => readMessages(search, "T01", key, signal);
it("searches all conversation types by default and maps a bounded page without forwarding Slack metadata", async (t) => {
	const match = {
		team_id: "T01",
		channel_id: "C01",
		author_user_id: "U01",
		message_ts: "123.000001",
		content: "x".repeat(12500),
		permalink: "https://demo.slack.com/archives/C01/p123000001?thread_ts=122.000002&other=private",
		blocks: ["private"],
	};
	const stub = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ ok: true, results: { messages: [match, match] }, response_metadata: { next_cursor: "next=" } }),
	);
	const result = await read();
	const [url, init] = stub.mock.calls[0]!.arguments;
	assert.equal(url, "https://slack.com/api/assistant.search.context");
	assert.equal(init?.method, "POST");
	assert.equal(init.redirect, "error");
	assert.deepEqual(JSON.parse(String(init.body)), {
		query: search.query,
		cursor: search.cursor,
		limit: 1,
		channel_types: ["public_channel", "private_channel", "im", "mpim"],
		content_types: ["messages"],
	});
	assert.ok(result.kind === "messages" && result.truncated && result.hasMore);
	assert.equal(result.nextCursor, "next=");
	assert.equal(result.messages.length, 1);
	assert.equal(result.messages[0]?.thread, "122.000002");
	assert.equal(result.messages[0]?.text.length, 12000);
	assert.doesNotMatch(JSON.stringify(result), /private|synthetic/);
});
it("gets channel history and thread replies with exact timestamps, bounded text and opaque cursors", async (t) => {
	const stub = t.mock.method(globalThis, "fetch", async () =>
		Response.json({
			ok: true,
			messages: [
				{
					ts: "123.001200",
					thread_ts: "122.001000",
					text: "hello",
					user: "U01",
					files: [{ id: "F01", name: "report", url_private: "private" }],
				},
			],
			has_more: false,
		}),
	);
	for (const kind of ["history", "thread"] as const) {
		const result = await readMessages({ kind, channel: "C01", ts: "122.001000", cursor: "a+b=" }, "T01", key);
		assert.deepEqual(result, {
			kind: "messages",
			team: "T01",
			messages: [
				{
					ts: "123.001200",
					thread: "122.001000",
					text: "hello",
					channel: "C01",
					user: "U01",
					files: [{ id: "F01", name: "report", truncated: false, external: false }],
					truncated: false,
				},
			],
			hasMore: false,
			truncated: false,
		});
		const [url, init] = stub.mock.calls.at(-1)!.arguments;
		const target = new URL(String(url));
		assert.equal(target.origin, "https://slack.com");
		assert.equal(target.pathname, kind === "history" ? "/api/conversations.history" : "/api/conversations.replies");
		assert.equal(target.searchParams.get("cursor"), "a+b=");
		assert.equal(target.searchParams.get("ts"), kind === "history" ? null : "122.001000");
		assert.equal(init?.method, "GET");
		assert.equal(init.redirect, "error");
	}
});
it("sanitizes failures, rejects foreign teams, oversized and credential-bearing responses and never retries", async (t) => {
	const match = { team_id: "T99", channel_id: "C1", message_ts: "1.0", content: "text" };
	const cases: [Response, string][] = [
		[Response.json({ ok: true, results: { messages: [match] } }), "bad_response"],
		[
			Response.json({
				ok: true,
				results: { messages: [{ ...match, team_id: "T01", content: "x".repeat(2998) + key }] },
			}),
			"bad_response",
		],
		[Response.json({ ok: false, error: "missing_scope" }), "missing_scope"],
		[Response.json({ ok: false, error: "token_revoked" }), "reconnect"],
		[Response.json({ ok: false, error: key }), "slack_error"],
		[new Response("x".repeat(1024 * 1024 + 1)), "too_large"],
		[new Response("invalid json"), "bad_response"],
		[new Response(null, { status: 429, headers: { "retry-after": "42" } }), "rate_limited"],
	];
	let i = 0;
	t.mock.method(globalThis, "fetch", async () => cases[i++]![0]);
	await assert.rejects(read(AbortSignal.abort()), /cancelled/);
	await assert.rejects(readMessages({ ...search, query: " " }, "T01", key), /invalid_query/);
	for (const [, code] of cases)
		await assert.rejects(read(), (error) => {
			assert.ok(error instanceof SlackError);
			assert.equal(error.failure.code, code);
			if (code === "rate_limited") assert.equal(error.failure.retryAfter, 42);
			assert.doesNotMatch(JSON.stringify(error), /synthetic/);
			return true;
		});
	assert.equal(i, cases.length);
});
it("matches the CLI app scopes, accepts additional permissions and rejects mismatched or partial grants", () => {
	const app = JSON.parse(new URL(createAppUrl()).searchParams.get("manifest_json")!);

	assert.deepEqual(app.oauth_config, {
		pkce_enabled: true,
		redirect_urls: [redirectUrl],
		scopes: {
			user: [
				"search:read.public",
				"search:read.private",
				"search:read.im",
				"search:read.mpim",
				"search:read.files",
				"channels:read",
				"channels:history",
				"groups:read",
				"groups:history",
				"im:read",
				"im:history",
				"mpim:read",
				"mpim:history",
				"files:read",
			],
		},
	});
	const client = "123.456";
	const user = { id: "U01", scope: scopes.join(","), token_type: "user", access_token: key };
	const data = { team: { id: "T01" }, authed_user: user };
	const old = grant(data, client);
	assert.deepEqual(grant({ ...data, authed_user: { ...user, scope: `${user.scope},users:read` } }, client), old);
	const refreshed = { ...user, refresh_token: "synthetic", expires_in: 3600 };
	assert.ok(grant({ ...data, authed_user: refreshed }, client, old).expires);
	for (const change of [
		{ token_type: "bot" },

		{ id: "U99" },
		{ expires_in: 0 },
	])
		assert.throws(() => grant({ ...refreshed, ...change }, client, old), SlackError);
	assert.throws(() => grant({ ...refreshed, team: { id: "T99" } }, client, old), SlackError);
	assert.throws(() => grant(data, client, old), SlackError);
});

it("filters mixed search results and follows DM and group conversation permalinks", async (t) => {
	const requests: string[] = [];
	const stub = t.mock.method(globalThis, "fetch", async (url: string) => {
		requests.push(url);
		if (url.includes("assistant.search"))
			return Response.json({
				ok: true,
				results: {
					messages: [{ channel_id: "D01", message_ts: "1234567890.123456", content: "hello" }],
					files: [{ file_id: "F01", title: "report", url_private: "secret" }],
					channels: [{ channel_id: "G01", name: "group" }],
					users: [{ user_id: "U01", name: "Alice" }],
				},
			});
		return Response.json({ ok: true, messages: [{ ts: "1234567890.123456", text: "hi", reply_count: 1 }] });
	});
	const result = await readMessages(
		{
			kind: "search",
			query: "report",
			channelTypes: ["im", "mpim", "private_channel"],
			contentTypes: ["messages", "files", "users", "channels"],
		},
		"T01",
		key,
	);
	const body = JSON.parse(String(stub.mock.calls[0]?.arguments[1]?.body));
	assert.deepEqual(body.channel_types, ["im", "mpim", "private_channel"]);
	assert.deepEqual(body.content_types, ["messages", "files", "users", "channels"]);
	assert.equal(body.limit, 20);
	assert.ok(result.kind === "messages");
	assert.equal(result.messages[0]?.channel, "D01");
	assert.equal(result.channels?.[0]?.name, "group");
	assert.equal(result.files?.[0]?.id, "F01");
	assert.equal(result.users?.[0]?.id, "U01");
	assert.doesNotMatch(JSON.stringify(result), /secret/);
	const channel = "https://demo.slack.com/archives/D01/p1234567890123456";
	for (const link of [channel, `${channel}?thread_ts=1234567890.000002&cid=D01`]) {
		await readMessages({ kind: "thread", channel: link }, "T01", key);
		const params = new URL(requests.at(-1)!).searchParams;
		assert.equal(params.get("ts"), link === channel ? "1234567890.123456" : "1234567890.000002");
		assert.equal(params.get("channel"), "D01");
	}
	await readMessages({ kind: "history", channel: channel.replace("D01", "G01") }, "T01", key);
	assert.equal(new URL(requests.at(-1)!).searchParams.get("channel"), "G01");
	for (const invalid of [
		channel.replace("demo.slack.com", "slack.com.example.org"),
		"D01",
		`${channel}?thread_ts=bad`,
	])
		await assert.rejects(readMessages({ kind: "thread", channel: invalid }, "T01", key), /invalid_conversation/);
	assert.equal(requests.length, 4);
});
