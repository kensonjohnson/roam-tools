import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";

it("offers the policy to the main agent only when it can spawn with Codex", async (t) => {
	const folder = await mkdtemp(join(tmpdir(), "roam-delegation-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	await writeFile(join(folder, "pi.json"), JSON.stringify({ plugins: { on: ["kenson.delegation"] } }));
	await writeFile(
		join(folder, "models.json"),
		JSON.stringify({
			providers: {
				"openai-codex": {
					apiKey: "$SYNTHETIC_TEST_KEY",
					models: [{ id: "gpt-77-sol", name: "Fixture", reasoning: true }],
				},
			},
		}),
	);
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ dataDir: folder, plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		for (const spawn of [false, true]) {
			const plugins = [root, builtInPlugin("providers"), builtInPlugin("mentions")];
			if (spawn) plugins.push(builtInPlugin("subagents"));
			const h = await testHarness(server, { plugins }, ctx);
			try {
				h.respond([fauxAssistantMessage("Done")]);
				await h.ask("Test", ctx);
				const text = h.sections().get("subagent_policy");
				if (spawn) assert.match(text ?? "", /gpt-77-sol/);
				else assert.equal(text, undefined);
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(ctx);
			}
		}
	} finally {
		await server.close(ctx);
	}
});
