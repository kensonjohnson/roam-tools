import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { record, type Service, type Status } from "../recording.ts";

const partial = { text: "partial", vad: true, endpoint: false };
function start(methods: Partial<Service> = {}, autoStop = true) {
	const calls: string[] = [];
	const statuses: Status[] = [];
	let audio!: (pcm: Uint8Array) => void;
	const driver = record(
		{
			start: async () => "ready",
			push: async () => partial,
			finish: async ({ seq }) => {
				calls.push(`finish ${seq}`);
				return " Final words ";
			},
			cancel: async () => {
				calls.push("cancel");
				return null;
			},
			...methods,
		},
		context,
		async (signal, send) => {
			audio = send;
			signal.addEventListener("abort", () => calls.push("abort"));
			return {
				start: () => calls.push("start"),
				stop: async () => {
					calls.push("stop");
					send(new Uint8Array([5, 6]));
				},
				cancel: () => {},
			};
		},
		(status) => statuses.push(status),
		autoStop,
	);
	return { ...driver, calls, statuses, send: (...bytes: number[]) => audio(new Uint8Array(bytes)) };
}

it("drains the last short frame in order before finalizing once", async () => {
	const first = Promise.withResolvers<string>();
	const frames: number[][] = [];
	const r = start({
		push: async ({ seq, pcm }) => {
			frames.push([seq, ...pcm]);
			return seq === 0 ? { ...partial, text: await first.promise } : partial;
		},
	});
	await setImmediate();
	r.send(1, 2);
	r.send(3, 4);
	r.stop();
	r.stop();
	await setImmediate();
	assert.deepEqual(r.calls, ["start", "stop"]);
	assert.deepEqual(frames, [[0, 1, 2]]);
	first.resolve("p");
	assert.deepEqual(await r.done, { final: "Final words", problem: undefined });
	assert.deepEqual(frames, [
		[0, 1, 2],
		[1, 3, 4, 5, 6],
	]);
	assert.deepEqual(r.calls, ["start", "stop", "finish 2", "abort"]);
});
it("discards a late final if Cancel wins during finish", async () => {
	const late = Promise.withResolvers<string>();
	const r = start({ finish: () => late.promise });
	await setImmediate();
	r.stop();
	await setImmediate();
	r.cancel();
	late.resolve("Never insert this");
	assert.deepEqual(await r.done, { final: undefined, problem: undefined });
	assert.deepEqual(r.calls, ["start", "stop", "abort", "cancel"]);
});
it("cancels a stalled stream without replay or an unbounded backlog", async () => {
	const reply = Promise.withResolvers<string>();
	const r = start({ push: async () => ({ ...partial, text: await reply.promise }) });
	await setImmediate();
	for (let i = 0; i < 27; i++) r.send(...new Uint8Array(2560));
	assert.deepEqual(await r.done, { final: undefined, problem: "slow" });
	reply.resolve("late");
	await setImmediate();
	assert.deepEqual(r.calls, ["start", "abort", "cancel"]);
	assert.equal(r.statuses.at(-1)?.text, "");
});
it("reports an unavailable recognizer or failed connection without inserting a partial", async () => {
	const unavailable = start({ start: async () => "setup" });
	assert.equal((await unavailable.done).problem, "setup");
	assert.deepEqual(unavailable.calls, ["abort"]);
	const r = start({
		push: async () => {
			throw new Error("link lost");
		},
	});
	await setImmediate();
	r.send(0, 1);
	assert.deepEqual(await r.done, { final: undefined, problem: "interrupted" });
	assert.deepEqual(r.calls, ["start", "abort", "cancel"]);
});

it("stops once on an endpoint and drains the worklet tail through normal finish", async () => {
	const r = start({
		start: async ({ autoStop }) => {
			assert.equal(autoStop, true);
			return "ready";
		},
		push: async () => ({ ...partial, endpoint: true }),
	});
	await setImmediate();
	r.send(1, 2);
	assert.deepEqual(await r.done, { final: "Final words", problem: undefined });
	assert.deepEqual(r.calls, ["start", "stop", "finish 2", "abort"]);
});
it("lets manual-only and unavailable detectors keep recording", async () => {
	for (const auto of [true, false]) {
		const r = start(
			{
				start: async ({ autoStop }) => {
					assert.equal(autoStop, auto);
					return "ready";
				},
				push: async () => ({ ...partial, vad: !auto, endpoint: true }),
			},
			auto,
		);
		await setImmediate();
		r.send(1, 2);
		await setImmediate();
		assert.equal(r.statuses.at(-1)?.phase, "recording");
		assert.equal(r.statuses.at(-1)?.manual, true);
		r.stop();
		assert.equal((await r.done).final, "Final words");
	}
});
it("does not stop on a delayed endpoint followed by more speech", async () => {
	const first = Promise.withResolvers<void>();
	const r = start({
		push: async ({ seq }) => {
			if (!seq) await first.promise;
			return { ...partial, endpoint: seq < 2 };
		},
	});
	await setImmediate();
	r.send(1, 2);
	r.send(...new Uint8Array(2560));
	first.resolve();
	await setImmediate();
	r.send(...new Uint8Array(2560));
	await setImmediate();
	assert.deepEqual(r.calls, ["start"]);
	r.cancel();
	assert.equal((await r.done).final, undefined);
});
it("still stops with a steady one-packet backlog after confirming a fresh quiet block", async () => {
	const replies = Array.from({ length: 6 }, () => Promise.withResolvers<void>());
	const r = start({
		push: async ({ seq }) => {
			await replies[seq]?.promise;
			return { ...partial, endpoint: true };
		},
	});
	await setImmediate();
	r.send(...new Uint8Array(2560));
	for (const reply of replies) {
		r.send(...new Uint8Array(2560));
		reply.resolve();
		await setImmediate();
	}
	assert.equal((await r.done).final, "Final words");
	assert.equal(r.calls.filter((c) => c === "stop").length, 1);
});

it("keeps incoming audio while the recognizer catches up after a long hesitation", async () => {
	const resume = Promise.withResolvers<void>();
	const received: number[] = [];
	const r = start({
		push: async ({ seq, pcm }) => {
			if (!seq) await resume.promise;
			received.push(...pcm);
			return partial;
		},
	});
	await setImmediate();
	for (let i = 0; i < 16; i++) r.send(...new Uint8Array(2560).fill(i));
	resume.resolve();
	r.stop();
	assert.equal((await r.done).final, "Final words");
	assert.deepEqual(received, [...Array.from({ length: 16 * 2560 }, (_, i) => Math.floor(i / 2560)), 5, 6]);
});
