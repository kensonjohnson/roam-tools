import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person } from "@earendil-works/pi-roam/v1/testing";
import { Dictation } from "../contract.ts";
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
		guest.root(async (k) => (await k.get(Dictation, params)).start({ id }, k), context),
		denied,
	);
	await client.root(async (ctx) => {
		const ref = await ctx.get(Dictation, params);
		assert.equal(await ref.start({ id }, ctx), "ready");
		await other.root(async (k) => {
			const page = await k.get(Dictation, params);
			await assert.rejects(page.push(frame, k), denied);
			await assert.rejects(page.finish({ id, seq: 0 }, k), denied);
			await assert.rejects(page.cancel({ id }, k), denied);
			const another = await k.get(Dictation, { composer: crypto.randomUUID() });
			assert.equal(await another.start({ id }, k), "busy");
		}, context);
		assert.equal(await ref.push(frame, ctx), "Partial words");
		assert.equal(await ref.finish({ id, seq: 1 }, ctx), "Final words");
		await assert.rejects(ref.push(frame, ctx), denied);
		for (const invalid of [
			{ ...frame, seq: 2 },
			{ ...frame, pcm: new Uint8Array(3) },
		]) {
			assert.equal(await ref.start({ id }, ctx), "ready");
			await assert.rejects(ref.push(invalid, ctx), denied);
		}
		assert.equal(await ref.start({ id }, ctx), "ready");
		await ref.cancel({ id }, ctx);
		await assert.rejects(ref.finish({ id, seq: 0 }, ctx), denied);
		await unlink(binary);
		assert.equal(await ref.start({ id }, ctx), "setup");
	}, context);
	assert.deepEqual(server.errors, []);
});
