import assert from "node:assert/strict";
import { it } from "node:test";
import { responseRates } from "../rates.ts";

function response(output: number, durationMs: number, stopReason = "stop") {
	return { role: "assistant", usage: { output }, durationMs, stopReason };
}

it("weights replies by model duration, including tool requests but not tool execution", () => {
	const entries = [
		{ model: [response(120, 3000, "toolUse")] },
		{ model: [{ role: "toolResult", durationMs: 45000 }] },
		{ model: [response(80, 1000)] },
		{ model: [response(70, 500, "aborted")] },
	];
	assert.deepEqual(responseRates(entries), { last: 80, average: 50, count: 2 });
});

it("hides rates without a completed, timed response", () => {
	const invalid = [0, -1, Number.NaN, Infinity].flatMap((n) => [response(n, 1000), response(100, n)]);
	const skipped = ["aborted", "error", "pending", "deferred"].map((reason) => response(42, 100, reason));
	assert.equal(
		responseRates([
			{},
			{ model: [...invalid, ...skipped, { role: "assistant", stopReason: "stop", usage: { output: 20 } }] },
		]),
		undefined,
	);
});

it("takes the newest ten valid responses in order, even across multi-message entries", () => {
	const entries = [
		{ model: [response(1000, 1000)] },
		...Array.from({ length: 8 }, () => ({ model: [response(40, 1000)] })),
		{ model: [response(50, 1000), response(60, 1000, "length"), response(0, 100)] },
	];
	assert.deepEqual(responseRates(entries), { last: 60, average: 43, count: 10 });
});
