import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { type BrowserContext, chromium } from "playwright";
import { Browser, type Launch, launchWith } from "../browser.ts";
import type { Command, Result, Status } from "../contract.ts";
import { acquire } from "../profiles.ts";

const signal = new AbortController().signal;
const start = { tool: "session", input: { action: "start" } } as const;
const named = { tool: "session", input: { action: "start", profile: "demo" } } as const;
function target(result: Result) {
	assert.ok(result.kind === "status" && result.session && result.tabs[0], JSON.stringify(result));
	return { session: result.session, tab: result.tabs[0] };
}
async function sandbox(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "roam-browser-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return root;
}
function fake(closeFails = false, page = new EventEmitter()) {
	const context = new EventEmitter();
	let connected = true;
	const browser = Object.assign(new EventEmitter(), { isConnected: () => connected });
	return Object.assign(context, {
		browser: () => browser,
		pages: () => [page],
		route: async () => {},
		setDefaultTimeout: () => {},
		close: async () => {
			if (closeFails) throw new Error("uncertain close");
			context.emit("close");
			// Deliver the separate browser event after context.close() has already resolved.
			setImmediate(() => {
				connected = false;
				browser.emit("disconnected");
			});
		},
	}) as unknown as BrowserContext;
}
async function setup(t: TestContext, launch: Launch) {
	const root = await sandbox(t);
	let current: Status;
	const browser = new Browser(
		root,
		"test",
		launch,
		(value) => {
			current = value;
		},
		join(root, "uploads"),
	);
	t.after(() => browser.shutdown());
	return { browser, run: (command: Command) => browser.run(command, signal), state: () => current, root };
}

