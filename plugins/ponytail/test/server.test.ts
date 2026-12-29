import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, type IdOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { testAgent } from "../../../test/agent.ts";
import { type Mode, Ponytail } from "../contract.ts";
import { guidance } from "../guidance.ts";

it("inherits one stable section, respects local overrides and drops it when off", async (t) => {
	const { server, harness: h, workspace, principal, run } = await testAgent(t, import.meta.url);
	const pi = (await thingsStore(server.host, context)).pi;
	const ask = async () => {
		await run("return 1");
		return h.sections().get("ponytail");
	};
	const make = async (at: WorkspaceId) => {
		const { thing } = await server.host.root(
			async (ctx) =>
				makeThing(
					await ctx.get(Things, {}),
					Ponytail,
					{ workspace: at, by: { kind: "person", person: principal.person }, name: "Ponytail", input: {} },
					ctx,
				),
			context,
		);
		await h.held(thing, (held) => held.granted.has("use"), context);
		return thing;
	};
	const set = (at: WorkspaceId, thing: IdOf<typeof Ponytail>, mode: Mode) =>
		server.host.root(
			async (ctx) => (await ctx.get(Ponytail.contract, { workspace: at, thing })).setMode!(mode, ctx),
			context,
			{ principal },
		);
	assert.equal(await ask(), undefined);
	const global = await make(pi);
	const first = await ask();
	assert.ok(first?.includes(guidance("full")!));
	assert.equal(await ask(), first);
	await set(pi, global, "lite");
	assert.ok((await ask())?.includes(guidance("lite")!));
	const local = await make(workspace);
	await h.host.root(
		async (ctx) => assert.equal((await ctx.get(Ponytail.contract, { workspace, thing: local })).setMode, undefined),
		context,
	);
	await set(workspace, local, "ultra");
	assert.ok((await ask())?.includes(guidance("ultra")!));
	await set(workspace, local, "off");
	assert.equal(await ask(), undefined);
	assert.deepEqual(h.errors, []);
});
