import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal, sessionOf } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, openPage, owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Dashboard } from "../contract.ts";

const plugins = [fileURLToPath(new URL("../", import.meta.url))];
async function fixture(t: TestContext) {
	const home = await realpath(await mkdtemp(join(tmpdir(), "gortex-panel-")));
	const old = { HOME: process.env.HOME, PATH: process.env.PATH };
	t.after(async () => {
		Object.assign(process.env, old);
		await rm(home, { recursive: true, force: true });
	});
	await writeFile(join(home, "gortex"), await readFile(new URL("./dashboard.cjs", import.meta.url)), { mode: 0o700 });
	process.env.HOME = home;
	process.env.PATH = home + delimiter + old.PATH;
	const folder = join(home, "sample");
	await mkdir(folder);
	return { home, folder };
}

it("admits only owners, separates local CLI reports and validates repository changes", async (t) => {
	const { home, folder } = await fixture(t);
	const next = join(home, "sample-2; test");
	await mkdir(join(next, ".git"), { recursive: true });
	const server = await testServer({ plugins }, context);
	try {
		const store = await thingsStore(server.host, context);
		const principal = await owner(server, context);
		const admin = await person(server, { name: "Other", in: [store.pi], role: "admin" }, context);
		const read = (principal: PiRoamPrincipal, folder: string) =>
			server.host.root(async (ctx) => (await ctx.get(Dashboard, {})).report({ folder }, ctx), context, {
				principal,
			});
		await assert.rejects(read(admin, folder));
		await assert.rejects(read({ kind: "server" }, folder));
		const report = await read(principal, join(folder, "src"));
		assert.equal(report.current, folder);
		assert.equal(report.installed, "v2");
		assert.equal(report.daemon?.stale, true);
		assert.equal(report.repos?.[0]?.graph?.edges, 321);
		assert.equal(report.repos?.[0]?.saved, 8000);
		assert.equal(report.periods?.[0]?.tokens_saved, 750);
		assert.doesNotMatch(JSON.stringify(report), /fixture-only/);
		await writeFile(join(home, "offline"), "");
		const offline = await read(principal, next);
		assert.equal(offline.daemon, null);
		assert.equal(offline.current, null);
		assert.ok(offline.trackable);
		assert.equal(offline.repos?.[0]?.graph, null);
		const change = (action: "track" | "untrack" | "reindex", path: string, by: PiRoamPrincipal = principal) =>
			server.host.root(async (ctx) => (await ctx.get(Dashboard, {})).manage({ action, path }, ctx), context, {
				principal: by,
			});
		await assert.rejects(change("track", next, admin));
		assert.equal(await change("track", home), "invalid");
		assert.equal(await change("untrack", next), "invalid");
		assert.equal(await change("reindex", "--help"), "invalid");
		assert.equal(await change("track", next), "submitted");
		assert.equal(await change("reindex", folder), "submitted");
		assert.equal(await change("untrack", folder), "submitted");
		const calls = (await readFile(join(home, "changes"), "utf8"))
			.trim()
			.split("\n")
			.map((s) => JSON.parse(s));
		assert.deepEqual(calls, [
			["track", "--", next],
			[
				"call",
				"workspace_admin",
				"--index",
				folder,
				"--format",
				"json",
				"--json",
				JSON.stringify({ operation: "reindex", arguments: { path: folder } }),
			],
			["untrack", "--confirm", "--", folder],
		]);
	} finally {
		await server.close(context);
	}
});

it(
	"opens the owner dashboard at the current local folder without a guidance setting",
	{ skip: process.env.BROWSER_TEST !== "1" },
	async (t) => {
		const { folder } = await fixture(t);
		const page = await openPage({ plugins, as: owner, viewport: DESKTOP }, context);
		try {
			const { server, browser } = page;
			const store = await thingsStore(server.host, context);
			const device = (await store.placesIn(store.pi, context)).find((row) => row.kind === ThisDevice.name)!;
			const { workspace } = await server.host.root(
				async (ctx) =>
					makeWorkspace(
						await ctx.get(Things, {}),
						SessionWorkspace,
						{
							workspace: store.pi,
							by: { kind: "person", person: page.as.person },
							name: "Demo",
							input: {
								model: null,
								location: { kind: "folder", location: { machine: device.thing as MachineId, folder } },
							},
						},
						ctx,
					),
				context,
			);
			await assert.rejects(
				server.host.root(async (ctx) => (await ctx.get(Dashboard, {})).report({ folder }, ctx), context, {
					principal: { kind: "worker", session: sessionOf(workspace) },
				}),
			);
			await page.open(`/w/${store.pi}/${workspace}?app=pi.coding.app`);
			await browser.wait(`document.querySelector('[data-composer-field]')`);
			await browser.click("[data-coding-add]");
			await browser.click('[data-coding-add-item="kenson.gortex.dashboard"]');
			const pane = "[data-gortex-pane]";
			await browser.wait(`document.querySelector('${pane} select')`);
			assert.match(await browser.text(pane), /sample/);
			assert.match(await browser.text(pane), /75.0%/);
			await browser.click(`${pane} nav button:nth-child(2)`);
			await browser.click(`${pane} summary`);
			assert.match(await browser.text(pane), /321/);
			await browser.click(`${pane} nav button:nth-child(3)`);
			await browser.wait(`document.querySelector('${pane} code')?.innerText === 'search_text'`);
			assert.deepEqual(browser.errors, []);
		} finally {
			await page.close(context);
		}
	},
);