it("pauses all automation, consumes approval once and never restores the previous tab", async (t) => {
	const launches: boolean[] = [];
	const { browser, run, state } = await setup(t, async (_dir, visible) => {
		launches.push(visible);
		return fake();
	});
	const first = target(await run(start));
	const handoff = { tool: "session", input: { action: "handoff", session: first.session } } as const;
	assert.deepEqual(await run(handoff), { kind: "status", phase: "pending", tabs: [] });
	const approval = { action: "open", id: state().id } as const;
	assert.deepEqual(await run({ tool: "screenshot", input: first }), { kind: "error", code: "paused" });
	assert.deepEqual(launches, [false]);
	assert.deepEqual(await browser.decide(approval, signal), { kind: "status", phase: "manual", tabs: [] });
	assert.deepEqual(await browser.decide(approval, signal), { kind: "error", code: "stale_session" });
	for (const tool of ["snapshot", "extract", "screenshot"] as const)
		assert.deepEqual(await run({ tool, input: first }), { kind: "error", code: "paused" });
	const second = target(await browser.decide({ id: state().id, action: "resume" }, signal));
	assert.notEqual(first.session, second.session);
	assert.notEqual(first.tab, second.tab);
	assert.deepEqual(await run(handoff), { kind: "error", code: "stale_session" });
	assert.deepEqual(launches, [false, true, false]);
});
it("erases diagnostics and downloads before handoff even on denial and isolates each tab", async (t) => {
	const first = new EventEmitter();
	const second = new EventEmitter();
	const context = fake(false, first);
	const { browser, run, state } = await setup(t, async () => context);
	const tab = target(await run({ tool: "session", input: { action: "start", downloads: true } }));
	const list = (session: string) => run({ tool: "artifacts", input: { session, action: "list" } });
	let cancelled = false;
	const pending = Promise.withResolvers<never>();
	(context as unknown as EventEmitter).emit("download", {
		page: () => first,
		createReadStream: () => pending.promise,
		cancel: async () => {
			cancelled = true;
			pending.reject(new Error("cancelled"));
		},
		delete: async () => {},
	});
	const active = await list(tab.session);
	assert.ok(active.kind === "artifacts" && active.items[0]?.state === "pending");
	(context as unknown as EventEmitter).emit("page", second);
	const status = await run({ tool: "session", input: { action: "status" } });
	assert.ok(status.kind === "status" && status.tabs[1]);
	const other = { ...tab, tab: status.tabs[1] };
	await run({ tool: "diagnostics", input: { ...tab, action: "start" } });
	first.emit("console", { type: () => "warning" });
	const isolated = await run({ tool: "diagnostics", input: { ...other, action: "read" } });
	assert.ok(isolated.kind === "diagnostics" && !isolated.active && !isolated.events.length);
	await run({ tool: "diagnostics", input: { ...other, action: "start" } });
	await run({ tool: "session", input: { action: "handoff", session: tab.session } });
	assert.ok(cancelled);
	assert.deepEqual(await list(tab.session), { kind: "error", code: "paused" });
	for (const page of [first, second]) assert.equal(page.listenerCount("request"), 0);
	const read = { tool: "diagnostics", input: { ...tab, action: "read" } } as const;
	assert.deepEqual(await run(read), { kind: "error", code: "paused" });
	const resumed = target(await browser.decide({ action: "deny", id: state().id }, signal));
	const files = await list(resumed.session);
	assert.ok(files.kind === "artifacts" && !files.enabled && !files.items.length);
	const empty = await run({ tool: "diagnostics", input: { ...resumed, action: "read" } });
	assert.ok(empty.kind === "diagnostics" && !empty.active && !empty.events.length);
	assert.deepEqual(await run(read), { kind: "error", code: "stale_session" });
});
it("never retries a failed headless launch visibly and keeps the uncertain lease", async (t) => {
	const calls: boolean[] = [];
	const { run } = await setup(t, async (_path, visible) => {
		calls.push(visible);
		throw new Error("private failure");
	});
	assert.deepEqual(await run(named), { kind: "error", code: "launch_failed" });
	assert.deepEqual(await run(named), { kind: "error", code: "profile_busy" });
	assert.deepEqual(calls, [false]);
});
it("exclusive private profiles survive clean release but reject unsafe files", async (t) => {
	const root = await sandbox(t);
	const lease = await acquire(root, "a", "example", signal);
	await assert.rejects(acquire(root, "a", "example", signal));
	const other = await acquire(root, "b", "example", signal);
	assert.notEqual(lease.path, other.path);
	await other.release();
	await lease.release();
	const next = await acquire(root, "a", "example", signal);
	assert.equal(next.path, lease.path);
	await next.release();
	await symlink(root, join(next.path, "unsafe"));
	await assert.rejects(acquire(root, "a", "example", signal), /Unsafe/);
	await assert.rejects(acquire(root, "a", "../bad", signal));
});
it("will not restart visibly after an unverified close", async (t) => {
	const { run, root, state, browser } = await setup(t, async (_path, visible) => {
		assert.equal(visible, false);
		return fake(true);
	});
	const { session } = target(await run(named));
	await run({ tool: "session", input: { action: "handoff", session } });
	assert.deepEqual(await browser.decide({ action: "open", id: state().id }, signal), {
		kind: "error",
		code: "close_unverified",
	});
	await browser.shutdown();
	await assert.rejects(acquire(root, "test", "demo", signal));
});
it("prevents overlapping work and cleans up a cancelled late launch", async (t) => {
	const begun = Promise.withResolvers<void>();
	const ready = Promise.withResolvers<BrowserContext>();
	const { run, browser, root } = await setup(t, async () => {
		begun.resolve();
		return ready.promise;
	});
	const controller = new AbortController();
	const pending = browser.run(start, controller.signal);
	await begun.promise;
	assert.deepEqual(await run(start), { kind: "error", code: "busy" });
	controller.abort();
	ready.resolve(fake());
	const result = await pending;
	assert.ok(result.kind === "error" && result.code === "cancelled");
	assert.deepEqual(await readdir(root), []);
});

