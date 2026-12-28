import assert from "node:assert/strict";
import dns, { type LookupAddress } from "node:dns";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { it } from "node:test";
import { gzipSync } from "node:zlib";
import { readPage } from "../article.ts";
import { BYTE_LIMIT, destination, publicAddress, publicLookup, readBody } from "../network.ts";

const source = "https://news.example.org/start";
it("blocks non-public URLs, even normalized IP literals, credentials and redirect targets", async () => {
	for (const target of [
		"not a URL",
		"file:///tmp/test",
		"ftp://example.org/path",
		"http://user:pw@example.org/",
		"http://localhost.",
		"http://name.local",
		"http://server",
		"http://127.1",
		"http://2130706433",
		"http://0x7f000001",
		"http://0.0.0.0",
		"http://169.254.169.254",
		"http://168.63.129.16",
		"http://10.0.0.1",
		"http://100.64.0.1",
		"http://172.20.0.5",
		"http://192.168.2.2",
		"http://198.18.0.1",
		"http://224.1.2.3",
		"http://255.255.255.255",
		"http://[::1]",
		"http://[::ffff:c0a8:1]",
		"http://[fc00::1]",
		"http://[fe80::1]",
		"http://[64:ff9b::a00:1]",
		"http://[2002:7f00:1::]",
		"http://[2001:db8::1]",
	])
		assert.throws(() => destination(target), /blocked_url/, target);
	assert.equal(destination("https://[2606:4700:4700::1111]/").protocol, "https:");
	assert.equal(publicAddress("1.1.1.1"), true);
	let calls = 0;
	assert.deepEqual(
		await readPage(source, "", undefined, async () => {
			calls++;
			return { status: 307, location: "//127.0.0.1/", body: "" };
		}),
		{ kind: "error", code: "blocked_url" },
	);
	assert.equal(calls, 1);
	assert.deepEqual(await readPage(source, "", undefined, async () => ({ status: 308, location: "/loop", body: "" })), {
		kind: "error",
		code: "redirect_limit",
	});
	assert.deepEqual(
		await readPage(source, "", undefined, async () => ({ status: 200, type: "application/pdf", body: "" })),
		{ kind: "error", code: "unsupported_content" },
	);
});

it("checks all DNS answers at socket lookup and never looks up the approved peer twice", async (t) => {
	const addresses = [{ address: "1.1.1.1", family: 4 }];
	const lookup = t.mock.method(
		dns,
		"lookup",
		(_host: string, _options: object, done: (err: null, records: LookupAddress[]) => void) =>
			queueMicrotask(() => done(null, addresses)),
	);
	await new Promise<void>((resolve, reject) =>
		publicLookup("news.example.org", { all: true }, (error, records) => {
			if (error) return reject(error);
			assert.deepEqual(records, addresses);
			resolve();
		}),
	);
	assert.equal(lookup.mock.callCount(), 1);
	addresses.push({ address: "::1", family: 6 });
	// Real Node HTTP client; mixed answers are refused before a socket connects.
	assert.deepEqual(await readPage(source, ""), { kind: "error", code: "blocked_url" });
	assert.equal(lookup.mock.callCount(), 2);
});

it("shares one deadline across redirect hops and honors cancellation", async () => {
	const abort = new AbortController();
	const signals: AbortSignal[] = [];
	const result = await readPage(source, "", abort.signal, async (_url, _headers, signal) => {
		signals.push(signal);
		if (signals.length === 1) return { status: 301, body: "", location: "/next" };
		abort.abort(new DOMException("timeout", "TimeoutError"));
		signal.throwIfAborted();
		throw new Error("not aborted");
	});
	assert.equal(signals.length, 2);
	assert.equal(signals[0], signals[1]);
	assert.deepEqual(result, { kind: "error", code: "timeout" });
	assert.deepEqual(await readPage(source, "", AbortSignal.abort()), { kind: "error", code: "cancelled" });
});

it("bounds streamed bytes with or without Content-Length, and decoded gzip bytes", async () => {
	function response(body: Buffer, headers: Record<string, string> = {}) {
		const message = new IncomingMessage(new Socket());
		message.headers = headers;
		message.complete = true;
		message.push(body);
		message.push(null);
		return message;
	}
	const gzip = { "content-encoding": "gzip" };
	const big = Buffer.alloc(BYTE_LIMIT + 1);
	await assert.rejects(readBody(response(big)), /too_large/);
	await assert.rejects(
		readBody(response(Buffer.from("small"), { "content-length": String(big.length) })),
		/too_large/,
	);
	await assert.rejects(readBody(response(gzipSync(big), gzip)), /too_large/);
	assert.equal(await readBody(response(gzipSync("small"), gzip)), "small");
});

it("limits concurrent page reads across calls and releases slots after a failure", async () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const start = () =>
		readPage(source, "", undefined, async () => {
			await promise;
			return { status: 503, body: "" };
		});
	const pending = Array.from({ length: 4 }, start);
	assert.deepEqual(await start(), { kind: "error", code: "busy" });
	resolve();
	await Promise.all(pending);
	assert.deepEqual(await start(), { kind: "error", code: "http", status: 503 });
});
