import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, Workspace } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import {
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Connection } from "../contract.ts";
import { redirectUrl, scopes } from "../manifest.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

it("binds a native PKCE sign-in to one connection, rotates in the vault and checks access on every read", async (t) => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const h = await testHarness(server, { plugins: [root] }, context);
	t.after(() => h.close(context));
	const workspace = h.workspace;
	const principal = await owner(server, context);
	const parent = (await thingsStore(server.host, context)).pi;
	const create = (name: string, place = workspace) =>
		server.host.root(
			async (ctx) =>
				makeThing(
					await ctx.get(Things, {}),
					Connection,
					{ workspace: place, input: {}, name, by: { kind: "person", person: principal.person } },
					ctx,
				),
			context,
		);
	const { thing } = await create("First", parent);
	const { thing: other } = await create("Other");
	const run = async (connection: string) => {
		const code = `return await tools.kenson__slack__connection__search({connection:'${connection}',query:'test'})`;
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done"),
		]);
		assert.equal((await h.ask("Test Slack", context)).status, "done");
		return h.results().at(-1)!.text;
	};
	assert.match(await run(thing), /not_connected/);
	await h.host.root(async (ctx) => {
		const ref = await ctx.get(Connection.contract, { workspace, thing });
		assert.ok(ref.readMessages);
		assert.equal(ref.startSignIn, undefined);
		assert.equal(ref.signIn, undefined);
		assert.equal(ref.disconnect, undefined);
		await assert.rejects(async () => ref.readMessages!({ kind: "history", channel: "D01" }, ctx));
		await assert.rejects(async () => ref.readMessages!({ kind: "search", query: "test", limit: 16 }, ctx));
	}, context);
	const loopback = globalThis.fetch;
	let challenge = "";
	const calls: string[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
		if (url === "https://slack.com/api/oauth.v2.access" && options.body instanceof URLSearchParams) {
			const body = options.body;
			if (body.get("grant_type") === "refresh_token") {
				calls.push("refresh");
				if (body.get("refresh_token") !== "fixture-refresh") throw Error();
				return Response.json({
					ok: true,
					team: { id: "T01" },
					token_type: "user",
					scope: scopes.join(","),
					access_token: "fixture-replacement",
					refresh_token: "fixture-rotated",
					expires_in: 3600,
				});
			}
			calls.push("exchange");
			if (
				body.get("code") !== "synthetic" ||
				!challenge ||
				createHash("sha256")
					.update(body.get("code_verifier") ?? "")
					.digest("base64url") !== challenge ||
				body.has("client_secret")
			)
				throw Error();
			return Response.json({
				ok: true,
				team: { id: "T01" },
				authed_user: {
					id: "U01",
					scope: scopes.join(","),
					access_token: "fixture-initial",
					refresh_token: "fixture-refresh",
					expires_in: 30,
				},
			});
		}
		if (
			url !== "https://slack.com/api/assistant.search.context" ||
			new Headers(options.headers).get("Authorization") !== "Bearer fixture-replacement"
		)
			throw Error();
		calls.push("search");
		return Response.json({
			ok: true,
			results: {
				messages: [{ team_id: "T01", channel_id: "C01", message_ts: "123.000001", content: "Example result" }],
			},
		});
	});
	await server.host.root(
		async (ctx) => {
			const ref = await ctx.get(Connection.contract, { workspace, thing });
			assert.equal(ref.readMessages, undefined);
			const sign = await ctx.get(CredentialSignIns, { person: principal.person });
			const attempt = await ref.startSignIn!({}, ctx);
			const input = await until(
				sign.attempt,
				(a) => a?.status !== "working" || a.prompt !== null,
				within("client prompt", ctx),
			);
			assert.ok(input?.status === "working" && input.prompt?.type === "text");
			await sign.answer({ prompt: input.prompt.prompt, value: "123.456" }, ctx);
			const browser = await until(
				sign.attempt,
				(a) => a?.status !== "working" || a.prompt?.type === "manual_code",
				within("redirect", ctx),
			);
			assert.ok(browser?.status === "working", browser?.status);
			const notice = browser.notices.find((n) => n.type === "auth_url");
			assert.ok(notice?.type === "auth_url");
			const auth = new URL(notice.url);
			assert.equal(auth.origin, "https://slack.com");
			assert.equal(auth.searchParams.get("redirect_uri"), redirectUrl);
			assert.equal(auth.searchParams.get("user_scope"), scopes.join(","));
			challenge = auth.searchParams.get("code_challenge")!;
			const callback = redirectUrl.replace("localhost", "127.0.0.1");
			assert.equal((await loopback(`${callback}?code=synthetic&state=wrong`)).status, 400);
			assert.deepEqual(calls, []);
			assert.equal(
				(await loopback(`${callback}?code=synthetic&state=${auth.searchParams.get("state")}`)).status,
				200,
			);
			const finished = await until(sign.attempt, (a) => a?.status !== "working", within("exchange", ctx));
			assert.equal(finished?.status, "done");
			const wrong = await ctx.get(Connection.contract, { workspace, thing: other });
			await assert.rejects(wrong.signIn!({ attempt }, ctx));
			await ref.signIn!({ attempt }, ctx);
			await until(ref.team!, (value) => value === "T01", within("workspace", ctx));
			await assert.rejects(ref.signIn!({ attempt }, ctx));
		},
		context,
		{ principal },
	);
	assert.match(await run(other), /not_connected/);
	for (let i = 0; i < 2; i++) {
		const result = await run(thing);
		assert.match(result, /Example result/);
		assert.doesNotMatch(result, /fixture-/);
	}
	const show = (shown: boolean) =>
		server.host.root(
			async (ctx) => {
				await (await ctx.get(Workspace, { workspace })).hideThing!({ thing, shown }, ctx);
			},
			context,
			{ principal },
		);
	await show(false);
	assert.doesNotMatch(await run(thing), /Example result/);
	await show(true);
	assert.deepEqual(calls, ["exchange", "refresh", "search", "search"]);
	await server.host.root(
		async (ctx) => {
			const ref = await ctx.get(Connection.contract, { workspace, thing });
			await ref.disconnect!({}, ctx);
			await until(ref.team!, (v) => !v, within("disconnect", ctx));
		},
		context,
		{ principal },
	);
	assert.match(await run(thing), /not_connected/);
	await server.host.root(
		async (ctx) => {
			await (await ctx.get(Workspace, { workspace })).setRole!(
				{ party: { kind: "agent", session: h.session }, role: "viewer" },
				ctx,
			);
		},
		context,
		{ principal },
	);
	await h.host.root(async (ctx) => {
		assert.equal((await ctx.get(Connection.contract, { workspace, thing })).readMessages, undefined);
	}, context);
});
