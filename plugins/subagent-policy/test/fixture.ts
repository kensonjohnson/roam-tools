import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A synthetic Codex catalog shared by the worker and Settings tests.
export async function server() {
	const folder = await mkdtemp(join(tmpdir(), "roam-delegation-"));
	await writeFile(join(folder, "pi.json"), JSON.stringify({ plugins: { on: ["kenson.delegation"] } }));
	await writeFile(
		join(folder, "models.json"),
		JSON.stringify({
			providers: {
				"openai-codex": {
					apiKey: "$SYNTHETIC_TEST_KEY",
					models: ["sol", "luna", "astra", "terra"].map((f) => ({ id: `gpt-77-${f}`, name: f, reasoning: true })),
				},
			},
		}),
	);

	return { options: { dataDir: folder }, close: () => rm(folder, { recursive: true, force: true }) };
}
