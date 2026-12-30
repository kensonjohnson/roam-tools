import assert from "node:assert/strict";
import { unlink, writeFile } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { chromium } from "playwright";
import { fixture } from "./fixture.ts";

// Exercise Roam's actual CSP, worklet, owner RPC, phone layout and caret handling together.
it(
	"keeps partial words out of the draft and stops capture on cancel, Stop, pagehide and revocation",
	{ skip: process.env.BROWSER_TEST !== "1" },
	async (t) => {
		const { server, binary } = await fixture(t);
		const harness = await testHarness(server, { plugins: [] }, context);
		t.after(() => harness.close(context));
		const { person, name } = await owner(server, context);
		const issued = await server.host.root(
			async (ctx) =>
				(await ctx.get(SignIns, {})).issue(
					{ person, name, subject: person, provider: "test", label: "dictation test", kind: "browser" },
					ctx,
				),
			context,
		);
		const browser = await chromium.launch({
			headless: true,
			args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
		});
		t.after(() => browser.close());
		const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const origin = `http://127.0.0.1:${server.port}`;
		await page.goto(`${origin}/_pi-roam/signed-in`);
		await page.evaluate(([key, token]) => localStorage.setItem(key, token), [SIGN_IN_STORAGE, issued.token] as const);
		await page.goto(`${origin}/at/w/${harness.workspace}`);
		const mic = page.getByRole("button", { name: "Dictate in English" });
		await mic.waitFor();
		// Generate a MediaStream locally. Chromium is also restricted to fake devices.
		await page.evaluate(() => {
			const tracks: MediaStreamTrack[] = [];
			Object.assign(window, { tracks });
			navigator.mediaDevices.getUserMedia = async () => {
				const context = new AudioContext();
				const stream = context.createMediaStreamDestination();
				const tone = context.createOscillator();
				tone.connect(stream);
				tone.start();
				tracks.push(...stream.stream.getTracks());
				return stream.stream;
			};
		});
		const states = () =>
			page.evaluate(() =>
				(window as unknown as Window & { tracks: MediaStreamTrack[] }).tracks.map((track) => track.readyState),
			);
		const field = page.locator('[contenteditable="true"]').first();
		await field.fill("before after");
		await field.press("End");
		for (let i = 0; i < 5; i++) await field.press("ArrowLeft");
		assert.deepEqual(await states(), []);
		const preview = page.locator("[data-composer-field] [data-dictation-preview]");
		const partial = preview.getByText("Partial words", { exact: true });
		const send = page.locator("[data-composer-send]");
		const attach = page.locator("[data-composer-attach]");
		await mic.click();
		await partial.waitFor();
		assert.equal(await preview.innerText(), "before Partial words after");
		assert.equal(await page.locator("[data-composer-below]").getByText("Partial words").count(), 0);
		assert.equal(await field.isVisible(), false);
		for (const button of [send, attach])
			assert.equal(await button.evaluate((node) => node.hasAttribute("inert")), true);
		await page.keyboard.type("not part of the message");
		await page.keyboard.press("Enter");
		assert.equal(await field.textContent(), "before after");
		assert.deepEqual(await states(), ["live"]);
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(await states(), ["ended"]);
		assert.equal(await field.isVisible(), true);
		for (const button of [send, attach])
			assert.equal(await button.evaluate((node) => node.hasAttribute("inert")), false);
		assert.equal(await field.innerText(), "before after");
		await mic.click();
		await partial.waitFor();
		await page.getByRole("button", { name: "Stop dictation" }).first().click();
		await partial.waitFor({ state: "hidden" });
		assert.equal(await field.innerText(), "before Final words after");
		assert.deepEqual(await states(), ["ended", "ended"]);
		await field.press("ControlOrMeta+z");
		assert.equal(await field.innerText(), "before after");
		await field.press("End");
		for (let i = 0; i < 5; i++) await field.press("Shift+ArrowLeft");
		await mic.click();
		await partial.waitFor();
		assert.equal(await preview.innerText(), "before Partial words");
		await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(await states(), ["ended", "ended", "ended"]);
		assert.equal(await field.innerText(), "before after");
		await field.fill("");
		await mic.click();
		await partial.waitFor();
		await writeFile(`${binary}.end`, "");
		await partial.waitFor({ state: "hidden" });
		assert.equal(await field.innerText(), "Final words");
		assert.deepEqual(await states(), ["ended", "ended", "ended", "ended"]);
		await unlink(`${binary}.end`);
		await field.fill("");
		await mic.click();
		await partial.waitFor();
		assert.equal(await preview.innerText(), "Partial words");
		await server.host.root(
			async (ctx) => (await ctx.get(SignIns, {})).revoke({ person, signIn: issued.signIn }, ctx),
			context,
		);
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(server.errors, []);
	},
);
