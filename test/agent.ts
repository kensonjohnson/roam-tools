import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

/** One isolated Pi and scripted session for a plugin's server test. */
export async function testAgent(t: TestContext, testUrl: string) {
	const root = fileURLToPath(new URL("../", testUrl));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	const harness = await testHarness(server, { plugins: [root] }, context).catch(async (error) => {
		await server.close(context);
		throw error;
	});
	t.after(async () => {
		try {
			await harness.close(context);
		} finally {
			await server.close(context);
		}
	});
	const principal = await owner(server, context);
	const run = async (code: string) => {
		harness.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done"),
		]);
		assert.equal((await harness.ask("Run the test", context)).status, "done");
		return harness.results().at(-1)!.text;
	};
	return { server, harness, workspace: harness.workspace, principal, run };
}
