import assert from "node:assert/strict";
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
		const { server } = await fixture(t);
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
		const partial = page.getByText("Partial words", { exact: true });
		await mic.click();
		await partial.waitFor();
		assert.equal(await field.innerText(), "before after");
		assert.deepEqual(await states(), ["live"]);
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(await states(), ["ended"]);
		assert.equal(await field.innerText(), "before after");
		await mic.click();
		await partial.waitFor();
		await page.getByRole("button", { name: "Stop dictation" }).first().click();
		await partial.waitFor({ state: "hidden" });
		assert.equal(await field.innerText(), "before Final words after");
		assert.deepEqual(await states(), ["ended", "ended"]);
		await mic.click();
		await partial.waitFor();
		await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(await states(), ["ended", "ended", "ended"]);
		assert.equal(await field.innerText(), "before Final words after");
		await mic.click();
		await partial.waitFor();
		await server.host.root(
			async (ctx) => (await ctx.get(SignIns, {})).revoke({ person, signIn: issued.signIn }, ctx),
			context,
		);
		await partial.waitFor({ state: "hidden" });
		assert.deepEqual(server.errors, []);
	},
);
