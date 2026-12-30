import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { record, type Service, type Status } from "../recording.ts";

function start(methods: Partial<Service> = {}) {
	const calls: string[] = [];
	const statuses: Status[] = [];
	let audio!: (pcm: Uint8Array) => void;
	const driver = record(
		{
			start: async () => "ready",
			push: async () => "partial",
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
	);
	return { ...driver, calls, statuses, send: (...bytes: number[]) => audio(new Uint8Array(bytes)) };
}

it("drains the last short frame in order before finalizing once", async () => {
	const first = Promise.withResolvers<string>();
	const frames: number[][] = [];
	const r = start({
		push: async ({ seq, pcm }) => {
			frames.push([seq, ...pcm]);
			return seq === 0 ? first.promise : "partial";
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
	const r = start({ push: () => reply.promise });
	await setImmediate();
	for (let i = 0; i < 10; i++) r.send(...new Uint8Array(2560));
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
