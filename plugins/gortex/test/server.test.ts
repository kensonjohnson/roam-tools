import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type FolderPath, Workspace } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Guidance, type Mode } from "../contract.ts";

// Both the MCP transport and hook run through Roam's machine service. Never start the user's daemon.
it("uses location-scoped native MCP, briefs once and checks direct and nested calls under live grants", async (t) => {
	const home = await realpath(await mkdtemp(join(tmpdir(), "roam-gortex-")));
	const old = { HOME: process.env.HOME, PATH: process.env.PATH };
	const cleanup: (() => Promise<void>)[] = [];
	t.after(async () => {
		try {
			for (const close of cleanup) await close();
		} finally {
			Object.assign(process.env, old);
			await rm(home, { recursive: true, force: true });
		}
	});
	process.env.HOME = home;
	process.env.PATH = home + delimiter + old.PATH;
	assert.equal(homedir(), home);
	const folder = join(home, "fixture");
	await mkdir(folder);
	await writeFile(join(home, "gortex"), await readFile(new URL("./gortex.cjs", import.meta.url)), { mode: 0o700 });
	await writeFile(join(folder, "demo.txt"), "native contents");
	const config = join(home, ".config", "pi");
	await mkdir(config, { recursive: true });
	await writeFile(
		join(config, "mcp.json"),
		JSON.stringify({ mcpServers: { gortex: { command: "gortex", args: ["mcp"], timeout: 600 } } }),
	);
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	cleanup.unshift(() => server.close(context));
	const store = await thingsStore(server.host, context);
	const device = (await store.placesIn(store.pi, context)).find((row) => row.kind === ThisDevice.name);
	assert.ok(device);
	const h = await testHarness(
		server,
		{
			plugins: [root, builtInPlugin("mcp"), builtInPlugin("tools"), builtInPlugin("environments")],
			location: { machine: device.thing as MachineId, folder: folder as FolderPath },
		},
		context,
	);
	cleanup.unshift(() => h.close(context));
	const workspace = h.workspace;
	const principal = await owner(server, context);
	const run = async (code?: string) => {
		h.respond([
			fauxAssistantMessage(
				[code ? fauxToolCall("codemode", { code }) : fauxToolCall("read", { path: "demo.txt" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done"),
		]);
		assert.equal((await h.ask("test", context)).status, "done");
		return h.results().at(-1)!.text;
	};
	assert.match(await run(), /native contents/);
	assert.equal(h.sections().get("gortex"), undefined);
	const { thing } = await server.host.root(
		async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				Guidance,
				{ workspace, name: "Test", input: {}, by: { kind: "person", person: principal.person } },
				ctx,
			),
		context,
	);
	const set = (mode: Mode) =>
		server.host.root(
			async (ctx) => (await ctx.get(Guidance.contract, { workspace, thing })).setMode!(mode, ctx),
			context,
			{ principal },
		);
	await h.held(thing, (h) => h.granted.has("use"), context);
	await h.host.root(
		async (ctx) => assert.equal((await ctx.get(Guidance.contract, { workspace, thing })).setMode, undefined),
		context,
	);
	const direct = await run();
	assert.match(h.sections().get("gortex") ?? "", /fixture briefing/);
	assert.match(direct, /consult the fixture/);
	assert.doesNotMatch(direct, /native contents/);
	const nested = await run(`return await tools.read({path:'demo.txt'})`);
	assert.match(nested, /consult the fixture/);
	const graph = await run(`return await tools.mcp__gortex__read({path:'demo.txt'})`);
	assert.match(graph, /graph result/);
	assert.match(graph, /graph guidance/);
	assert.equal((await readFile(join(folder, "events"), "utf8")).match(/session_start/g)?.length, 1);
	await run(`return await tools.mcp__gortex__read({path:'unreachable'})`);
	assert.match(await run(), /native contents/);
	await run(`return await tools.mcp__gortex__read({path:'demo.txt'})`);
	assert.match(await run(), /consult the fixture/);
	await set("enrich");
	const enriched = await run(
		`const text=await tools.read({path:'demo.txt'});return text==='native contents'?'unchanged':text`,
	);
	assert.match(enriched, /unchanged/);
	assert.match(enriched, /read guidance/);
	await set("brief");
	assert.match(await run(), /native contents/);
	assert.match(h.sections().get("gortex") ?? "", /fixture briefing/);
	await set("deny");
	const role = (role: "viewer" | "editor") =>
		server.host.root(
			async (ctx) =>
				(await ctx.get(Workspace, { workspace })).setRole!(
					{ party: { kind: "agent", session: h.session }, role },
					ctx,
				),
			context,
			{ principal },
		);
	await role("viewer");
	await run();
	assert.equal(h.sections().get("gortex"), undefined);

	await role("editor");
	assert.match(await run(), /consult the fixture/);
	await rm(join(config, "mcp.json"));
	await h.restart(context);
	assert.match(await run(), /native contents/);
	assert.equal(h.sections().get("gortex"), undefined);
	assert.deepEqual(h.errors, []);
});
