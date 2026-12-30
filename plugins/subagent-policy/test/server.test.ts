import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, type IdOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { type Change, Policy } from "../contract.ts";
import { server as fixture } from "./fixture.ts";

it("offers the policy to the main agent only when it can spawn with Codex", async (t) => {
	const setup = await fixture();
	t.after(setup.close);
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ ...setup.options, plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const principal = await owner(server, ctx);
		const store = await thingsStore(server.host, ctx);
		const pi = store.pi;
		const make = async (workspace: WorkspaceId) =>
			(
				await server.host.root(
					async (call) =>
						makeThing(
							await call.get(Things, {}),
							Policy,
							{
								workspace,
								by: { kind: "person", person: principal.person },
								name: "Subagent Policy",
								input: {},
							},
							call,
						),
					ctx,
				)
			).thing;
		const set = (workspace: WorkspaceId, thing: IdOf<typeof Policy>, change: Change) =>
			server.host.root(
				async (call) => (await call.get(Policy.contract, { workspace, thing })).set!(change, call),
				ctx,
				{ principal },
			);
		for (const spawn of [true, false]) {
			const plugins = [root, builtInPlugin("providers"), builtInPlugin("mentions")];
			if (spawn) plugins.push(builtInPlugin("subagents"));
			const h = await testHarness(server, { plugins }, ctx);
			try {
				const ask = async () => {
					h.respond([fauxAssistantMessage("Done")]);
					await h.ask("Test", ctx);
					return h.sections().get("subagent_policy");
				};
				assert.equal(await ask(), undefined);
				if (spawn) {
					const global = await make(pi);
					await h.held(global, (held) => held.granted.has("use"), ctx);
					const first = await ask();
					assert.match(first ?? "", /gpt-77-sol/);
					assert.equal(first, await ask());
					await store.setSwitch(
						{ workspace: h.workspace, item: { kind: "thing", thing: global }, shown: false },
						ctx,
					);
					assert.equal(await ask(), undefined);
					await store.setSwitch(
						{ workspace: h.workspace, item: { kind: "thing", thing: global }, shown: true },
						ctx,
					);
					await h.held(global, (held) => held.granted.has("use"), ctx);
					assert.equal(await ask(), first);
					const local = await make(h.workspace);
					await h.held(local, (held) => held.granted.has("use"), ctx);
					await h.host.root(
						async (call) =>
							assert.equal(
								(await call.get(Policy.contract, { workspace: h.workspace, thing: local })).set,
								undefined,
							),
						ctx,
					);
					await set(h.workspace, local, { task: "review", family: "terra" });
					await set(pi, global, { task: "review", thinking: "medium" });
					assert.match((await ask()) ?? "", /code review: .*gpt-77-terra","thinking":"medium/);
					await set(pi, global, { task: "review", family: "astra" });
					await set(h.workspace, local, { task: "review", family: null });
					assert.match((await ask()) ?? "", /code review: .*gpt-77-astra","thinking":"medium/);
				}
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(ctx);
			}
		}
	} finally {
		await server.close(ctx);
	}
});
