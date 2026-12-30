import assert from "node:assert/strict";
import { unlink, writeFile } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person } from "@earendil-works/pi-roam/v1/testing";
import { Dictation, DictationV1 } from "../contract.ts";
import { fixture } from "./fixture.ts";

it("admits the owner, binds each recording to its page, and fails closed on malformed frames", async (t) => {
	const { server, binary } = await fixture(t);
	const who = await owner(server, context);
	const client = await server.client(who, context);
	const other = await server.client(who, context);
	const guest = await server.client(await person(server, { name: "Guest" }, context), context);
	const params = { composer: crypto.randomUUID() };
	const id = crypto.randomUUID();
	const frame = { id, seq: 0, pcm: new Uint8Array(2560) };
	const denied = { code: "forbidden" };
	await assert.rejects(
		guest.root(async (k) => (await k.get(Dictation, params)).start({ id, autoStop: true }, k), context),
		denied,
	);
	await client.root(async (ctx) => {
		const ref = await ctx.get(Dictation, params);
		assert.equal(await ref.start({ id, autoStop: true }, ctx), "ready");
		await other.root(async (k) => {
			const page = await k.get(Dictation, params);
			await assert.rejects(page.push(frame, k), denied);
			await assert.rejects(page.finish({ id, seq: 0 }, k), denied);
			await assert.rejects(page.cancel({ id }, k), denied);
			const another = await k.get(Dictation, { composer: crypto.randomUUID() });
			assert.equal(await another.start({ id, autoStop: true }, k), "busy");
		}, context);
		assert.deepEqual(await ref.push(frame, ctx), { text: "Partial words", endpoint: false, vad: true });
		assert.equal(await ref.finish({ id, seq: 1 }, ctx), "Final words");
		await assert.rejects(ref.push(frame, ctx), denied);
		for (const invalid of [
			{ ...frame, seq: 2 },
			{ ...frame, pcm: new Uint8Array(3) },
		]) {
			assert.equal(await ref.start({ id, autoStop: true }, ctx), "ready");
			await assert.rejects(ref.push(invalid, ctx), denied);
		}
		assert.equal(await ref.start({ id, autoStop: true }, ctx), "ready");
		await ref.cancel({ id }, ctx);
		await assert.rejects(ref.finish({ id, seq: 0 }, ctx), denied);
		await writeFile(`${binary}.end`, "");
		const old = await ctx.get(DictationV1, { composer: crypto.randomUUID() });
		assert.equal(await old.start({ id }, ctx), "ready");
		assert.equal(await old.push(frame, ctx), "Partial words");
		await old.cancel({ id }, ctx);
		for (const autoStop of [false, true]) {
			assert.equal(await ref.start({ id, autoStop }, ctx), "ready");
			assert.deepEqual(await ref.push(frame, ctx), { text: "Partial words", vad: autoStop, endpoint: autoStop });
			await ref.cancel({ id }, ctx);
		}
		await writeFile(`${binary}.legacy`, "");
		assert.equal(await ref.start({ id, autoStop: true }, ctx), "ready");
		assert.deepEqual(await ref.push(frame, ctx), { text: "Partial words", vad: false, endpoint: false });
		await ref.cancel({ id }, ctx);
		await unlink(binary);
		assert.equal(await ref.start({ id, autoStop: true }, ctx), "setup");
	}, context);
	assert.deepEqual(server.errors, []);
});
