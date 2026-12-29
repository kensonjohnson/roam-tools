import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { MachineProcessStarter } from "@earendil-works/pi-roam/v1/worker/environments";
import { invoke, toolEvent } from "../bridge.ts";

it("normalizes coding calls and never forwards patches, file contents, scripts or unrelated tools", () => {
	assert.deepEqual(toolEvent("bash", { command: "ls" })?.tool_input, { command: "ls" });
	assert.deepEqual(toolEvent("read", { path: "a", offset: 5, limit: 20 })?.tool_input, {
		file_path: "a",
		offset: 5,
		limit: 20,
	});
	for (const name of ["edit", "write"])
		assert.deepEqual(toolEvent(name, { path: "a", edits: [{}], content: "private" })?.tool_input, { file_path: "a" });
	assert.deepEqual(toolEvent("mcp__gortex__edit_file", { path: "a", content: "private" }), {
		event: "tool_call",
		tool_name: "edit_file",
		is_gortex_tool: true,
		tool_input: { path: "a" },
	});
	for (const name of ["codemode", "mcp__other__read", "other__service__search"])
		assert.equal(toolEvent(name, { code: "private" }), undefined);
});
const env = new NodeExecutionEnv({ cwd: process.cwd() });
const event = { event: "session_start" } as const;
it("accepts only bounded JSON decisions and fails open on invalid output, missing commands and nonzero exits", async () => {
	let output = "";
	let status = 0;
	const starter: MachineProcessStarter = {
		start: async (_env, { onStdout, argv }) => {
			assert.deepEqual(argv, ["gortex", "hook", "--agent=pi", "--mode=nudge"]);
			return {
				write: () => onStdout(Buffer.from(output)),
				closeStdin: () => {},
				close: () => {},
				exited: Promise.resolve(status),
			};
		},
	};
	const request = () => invoke(starter, env, "nudge", "fixture", event, ctx);
	for (output of [
		"",
		"null",
		"bad data",
		"[]",
		'{"block":"false"}',
		JSON.stringify({ block: true, reason: "x".repeat(66000) }),
	])
		assert.deepEqual(await request(), {});
	output = JSON.stringify({ block: true, reason: "x".repeat(2500), extra: "ignored" });
	assert.deepEqual(await request(), { block: true, reason: "x".repeat(2048) });
	status = 1;
	assert.deepEqual(await request(), {});
	assert.deepEqual(
		await invoke(
			{
				start: async () => {
					throw Error("not found");
				},
			},
			env,
			"deny",
			"fixture",
			event,
			ctx,
		),
		{},
	);
});
it("stops an in-flight hook on cancellation without applying a partial decision", async () => {
	const controller = new AbortController();
	const exited = Promise.withResolvers<number>();
	let stopped = false;
	const starter: MachineProcessStarter = {
		start: async (_env, { onStdout }) => ({
			write: () => {
				onStdout(Buffer.from('{"block":true}'));
				controller.abort();
			},
			closeStdin: () => {},
			close: () => {
				stopped = true;
				exited.resolve(0);
			},
			exited: exited.promise,
		}),
	};
	assert.deepEqual(await invoke(starter, env, "deny", "fixture", event, withAbortSignal(controller.signal, ctx)), {});
	assert.ok(stopped);
});
