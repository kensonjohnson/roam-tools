import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { it, type TestContext } from "node:test";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { Download } from "playwright";
import { Downloads } from "../artifacts.ts";
import type { Artifacts } from "../contract.ts";

function download(content: Buffer) {
	return {
		createReadStream: async () => Readable.from([content]),
		cancel: async () => {},
		delete: async () => {},
	} as unknown as Download;
}
const session = "demo";
async function fixture(t: TestContext) {
	const folder = await mkdtemp(join(await realpath(tmpdir()), "roam-artifacts-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const store = new Downloads(true);
	const run = (input: Static<typeof Artifacts>, signal = new AbortController().signal) =>
		store.run(input, folder, signal);
	const list = async () => {
		const result = await run({ session, action: "list" });
		assert.ok(result.kind === "artifacts");
		return result;
	};
	return { store, run, list, folder };
}

it("keeps bytes temporary, bounds reads and saves once with a private generated name", async (t) => {
	const { store, run, list, folder } = await fixture(t);
	const data = Buffer.alloc(49153, 253);
	await store.receive(download(data), "tab1");
	const item = (await list()).items[0]!;
	assert.equal(item.bytes, data.length);
	assert.deepEqual(await readdir(folder), []);
	const read = { session, action: "read", id: item.id } as const;
	const first = await run(read);
	assert.ok(first.kind === "artifacts" && first.chunk?.truncated);
	assert.equal(first.chunk.next, 49152);
	const last = await run({ ...read, offset: first.chunk.next });
	assert.ok(last.kind === "artifacts" && last.chunk && !last.chunk.truncated);
	assert.deepEqual(Buffer.from(first.chunk.base64 + last.chunk.base64, "base64"), data);
	assert.equal((await run({ ...read, offset: data.length + 1 })).kind, "error");
	assert.equal((await new Downloads(true).run(read, folder, new AbortController().signal)).kind, "error");
	const save = { session, action: "save", id: item.id } as const;
	await run(save);
	await run(save);
	const path = (await list()).items[0]!.saved!;
	assert.equal(path, join(folder, `${item.id}-download.bin`));
	assert.equal((await stat(path)).mode & 0o777, 0o600);
	await run({ ...read, action: "delete" });
	assert.equal((await run(read)).kind, "error");
	store.stop();
	assert.deepEqual(await readFile(path), data);
	assert.equal((await readdir(folder)).length, 1);
});

it("refuses redirected or occupied destinations and never publishes aborted writes", async (t) => {
	const { store, run, list, folder } = await fixture(t);
	await store.receive(download(Buffer.from("demo")), "tab");
	const { id } = (await list()).items[0]!;
	const save = { session, id, action: "save" } as const;
	await assert.rejects(run(save, AbortSignal.abort()));
	assert.deepEqual(await readdir(folder), []);
	const alias = join(folder, "alias");
	await symlink(folder, alias);
	await assert.rejects(store.run(save, alias, new AbortController().signal), /Unsafe/);
	const existing = join(folder, `${id}-download.bin`);
	await writeFile(existing, "keep");
	await assert.rejects(run(save), { code: "EEXIST" });
	assert.equal(await readFile(existing, "utf8"), "keep");
	assert.equal((await list()).items[0]?.saved, undefined);
	assert.equal((await readdir(folder)).length, 2);
});

it("reports limits and cleanup failures without retaining partial files or raw errors", async (t) => {
	const { store, run, list } = await fixture(t);
	const file = download(Buffer.alloc(8 * 1024 * 1024 + 1));
	await store.receive(file, "tab");
	file.createReadStream = async () => {
		throw new Error("private error");
	};
	file.delete = async () => {
		throw new Error("private name");
	};
	await store.receive(file, "tab");
	await store.receive(download(Buffer.alloc(0)), "tab");
	await store.receive(download(Buffer.alloc(1)), "tab");
	let rejected = 0;
	file.cancel = async () => {
		rejected++;
	};
	await store.receive(file, "tab");
	const result = await list();
	assert.equal(result.rejected, 1);
	assert.equal(rejected, 1);
	assert.ok(result.cleanupWarning);
	assert.deepEqual(
		result.items.map((i) => i.state),
		["too_large", "failed", "ready", "ready"],
	);
	assert.doesNotMatch(JSON.stringify(result), /private/);
	assert.equal((await run({ action: "read", session, id: result.items[0]!.id })).kind, "error");
});

it("cancels unfinished transfers without republishing late bytes", async (t) => {
	const { store, run, list } = await fixture(t);
	for (const action of ["delete", "timeout", "stop"]) {
		const pending = Promise.withResolvers<Readable>();
		const file = download(Buffer.alloc(0));
		let cancelled = false;
		file.cancel = async () => {
			cancelled = true;
		};
		file.createReadStream = () => pending.promise;
		if (action === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
		const transfer = store.receive(file, "tab");
		const { id, state } = (await list()).items[0]!;
		assert.equal(state, "pending");
		if (action === "delete") await run({ action, session, id });
		else if (action === "timeout") t.mock.timers.tick(60000);
		else store.stop();
		assert.ok(cancelled);
		pending.resolve(Readable.from([Buffer.from("late")]));
		await transfer;
		if (action === "timeout") {
			assert.equal((await list()).items[0]?.state, "timeout");
			await run({ action: "delete", session, id });
			t.mock.timers.reset();
		}
		assert.deepEqual((await list()).items, []);
	}
	assert.equal((await list()).enabled, false);
});
