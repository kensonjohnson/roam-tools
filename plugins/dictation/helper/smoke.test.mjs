import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const binary = process.env.RECOGNIZER ?? "";
const model = process.env.RECOGNIZER_MODEL ?? "";
const skip = !binary || !model ? "Set RECOGNIZER and RECOGNIZER_MODEL to run Core ML smoke tests" : false;

/** @param {number} length */
function header(length) {
	const buf = Buffer.alloc(4);
	buf.writeUInt32LE(length);
	return buf;
}

/** @param {string[]} args
 * @param {Buffer} input
 * @param {number} status
 */
function run(args, input, status) {
	const result = spawnSync(binary, args, { input, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
	assert.ifError(result.error);
	assert.equal(result.status, status, result.stderr);
	assert.equal(result.stderr, "");
	return result.stdout
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

test("responds to split frames before the writer closes", { skip, timeout: 65_000 }, async (t) => {
	const child = spawn(binary, [model]);
	t.after(() => child.kill("SIGKILL"));
	const closed = once(child, "close");
	const stdout = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (data) => {
		stderr += data;
	});
	async function message() {
		const line = await stdout.next();
		assert.equal(line.done, false);
		return JSON.parse(line.value);
	}

	assert.deepEqual(await message(), { ready: true });
	const frameHeader = header(5_120);
	child.stdin.write(frameHeader.subarray(0, 1));
	await delay(10);
	child.stdin.write(frameHeader.subarray(1));
	child.stdin.write(Buffer.alloc(2));
	await delay(10);
	child.stdin.write(Buffer.alloc(5_118));
	assert.deepEqual(await message(), { text: "" });
	child.stdin.write(Buffer.concat([header(2), Buffer.alloc(2)]));
	assert.deepEqual(await message(), { text: "" });
	child.stdin.write(header(0));
	assert.deepEqual(await message(), { text: "" });
	assert.deepEqual(await closed, [0, null]);
	assert.equal(stderr, "");
	assert.equal((await stdout.next()).done, true);
});

test("clean EOF cancels without a final message", { skip }, () => {
	assert.deepEqual(run([model], Buffer.alloc(0), 0), [{ ready: true }]);
});

test("rejects odd, oversized, and truncated frames", { skip }, () => {
	for (const input of [
		header(3),
		header(5_122),
		header(0xffffffff),
		Buffer.alloc(3),
		Buffer.concat([header(4), Buffer.alloc(2)]),
	]) {
		assert.deepEqual(run([model], input, 2), [{ ready: true }]);
	}
});

test("rejects missing or extra arguments", { skip }, () => {
	assert.deepEqual(run([], Buffer.alloc(0), 2), []);
	assert.deepEqual(run([model, "extra"], Buffer.alloc(0), 2), []);
});
