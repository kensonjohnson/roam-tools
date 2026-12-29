import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, Workspace } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { testAgent } from "../../../test/agent.ts";
import { Connection, ConnectionV2 } from "../contract.ts";
import { redirectUrl, scopes } from "../manifest.ts";
import { ConnectionV1 } from "../v1.ts";

it("binds a native PKCE sign-in to one connection, rotates in the vault and checks access on every read", async (t) => {
	const { server, harness, workspace, principal, run: script } = await testAgent(t, import.meta.url);
	const store = await thingsStore(server.host, context);
	const parent = store.pi;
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
	const run = (connection?: string, call = `search(${JSON.stringify({ connection, query: "test" })})`) =>
		script(`return await tools.kenson__slack__connection__${call}`);
	assert.match(await run(thing), /not_connected/);
	await harness.host.root(async (ctx) => {
		const ref = await ctx.get(Connection.contract, { workspace, thing });
		assert.ok(ref.readMessages);
		assert.equal(ref.startSignIn, undefined);
		assert.equal(ref.signIn, undefined);
		assert.equal(ref.disconnect, undefined);
		await assert.rejects(async () => ref.readMessages!({ kind: "history", channel: "" }, ctx));
		await assert.rejects(async () => ref.readMessages!({ kind: "search", query: "test", limit: 21 }, ctx));
	}, context);
	const loopback = globalThis.fetch;
	let challenge = "";
	let slackTeam = "T01";
	let user = "U01";
	const calls: string[] = [];
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let holdDownload = false;
	t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
		if (url === "https://slack.com/api/oauth.v2.access" && options.body instanceof URLSearchParams) {
			const body = options.body;
			if (body.get("grant_type") === "refresh_token") {
				calls.push("refresh");
				if (body.get("refresh_token") !== "fixture-refresh") throw Error();
				return Response.json({
					ok: true,
					team: { id: slackTeam, name: "Demo" },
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
				team: { id: slackTeam, name: "Demo" },
				authed_user: {
					id: user,
					scope: scopes.join(","),
					access_token: "fixture-initial",
					refresh_token: "fixture-refresh",
					expires_in: 30,
				},
			});
		}
		if (url === "https://slack.com/api/files.info?file=F01")
			return Response.json({
				ok: true,
				file: {
					id: "F01",
					name: "demo.txt",
					size: 5,
					url_private_download: "https://files.slack.com/private/demo",
				},
			});
		if (String(url) === "https://files.slack.com/private/demo") {
			if (holdDownload) {
				started.resolve();
				await finish.promise;
			}
			return new Response("hello");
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
				messages: [{ team_id: slackTeam, channel_id: "D01", message_ts: "123.000001", content: "Example result" }],
			},
		});
	});
	const connect = async (id: typeof thing, reconnect = false, expectFailure = false) =>
		server.host.root(
			async (ctx) => {
				const ref = await ctx.get(Connection.contract, { workspace, thing: id });
				assert.equal(ref.readMessages, undefined);
				const sign = await ctx.get(CredentialSignIns, { person: principal.person });
				const attempt = await ref.startSignIn!({}, ctx);
				if (!reconnect) {
					const input = await until(
						sign.attempt,
						(a) => a?.status !== "working" || a.prompt !== null,
						within("client prompt", ctx),
					);
					assert.ok(input?.status === "working" && input.prompt?.type === "text");
					await sign.answer({ prompt: input.prompt.prompt, value: "123.456" }, ctx);
				}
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
				assert.equal(auth.searchParams.get("client_id"), "123.456");
				assert.equal(auth.searchParams.get("redirect_uri"), redirectUrl);
				assert.equal(auth.searchParams.get("user_scope"), scopes.join(","));
				challenge = auth.searchParams.get("code_challenge")!;
				const callback = redirectUrl.replace("localhost", "127.0.0.1");
				const count = calls.length;
				assert.equal((await loopback(`${callback}?code=synthetic&state=wrong`)).status, 400);
				assert.equal(calls.length, count);
				assert.equal(
					(await loopback(`${callback}?code=synthetic&state=${auth.searchParams.get("state")}`)).status,
					200,
				);
				const finished = await until(sign.attempt, (a) => a?.status !== "working", within("exchange", ctx));
				if (expectFailure) {
					assert.equal(finished?.status, "ended");
					return;
				}
				assert.equal(finished?.status, "done");
				const wrong = await ctx.get(Connection.contract, { workspace, thing: id === other ? thing : other });
				await assert.rejects(wrong.signIn!({ attempt }, ctx));
				await ref.signIn!({ attempt }, ctx);
				await until(ref.team!, (value) => value === slackTeam, within("workspace", ctx));
				await assert.rejects(ref.signIn!({ attempt }, ctx));
			},
			context,
			{ principal },
		);
	await connect(thing);
	await harness.host.root(async (ctx) => {
		const previous = await ctx.get(ConnectionV2.contract, { workspace, thing });
		assert.equal((await previous.readMessages!({ kind: "workspace" }, ctx)).kind, "workspace");

		const legacy = await ctx.get(ConnectionV1.contract, { workspace, thing });
		assert.deepEqual(await legacy.readMessages!({ kind: "search", query: "test" }, ctx), {
			kind: "error",
			code: "access_denied",
		});
	}, context);
	assert.match(await run(other), /not_connected/);
	const listed = await run(undefined, "workspaces({})");
	assert.match(listed, /Demo/);
	assert.match(listed, /U01/);
	assert.doesNotMatch(listed, /fixture-/);
	for (const result of [
		await run(),
		await run(undefined, "search({workspace:'demo',query:'test'})"),
		await run(thing),
	]) {
		assert.match(result, /Example result/);
		assert.doesNotMatch(result, /fixture-/);
	}
	const folder = await mkdtemp(join(tmpdir(), "slack-it-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const outputPath = join(folder, "file");
	assert.match(await run(undefined, "file_info({fileId:'F01'})"), /demo.txt/);
	const download = `download_file(${JSON.stringify({ fileId: "F01", outputPath })})`;
	const saved = await run(undefined, download);
	assert.match(saved, /"bytes".*5/s);
	assert.equal(await readFile(outputPath, "utf8"), "hello");
	const device = (await store.placesIn(parent, context)).find((row) => row.kind === ThisDevice.name);
	assert.ok(device);
	const show = (shown: boolean, id: typeof device.thing = thing) =>
		server.host.root(
			async (ctx) => {
				await (await ctx.get(Workspace, { workspace })).hideThing!({ thing: id, shown }, ctx);
			},
			context,
			{ principal },
		);
	await show(false, device.thing);
	assert.match(await run(undefined, download), /access_denied/);
	await show(true, device.thing);
	await show(false);
	assert.doesNotMatch(await run(thing), /Example result/);
	assert.doesNotMatch(await run(undefined, "workspaces({})"), /Demo/);
	await show(true);
	assert.deepEqual(calls, ["exchange", "refresh", "search", "search", "search"]);
	user = "U99";
	await connect(thing, true, true);
	user = "U01";
	assert.match(await run(thing), /Example result/);
	await connect(thing, true);
	assert.match(await run(thing), /Example result/);
	slackTeam = "T02";
	await connect(other);
	assert.match(await run(), /ambiguous_workspace/);
	assert.match(await run(undefined, "search({workspace:'demo',query:'test'})"), /ambiguous_workspace/);
	// A long download must not hide its workspace or block selection of a different team.
	holdDownload = true;
	await harness.host.root(async (ctx) => {
		const ref = await ctx.get(Connection.contract, { workspace, thing });
		const pending = ref.readMessages!({ kind: "download", fileId: "F01", outputPath: join(folder, "second") }, ctx);
		try {
			await Promise.race([started.promise, pending.then(() => assert.fail("Download ended early"))]);
			assert.match(await run(undefined, "workspaces({})"), /T01/);
			assert.match(await run(undefined, "search({workspace:'demo',query:'test'})"), /ambiguous_workspace/);
			assert.match(await run(undefined, "search({workspace:'T02',query:'test'})"), /Example result/);
			assert.match(await run(thing), /busy/);
			const previous = await ctx.get(ConnectionV2.contract, { workspace, thing });
			assert.deepEqual(await previous.readMessages!({ kind: "search", query: "test" }, ctx), {
				kind: "error",
				code: "busy",
			});
		} finally {
			finish.resolve();
			await pending;
		}
		assert.equal((await pending).kind, "download");
	}, context);
	assert.match(await run(undefined, "search({workspace:'T02',query:'test'})"), /Example result/);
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
				{ party: { kind: "agent", session: harness.session }, role: "viewer" },
				ctx,
			);
		},
		context,
		{ principal },
	);
	await harness.host.root(async (ctx) => {
		assert.equal((await ctx.get(Connection.contract, { workspace, thing })).readMessages, undefined);
	}, context);
});