it(
	"drives a local fixture without a visible launch, redacts snapshots and rejects stale targets",
	{ skip: process.env.BROWSER_TEST !== "1" },
	async (t) => {
		const server = createServer((_req, res) => {
			res.writeHead(200, { "content-type": "text/html" });
			res.end(
				`<main><input aria-label="Query"><input type="password" value="synthetic-secret"><a href="/path?token=synthetic-token">Link</a><button onclick="this.textContent='Done'">Run</button><button onclick="alert('private')">Ask</button><div>${"<button>Extra</button>".repeat(150)}</div></main>`,
			);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		t.after(() => {
			server.close();
		});
		const addr = server.address();
		assert.ok(addr && typeof addr !== "string");
		const url = `http://127.0.0.1:${addr.port}/`;
		const { run, browser } = await setup(t, async (path, visible) => {
			assert.equal(visible, false);
			return launchWith(chromium)(path, false);
		});
		try {
			const tab = target(await run(named));
			const navigate = (url: string) => run({ tool: "navigate", input: { ...tab, url } });
			assert.deepEqual(await navigate("file:///private"), { kind: "error", code: "invalid_input" });
			assert.deepEqual(await navigate(url), { kind: "done", tab: tab.tab, status: 200 });
			const snapshot = await run({ tool: "snapshot", input: tab });
			assert.ok(snapshot.kind === "snapshot" && snapshot.truncated, JSON.stringify(snapshot).slice(0, 120));
			assert.doesNotMatch(JSON.stringify(snapshot), /synthetic-/);
			const ref = (name: string) => snapshot.records.find((x) => x.name === name)!.ref!;
			const click = (name: string) => run({ tool: "action", input: { ...tab, action: "click", ref: ref(name) } });
			assert.equal(
				(await run({ tool: "action", input: { ...tab, action: "fill", ref: ref("Query"), value: "demo" } })).kind,
				"done",
			);
			assert.equal((await click("Run")).kind, "done");
			assert.deepEqual(await click("Run"), { kind: "error", code: "stale_ref" });
			assert.match(JSON.stringify(await run({ tool: "extract", input: tab })), /Done/);
			const shot = await run({ tool: "screenshot", input: tab });
			assert.ok(shot.kind === "image" && shot.data.startsWith("iVBOR"));
			const dialog = await click("Ask");
			assert.ok(dialog.kind === "dialog");
			assert.doesNotMatch(JSON.stringify(dialog), /private/);
			await run({ tool: "dialog", input: { ...tab, id: dialog.id, action: "dismiss" } });
			await navigate(url);
			assert.deepEqual(await click("Ask"), { kind: "error", code: "stale_ref" });
			const stopped = await run({ tool: "session", input: { action: "stop", session: tab.session } });
			assert.deepEqual(stopped, { kind: "status", phase: "idle", tabs: [] });
			assert.notEqual(target(await run(named)).session, tab.session);
		} finally {
			await browser.shutdown();
		}
	},
);

it("keeps a named profile locked if handoff ends without returning control", async (t) => {
	const { run, state, browser, root } = await setup(t, async () => fake());
	const { session } = target(await run(named));
	await run({ tool: "session", input: { action: "handoff", session } });
	await browser.decide({ action: "open", id: state().id }, signal);
	assert.equal(state().phase, "manual");
	await browser.shutdown();
	await assert.rejects(acquire(root, "test", "demo", signal));
});

it("passes headless explicitly and refuses an environment that forces Playwright Inspector", async () => {
	const calls: boolean[][] = [];
	const launch = launchWith({
		launchPersistentContext: async (_path, options) => {
			calls.push([options!.headless!, Boolean(options!.acceptDownloads)]);
			return fake();
		},
	});
	const original = process.env.PWDEBUG;
	try {
		delete process.env.PWDEBUG;
		await launch("test", false);
		await launch("test", false, true);
		await launch("test", true, true);
		process.env.PWDEBUG = "1";
		await assert.rejects(launch("test", false), /debugging/);
		assert.deepEqual(calls, [
			[true, false],
			[true, true],
			[false, false],
		]);
	} finally {
		if (original === undefined) delete process.env.PWDEBUG;
		else process.env.PWDEBUG = original;
	}
});
