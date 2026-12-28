import assert from "node:assert/strict";
import { it } from "node:test";
import { color, countdown } from "../display.ts";
import { fetchWeekly, parseWeekly } from "../usage.ts";

const weekly = { limit_window_seconds: 604800, used_percent: 28.2, reset_after_seconds: 1200 };
const short = { limit_window_seconds: 18000, used_percent: 98 };
it("picks the weekly window independently of order, including additional rate limits", () => {
	assert.deepEqual(parseWeekly({ rate_limit: { primary_window: short, secondary_window: weekly } }, 0), {
		remaining: 72,
		resetAt: 1200000,
	});
	assert.deepEqual(
		parseWeekly({
			additional_rate_limits: [null, { rate_limit: { primary_window: { ...weekly, reset_at: 123456 } } }],
		}),
		{ remaining: 72, resetAt: 123456000 },
	);
	assert.equal(parseWeekly({ rate_limit: { primary_window: short } }), null);
	assert.equal(parseWeekly({ rate_limit: { secondary_window: { ...weekly, used_percent: "bad" } } }), null);
	assert.deepEqual(
		parseWeekly({ rate_limit: { primary_window: { ...weekly, used_percent: 103, reset_after_seconds: undefined } } }),
		{ remaining: 0, resetAt: null },
	);
});
it("colors remaining quota against time until reset, with fixed bands if time is missing", () => {
	const day = 86400000;
	assert.equal(color({ remaining: 28, resetAt: 2 * day }, 0), "positive");
	assert.equal(color({ remaining: 14, resetAt: 2 * day }, 0), "warning");
	assert.equal(color({ remaining: 13, resetAt: 2 * day }, 0), "negative");
	assert.equal(color({ remaining: 50, resetAt: null }, 0), "warning");
	assert.equal(color({ remaining: 19, resetAt: null }, 0), "negative");
	assert.equal(countdown(2 * day + 3600000, 0), "2d 1h");
	assert.equal(countdown(3900000, 0), "1h 5m");
	assert.equal(countdown(1000, 0), "1m");
});
const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "example-account" } };
const token = `test.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.test`;
const signal = new AbortController().signal;
it("uses only the fixed ChatGPT destination, refuses redirects and returns only the two display fields", async () => {
	let valid = false;
	const result = await fetchWeekly(token, signal, async (url, options) => {
		const headers = new Headers(options?.headers);
		valid =
			url === "https://chatgpt.com/backend-api/wham/usage" &&
			options?.redirect === "error" &&
			options.signal === signal &&
			headers.get("authorization") === `Bearer ${token}` &&
			headers.get("chatgpt-account-id") === "example-account";
		return Response.json({
			rate_limit: { primary_window: { ...weekly, reset_at: 123 } },
			account: "not for the page",
		});
	});
	assert.ok(valid);
	assert.deepEqual(result, { remaining: 72, resetAt: 123000 });
});
it("fails quietly without a claim, on cancellation, network errors, bad or oversized responses", async () => {
	let calls = 0;
	const fail = async () => {
		calls++;
		throw new Error("private provider message");
	};
	assert.equal(await fetchWeekly("invalid", signal, fail), null);
	assert.equal(await fetchWeekly(token, AbortSignal.abort(), fail), null);
	assert.equal(calls, 0);
	assert.equal(await fetchWeekly(token, signal, fail), null);
	assert.equal(calls, 1);
	for (const response of [
		new Response("private", { status: 401 }),
		new Response("not json"),
		Response.json({ rate_limit: { primary_window: weekly }, data: "x".repeat(140000) }),
	])
		assert.equal(await fetchWeekly(token, signal, async () => response), null);
});
