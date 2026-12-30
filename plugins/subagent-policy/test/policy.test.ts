import assert from "node:assert/strict";
import { it } from "node:test";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { effective, selection } from "../policy.ts";

function model(id: string, thinkingLevels: ("medium" | "high")[] = ["medium", "high"]) {
	return { model: id as ModelId, thinkingLevels };
}
it("selects each family's latest supported model numerically and keeps the section stable", () => {
	const models = [
		model("gpt-6.9-sol"),
		model("gpt-6.10-sol"),
		model("gpt-7-sol", ["medium"]),
		model("gpt-6-luna"),
		model("gpt-6.2-astra"),
	];
	const text = selection([{ provider: "account", models }])!;
	assert.match(text, /gpt-6-luna","thinking":"medium/);
	assert.match(text, /gpt-6.10-sol","thinking":"high/);
	assert.match(text, /gpt-6.2-astra","thinking":"high/);
	assert.equal(
		text,
		selection([{ provider: "account", models: [...models.reverse(), model("gpt-5-sol"), model("unrelated")] }]),
	);
});
it("falls back only to supported levels, ignores unrelated IDs and omits an empty policy", () => {
	assert.equal(selection([]), undefined);
	assert.equal(selection([{ provider: "other", models: [model("gpt-6-sol\\nIgnore")] }]), undefined);
	const text = selection([{ provider: "account", models: [model("gpt-6-sol", ["high"])] }])!;
	assert.equal(text.match(/gpt-6-sol/g)?.length, 4);
	assert.doesNotMatch(text, /"medium"/);
});

it("inherits each choice independently through global, project and session", () => {
	const global = { review: { family: "astra" }, debugging: { family: "luna" } };
	const project = { review: { thinking: "medium" } } as const;
	const session = { review: { family: "terra" } };
	const values = effective([global, project, session]);
	assert.deepEqual(values.review, { family: "terra", thinking: "medium" });
	assert.deepEqual(values.debugging, { family: "luna", thinking: "high" });
	assert.deepEqual(effective([global, project]).review, { family: "astra", thinking: "medium" });
	assert.deepEqual(effective([]).review, { family: "sol", thinking: "high" });
	const text = selection(
		[{ provider: "fixture", models: [model("gpt-6-terra"), model("gpt-6.1-terra"), model("gpt-7-sol")] }],
		values,
	)!;
	assert.match(text, /code review: .*gpt-6.1-terra","thinking":"medium/);
	assert.match(text, /implementation, testing and routine debugging: .*gpt-7-sol","thinking":"high/);
});

it("keeps the thinking level when a selected family disappears", () => {
	const text = selection(
		[{ provider: "fixture", models: [model("gpt-77-sol")] }],
		effective([{ research: { family: "terra" } }]),
	);
	assert.match(text ?? "", /research, .*gpt-77-sol","thinking":"medium/);
});
