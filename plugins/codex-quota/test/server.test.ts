import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Codex, Quota } from "../contract.ts";

it("admits only people managing the Codex provider and returns no quota for a provider without OAuth", async (t) => {
	const folder = await mkdtemp(join(tmpdir(), "quota-test-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	await writeFile(
		join(folder, "models.json"),
		JSON.stringify({ providers: { "openai-codex": { apiKey: "$SYNTHETIC_QUOTA_TEST" } } }),
	);
	const server = await testServer(
		{ admin: { folder }, plugins: [fileURLToPath(new URL("../", import.meta.url))] },
		context,
	);
	t.after(() => server.close(context));
	const admin = await owner(server, context);
	const store = await thingsStore(server.host, context);
	const workspace = store.pi;
	const viewer = await person(server, { name: "Reader", in: [workspace], role: "viewer" }, context);

	const row = (await store.placesIn(workspace, context)).find((r) => r.kind === Codex.name);
	assert.ok(row);
	const read = (principal: PiRoamPrincipal) =>
		server.host.root(async (ctx) => (await ctx.get(Quota, { workspace, thing: row.thing })).weekly.value, context, {
			principal,
		});
	assert.equal(await read(admin), null);
	await assert.rejects(read(viewer));
	await assert.rejects(read({ kind: "server" }));
});
