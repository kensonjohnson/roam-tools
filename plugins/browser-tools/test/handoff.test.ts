import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { BrowserKind, type Command } from "../contract.ts";

it(
	"lets a person decline a global handoff and stop headless Chromium below the composer",
	{ skip: process.env.BROWSER_TEST !== "1" },
	async (t) => {
		const page = await openPage(
			{ plugins: [fileURLToPath(new URL("../", import.meta.url))], as: owner, viewport: DESKTOP },
			context,
		);
		t.after(() => page.close(context));
		const { browser, server } = page;
		const { workspace, pi } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person", person: page.as.person } as const;

			const { workspace } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: pi, by, name: "Test", input: { model: null, location: null } },
				ctx,
			);
			return { workspace, pi };
		}, context);
		await page.open(`/w/${pi}/${workspace}?app=pi.coding.app`);
		await browser.wait(`document.querySelector('[data-composer-field]')`);
		const { thing } = await server.host.root(
			async (ctx) =>
				makeThing(
					await ctx.get(Things, {}),
					BrowserKind,
					{ workspace: pi, by: { kind: "person", person: page.as.person }, name: "Browser Tools", input: {} },
					ctx,
				),
			context,
		);
		const run = (command: Command) =>
			server.host.root(
				async (ctx) => {
					const ref = await ctx.get(BrowserKind.contract, { workspace, thing });
					return ref.run!(command, ctx);
				},
				context,
				{ principal: { kind: "worker", session: sessionOf(workspace) } },
			);
		const stop = '[data-composer-below] [data-browser-action="stop"]';
		assert.equal(await browser.text(stop), "");
		const start = await run({ tool: "session", input: { action: "start" } });
		assert.ok(start.kind === "status" && start.session, JSON.stringify(start));
		await browser.wait(`document.querySelector('${stop}')?.checkVisibility()`);
		const pending = await run({ tool: "session", input: { action: "handoff", session: start.session } });
		assert.ok(pending.kind === "status" && pending.phase === "pending");
		const prompt = '[data-composer-below] [data-browser-action="open"]';
		await browser.wait(`document.querySelector('${prompt}')?.checkVisibility()`);
		assert.equal(await browser.text(prompt), "Approve and open window");
		await browser.click('[data-composer-below] [data-browser-action="deny"]');
		await browser.wait(
			`!document.querySelector('${prompt}') && document.querySelector('${stop}')?.checkVisibility()`,
		);
		await browser.click(stop);
		await browser.wait(
			`!document.querySelector('${stop}') && !document.querySelector('[data-composer-below]')?.innerText.includes('Browser operation in progress')`,
		);
		assert.deepEqual(await run({ tool: "session", input: { action: "status" } }), {
			kind: "status",
			phase: "idle",
			tabs: [],
		});
	},
);
