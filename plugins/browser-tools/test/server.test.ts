import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { envPathsOn, makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { BrowserKind, BrowserKindV1, BrowserKindV2 } from "../contract.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
it("checks access for every call and keeps window approval out of agent tools", async (t) => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	const h = await testHarness(server, { plugins: [root] }, context).catch(async (e) => {
		await server.close(context);
		throw e;
	});
	t.after(async () => {
		try {
			await h.close(context);
		} finally {
			await server.close(context);
		}
	});
	const workspace = h.workspace;
	const principal = await owner(server, context);
	const run = async (code: string) => {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done"),
		]);
		assert.equal((await h.ask("Run the test", context)).status, "done");
		return h.results().at(-1)!.text;
	};
	const status = "return await tools.kenson__browser__tools__session({action:'status'})";
	assert.match(await run(status), /access_denied/);
	const { thing } = await server.host.root(
		async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				BrowserKind,
				{ workspace, input: {}, name: "Test", by: { kind: "person", person: principal.person } },
				ctx,
			),
		context,
	);
	assert.match(await run(status), /idle/);
	await h.host.root(async (ctx) => {
		const ref = await ctx.get(BrowserKind.contract, { workspace, thing });
		assert.ok(ref.run);
		assert.equal(ref.decide, undefined);
		const v2 = await ctx.get(BrowserKindV2.contract, { workspace, thing });
		assert.deepEqual(
			await v2.run!({ tool: "diagnostics", input: { action: "read", session: "demo", tab: "demo" } }, ctx),
			{ kind: "error", code: "stale_session" },
		);
		const previous = await ctx.get(BrowserKindV1.contract, { workspace, thing });
		assert.deepEqual(await previous.run!({ tool: "session", input: { action: "status" } }, ctx), {
			kind: "status",
			phase: "idle",
			tabs: [],
		});
	}, context);
	if (process.env.BROWSER_TEST === "1") {
		const site = createServer((request, response) => {
			if (request.url === "/export") {
				response.writeHead(200, {
					"content-disposition": 'attachment; filename="../../ignored.exe"',
					"content-type": "application/octet-stream",
				});
				response.end("synthetic download");
				return;
			}
			if (request.url?.startsWith("/missing.js")) {
				response.writeHead(404, { "content-type": "application/javascript", "x-test": "private-fixture" });
				response.end("private-fixture");
				return;
			}
			response.writeHead(200, { "content-type": "text/html" });
			response.end(
				`<script src="/missing.js?id=private-fixture"></script><script>console.warn("fixture ready");throw Error("fixture fault")</script><button onclick="this.textContent='Verified'">Press</button><a href="/export" download>Export</a>`,
			);
		});
		await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
		t.after(() => {
			site.close();
		});
		const address = site.address();
		assert.ok(address && typeof address !== "string");
		const result = await run(`
   const start=await tools.kenson__browser__tools__session({action:'start',downloads:true});
   if(!start.session)return start;
   const tab={session:start.session,tab:start.tabs[0]};
   const capture = input=>tools.kenson__browser__tools__diagnostics({...tab, ...input});
   const started=await capture({action:'start',messages:true,paths:true});
   if (!started.active) return started;
   const nav=await tools.kenson__browser__tools__navigate({...tab,url:'http://127.0.0.1:${address.port}/'});
   if(nav.kind!=="done")return nav;
   const log=await capture({action:'read'});
   if (!log.events?.some(e=>e.status===200 && e.outcome==='response' && e.resource==='document'))return log;
   if (!log.events.some(e=>e.status===404 && e.url.endsWith('/missing.js')))return log;
   if (JSON.stringify(log).includes('private-fixture'))return 'unexpected private data';
   const tree=await tools.kenson__browser__tools__snapshot(tab);
   if(tree.kind!=="snapshot")return tree;
   const action=await tools.kenson__browser__tools__action({...tab,ref:tree.records.find(x=>x.name==='Press').ref,action:'click'});
   if(action.kind!=="done")return action;
   const text=await tools.kenson__browser__tools__extract(tab);
   const tree2=await tools.kenson__browser__tools__snapshot(tab);
   const clicked=await tools.kenson__browser__tools__action({...tab,ref:tree2.records.find(x=>x.name==='Export').ref,action:'click'});
   if(clicked.kind!=='done')return clicked;
   const artifacts=input=>tools.kenson__browser__tools__artifacts({...input,session:start.session});
   let files;
   for(let i=0;i<30;i++){
    files=await artifacts({action:'list'});
    if(files.kind!=='artifacts'||files.items[0]?.state==='ready')break;
   }
   const file=files.items?.[0];
   if(!files.enabled||file?.state!=='ready'||file.tab!==tab.tab||JSON.stringify(files).includes('ignored.exe'))return files;
   const content=await artifacts({action:'read',id:file.id});
   const saved=await artifacts({action:'save',id:file.id});
   if(!saved.items?.[0]?.saved)return 'save failed';
   const shot=await tools.kenson__browser__tools__screenshot(tab);
   if(shot.kind==='image') image(shot);
   return [start.phase,shot.kind,text,content.chunk?.base64,log.events.filter(e=>e.kind==="console"),await tools.kenson__browser__tools__session({action:'handoff',session:start.session})]`);
		assert.match(result, /headless/);
		assert.match(result, /Verified/);
		assert.ok(result.includes(Buffer.from("synthetic download").toString("base64")), result.slice(0, 300));
		assert.match(result, /fixture ready/);
		assert.match(result, /fixture fault/);
		assert.match(result, /image/);
		assert.match(result, /pending/);
		const folder = join(envPathsOn(process.platform, {}, server.home).uploads, workspace);
		const files = await readdir(folder);
		assert.equal(files.length, 1);
		assert.match(files[0]!, /^[a-f0-9-]{36}-download\.bin$/);
		assert.equal(await readFile(join(folder, files[0]!), "utf8"), "synthetic download");
	}
	await server.host.root(
		async (ctx) => {
			const ref = await ctx.get(BrowserKind.contract, { workspace, thing });
			assert.equal(ref.run, undefined);
			assert.ok(ref.decide);
			if (process.env.BROWSER_TEST === "1") {
				const before = ref.status!.value;
				assert.equal(before.phase, "pending");
				const denied = await ref.decide({ action: "deny", id: before.id }, ctx);
				assert.ok(denied.kind === "status" && denied.phase === "headless");
				assert.deepEqual(await ref.decide({ action: "deny", id: before.id }, ctx), {
					kind: "error",
					code: "stale_session",
				});
				const stopped = await ref.decide({ action: "stop", id: denied.session! }, ctx);
				assert.ok(stopped.kind === "status" && stopped.phase === "idle");
			}
			await (await ctx.get(Workspace, { workspace })).setRole!(
				{ party: { kind: "agent", session: h.session }, role: "viewer" },
				ctx,
			);
		},
		context,
		{ principal },
	);
	assert.match(await run(status), /access_denied/);
});
