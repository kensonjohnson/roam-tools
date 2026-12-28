import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import type { Page } from "playwright";
import { Capture } from "../diagnostics.ts";

function fixture() {
	const page = new EventEmitter();
	const capture = new Capture(page as unknown as Page);
	const tab = { session: "demo", tab: "demo" };
	const start = (options: { messages?: boolean; paths?: boolean } = {}) =>
		capture.run({ ...tab, action: "start", ...options });
	const read = (after?: number) => {
		const result = capture.run({ ...tab, action: "read", after });
		assert.ok(result.kind === "diagnostics");
		return result;
	};
	const log = (text: string) => page.emit("console", { type: () => "warning", text: () => text });
	return { capture, tab, page, start, read, log };
}
const req = {
	url: () => "https://demo:fake@example.org/orders?code=fake#fake",
	method: () => "POST",
	resourceType: () => "fetch",
};
const response = { request: () => req, status: () => 404 };

it("starts off, returns only metadata by default, and correlates responses across reads", () => {
	const { page, start, read, log } = fixture();
	log("before");
	assert.equal(read().active, false);
	start();
	page.emit("response", response);
	page.emit("request", { ...req, url: () => "data:text/plain,fake" });
	log("fake");
	page.emit("pageerror", new Error("fake"));
	page.emit("request", req);
	const first = read();
	assert.deepEqual(
		first.events.map((e) => (e.kind === "console" ? e.level : e.outcome)),
		["warning", "pageerror", "pending"],
	);
	page.emit("response", response);
	const update = read(first.next);
	assert.equal(update.events.length, 1);
	const event = update.events[0];
	assert.ok(event?.kind === "network" && event.outcome === "response");
	assert.equal(event.status, 404);
	assert.equal(event.request, first.next);
	assert.equal(event.url, "https://example.org");
	assert.ok(event.elapsedMs! >= 0);
	assert.doesNotMatch(JSON.stringify(read()), /fake|orders|before/);
});

it("limits optional previews, ignores completions after clear, and tears down listeners", () => {
	const { page, start, read, log, capture, tab } = fixture();
	start({ paths: true, messages: true });
	log("demo warning");
	log("Authorization: Bearer fake");
	log("https://example.org/?code=fake");
	page.emit("request", req);
	page.emit("requestfailed", req);
	const data = read();
	assert.deepEqual(
		data.events.map((e) => (e.kind === "console" ? e.message : e.outcome)),
		["demo warning", "[redacted]", "[redacted]", "pending", "failed"],
	);
	assert.match(JSON.stringify(data), /example.org\/orders/);
	assert.doesNotMatch(JSON.stringify(data), /fake/);
	page.emit("request", req);
	capture.run({ ...tab, action: "clear" });
	page.emit("response", response);
	assert.deepEqual(read().events, []);
	assert.ok(read(data.next).truncated);
	log("post-clear");
	assert.equal(read().events.length, 1);
	start();
	log("fake");
	assert.equal(read().events.length, 1);
	assert.doesNotMatch(JSON.stringify(read()), /fake/);
	capture.run({ ...tab, action: "stop" });
	assert.deepEqual(page.eventNames(), []);
	assert.deepEqual(read().events, []);
	assert.equal(read().active, false);
});

it("reports event eviction and escaped output limits without skipping subsequent updates", () => {
	const { start, read, log } = fixture();
	start({ messages: true });
	for (let n = 0; n < 101; n++) log(String(n));
	const first = read();
	assert.equal(first.events.length, 100);
	assert.equal(first.events[0]?.seq, 2);
	assert.ok(first.truncated);
	assert.equal(read(1).truncated, false);
	for (let n = 0; n < 30; n++) log("\u0000".repeat(320));
	const next = read(first.next);
	assert.ok(next.truncated && next.events.length > 0);
	assert.ok(Buffer.byteLength(JSON.stringify(next)) < 16000);
	assert.equal(next.events.at(-1)?.seq, next.next);
	assert.deepEqual(read(next.next).events, []);
});
