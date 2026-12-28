import assert from "node:assert/strict";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import { IncomingMessage } from "node:http";
import https from "node:https";
import { Socket } from "node:net";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, Workspace } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ConnectionKind } from "../contract.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

it("loads the plugin on an isolated Pi, uses the vault and checks current permissions on every call", async (t) => {
	// Exercise the actual server and worker facets, stubbing only the network boundary.
	const visited: string[] = [];
	const authenticated: boolean[] = [];
	const url = "https://example.org/brief";
	t.mock.method(
		https,
		"get",
		(to: URL, options: { headers: Record<string, string> }, respond: (response: IncomingMessage) => void) => {
			const api = to.hostname === "api.search.brave.com";
			visited.push(to.hostname);
			const token = options.headers["X-Subscription-Token"];
			authenticated.push(api ? token === "another-test-value" : token === undefined);
			const response = new IncomingMessage(new Socket());
			response.statusCode = 200;
			response.complete = true;
			response.push(
				Buffer.from(
					api
						? JSON.stringify({ web: { results: [{ title: "Test", url }] } })
						: "<main>Offline weather report</main>",
				),
			);
			response.push(null);
			respond(response);
			return new EventEmitter();
		},
	);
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
	t.mock.method(dns, "lookup", () => {
		throw new Error("unexpected network access");
	});
	const principal = await owner(server, context);
	const workspace = harness.workspace;
	const run = async (
		code = `return [await tools.kenson__brave__connection__search({query:'test'}),await tools.kenson__brave__connection__read({url:'${url}'})]`,
	) => {
		harness.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await harness.ask("Try both tools.", context)).status, "done");
		return harness.results().at(-1)!.text;
	};
	assert.match(await run(), /access_denied/);
	const { thing } = await server.host.root(
		async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				ConnectionKind,
				{ workspace, input: {}, name: "Test", by: { kind: "person", person: principal.person } },
				ctx,
			),
		context,
	);
	const answer = await run();
	assert.match(answer, /missing_key/);
	assert.match(answer, /Offline weather report/);
	await harness.host.root(async (ctx) => {
		const ref = await ctx.get(ConnectionKind.contract, { workspace, thing });
		assert.ok(ref.search && ref.readPage);
		assert.equal(ref.setKey, undefined);
	}, context);
	await server.host.root(
		async (ctx) => {
			const connection = await ctx.get(ConnectionKind.contract, { workspace, thing });
			for (const draft of ["synthetic-test-value", "another-test-value"]) {
				await connection.setKey!({ value: new TextEncoder().encode(draft) }, ctx);
				await until(connection.configured!, (value) => value, within("the key status", ctx));
			}
		},
		context,
		{ principal },
	);
	const enriched = await run(
		`return await tools.kenson__brave__connection__search({query:'test',fetch_content:true})`,
	);
	assert.match(enriched, /Offline weather report/);
	assert.deepEqual(visited, ["example.org", "api.search.brave.com", "example.org"]);
	assert.deepEqual(authenticated, [true, true, true]);
	await server.host.root(
		async (ctx) => {
			const connection = await ctx.get(ConnectionKind.contract, { workspace, thing });
			await connection.setKey!({ value: new Uint8Array() }, ctx);
			await until(connection.configured!, (value) => !value, within("key removal", ctx));
			const here = await ctx.get(Workspace, { workspace });
			await here.setRole!({ party: { kind: "agent", session: harness.session }, role: "viewer" }, ctx);
		},
		context,
		{ principal },
	);
	await harness.host.root(async (ctx) => {
		const ref = await ctx.get(ConnectionKind.contract, { workspace, thing });
		assert.equal(ref.search, undefined);
		assert.equal(ref.readPage, undefined);
	}, context);
	const denied = await run();
	assert.equal(denied.match(/access_denied/g)?.length, 2, denied);
});
