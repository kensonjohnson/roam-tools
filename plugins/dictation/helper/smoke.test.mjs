import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const binary = process.env.RECOGNIZER ?? "";
const model = process.env.RECOGNIZER_MODEL ?? "";
const skip = !binary || !model ? "Set RECOGNIZER and RECOGNIZER_MODEL to run Core ML smoke tests" : false;
const vad = process.env.RECOGNIZER_VAD;
const clips = process.env.RECOGNIZER_CLIPS;
const vadSkip = skip || (!vad && "Set RECOGNIZER_VAD to the Silero .mlmodelc directory");
const clipsSkip =
	vadSkip || (!clips && "Set RECOGNIZER_CLIPS to the directory with tools.pcm and real01.pcm (mono 16kHz float32 LE)");

/** @param {string} [vadPath] */
function env(vadPath) {
	const env = { ...process.env };
	delete env.ROAM_DICTATION_VAD;
	if (vadPath !== undefined) env.ROAM_DICTATION_VAD = vadPath;
	return env;
}

/** @param {number} length */
function header(length) {
	const buf = Buffer.alloc(4);
	buf.writeUInt32LE(length);
	return buf;
}

/** @param {string[]} args
 * @param {Buffer} input
 * @param {number} status
 * @param {string} [vadPath]
 */
function run(args, input, status, vadPath) {
	const result = spawnSync(binary, args, {
		env: env(vadPath),
		input,
		encoding: "utf8",
		timeout: 60_000,
		killSignal: "SIGKILL",
	});
	assert.ifError(result.error);
	assert.equal(result.status, status, result.stderr);
	assert.equal(result.stderr, "");
	return result.stdout
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

test("responds to split frames before the writer closes", { skip, timeout: 65_000 }, async (t) => {
	const child = spawn(binary, [model], { env: env() });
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

/** @param {Buffer} pcm */
function frames(pcm) {
	const packets = [];
	for (let start = 0; start < pcm.length; start += 2560) {
		const packet = pcm.subarray(start, start + 2560);
		packets.push(header(packet.length), packet);
	}
	return Buffer.concat(packets);
}

/** @param {string} name */
function samples(name) {
	assert.ok(clips);
	const floats = readFileSync(join(clips, name));
	assert.equal(floats.length % 4, 0);
	const pcm = Buffer.alloc(floats.length / 2);
	for (let i = 0; i < floats.length; i += 4) {
		const x = Math.round(floats.readFloatLE(i) * 32768);
		pcm.writeInt16LE(Math.max(-32768, Math.min(32767, x)), i / 2);
	}
	return pcm;
}

/** @param {number} seconds */
function silence(seconds) {
	return frames(Buffer.alloc(2 * Math.round(seconds * 16000)));
}

test("a missing VAD model falls back to the unchanged manual finish protocol", { skip }, () => {
	const missing = join(tmpdir(), `missing-${crypto.randomUUID()}.mlmodelc`);
	assert.deepEqual(run([model], Buffer.concat([silence(0.08), header(0)]), 0, missing), [
		{ ready: true, vad: false },
		{ text: "", endpoint: false, vad: false },
		{ text: "" },
	]);
});

test("silence alone never arms the endpoint", { skip: vadSkip }, () => {
	const replies = run([model], Buffer.concat([silence(3.2), header(0)]), 0, vad);
	assert.deepEqual(replies.shift(), { ready: true, vad: true });
	assert.deepEqual(replies.pop(), { text: "" });
	assert.equal(replies.length, 40);
	for (const reply of replies) assert.deepEqual(reply, { text: "", endpoint: false, vad: true });
});

test(
	"brief pauses don't stop speech and a pending endpoint clears when speech resumes",
	{ skip: clipsSkip, timeout: 65_000 },
	() => {
		const first = samples("tools.pcm");
		const next = samples("real01.pcm");
		const before = Math.ceil(first.length / 2560) + 10;
		const quiet = 38;
		const input = Buffer.concat([
			frames(first),
			silence(0.8),
			frames(first),
			silence(quiet * 0.08),
			frames(next),
			silence(quiet * 0.08),
			frames(Buffer.alloc(2)),
			header(0),
		]);
		const replies = run([model], input, 0, vad);
		assert.deepEqual(replies.shift(), { ready: true, vad: true });
		const final = replies.pop();
		assert.ok(replies.every((reply) => reply.vad === true));
		assert.ok(replies.slice(0, before).every((reply) => !reply.endpoint));
		const resume = replies.length - 1 - quiet - Math.ceil(next.length / 2560);
		const end = replies.findIndex((reply) => reply.endpoint);
		assert.ok(end >= before && end < resume - 1);
		assert.ok(replies.slice(end, resume).every((reply) => reply.endpoint));
		const again = replies.findIndex((reply, i) => i >= resume && !reply.endpoint);
		assert.ok(again >= resume && again < resume + 13);
		assert.equal(replies.at(-1).endpoint, true);
		assert.match(final.text, /npm.*Slack/i);
		assert.match(final.text, /help them out[.?!]?$/i);
		assert.deepEqual(Object.keys(final), ["text"]);
	},
);

test("manual finish before endpoint releases buffered audio", { skip: clipsSkip, timeout: 65_000 }, () => {
	const input = Buffer.concat([frames(samples("tools.pcm")), silence(1.2), header(0)]);
	const replies = run([model], input, 0, vad);
	assert.deepEqual(replies.shift(), { ready: true, vad: true });
	const final = replies.pop();
	assert.ok(replies.every((reply) => reply.vad && !reply.endpoint));
	assert.deepEqual(final, run([model], input, 0).at(-1));
});
