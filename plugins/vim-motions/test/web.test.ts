import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { chromium } from "playwright";

it(
	"uses the real composer for modal edits, Insert escapes and send shortcuts in both modes",
	{ skip: process.env.BROWSER_TEST !== "1" },
	async (t) => {
		const server = await testServer(
			{ plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER] },
			context,
		);
		t.after(() => server.close(context));
		const harness = await testHarness(server, { plugins: [] }, context);
		t.after(() => harness.close(context));
		const { person, name } = await owner(server, context);
		const issued = await server.host.root(
			async (ctx) =>
				(await ctx.get(SignIns, {})).issue(
					{ person, name, subject: person, provider: "test", label: "vim test", kind: "browser" },
					ctx,
				),
			context,
		);
		const browser = await chromium.launch({
			headless: true,
		});
		t.after(() => browser.close());
		const page = await browser.newPage();
		const origin = `http://127.0.0.1:${server.port}`;
		await page.goto(`${origin}/_pi-roam/signed-in`);
		await page.evaluate(([key, token]) => localStorage.setItem(key, token), [SIGN_IN_STORAGE, issued.token] as const);
		await page.goto(`${origin}/at/w/${harness.workspace}`);
		page.setDefaultTimeout(12000);
		const field = page.locator('[data-message][contenteditable="true"]').first();
		await field.waitFor();
		const mode = page.locator("[data-vim-mode]").first();
		assert.equal(await mode.count(), 0);
		async function toggle() {
			await page.keyboard.press("ControlOrMeta+k");
			await page.keyboard.type("Open your settings");
			await page.getByText("Open your settings", { exact: true }).first().click();
			await page.getByText("Preferences", { exact: true }).first().click();
			await page.getByRole("switch", { name: /Vim motions/ }).click();
			await page.keyboard.press("Escape");
		}
		await toggle();
		await mode.waitFor();
		await field.click();
		assert.equal(await mode.textContent(), "INSERT");
		const position = page.locator("[data-vim-position]").first();
		const at = async (value: string) =>
			page.waitForFunction(
				(expected) => document.querySelector("[data-vim-position]")?.textContent === expected,
				value,
			);
		const group = page.locator("[data-composer-field]").first();
		const plus = await group.locator("[data-composer-attach]").boundingBox();
		const badge = await group.locator("[data-vim-mode]").boundingBox();
		const counter = await group.locator("[data-vim-position]").boundingBox();
		const send = await group.locator("[data-composer-send]").boundingBox();
		assert.ok(plus && badge && counter && send);
		assert.ok(plus.x + plus.width <= badge.x && badge.x - plus.x - plus.width < 16);
		assert.ok(counter.x > badge.x + badge.width && counter.x + counter.width <= send.x);
		assert.equal(Math.round(badge.y), Math.round(counter.y));
		await at("1:1");
		await page.keyboard.type("just a job");
		assert.equal(await field.textContent(), "just a job");
		await page.keyboard.type("jj");
		assert.equal(await mode.textContent(), "NORMAL");
		assert.equal(await field.textContent(), "just a job");
		await page.keyboard.type("0wD");
		assert.equal(await field.textContent(), "just ");
		await page.keyboard.type("u");
		assert.equal(await field.textContent(), "just a job");
		await page.keyboard.type("Ajk");
		assert.equal(await mode.textContent(), "NORMAL");
		assert.equal(await field.textContent(), "just a job");
		await page.keyboard.press("Space");
		assert.equal(await mode.textContent(), "NORMAL · Space");
		await page.waitForFunction(() => document.querySelector("[data-vim-mode]")?.textContent === "NORMAL");
		await page.keyboard.type("w");
		assert.equal(await field.textContent(), "just a job");
		await page.keyboard.type("Aj");
		await page.waitForFunction(
			() => document.querySelector("[data-message][contenteditable=true]")?.textContent === "just a jobj",
		);
		await page.keyboard.type("k");
		assert.equal(await field.textContent(), "just a jobjk");
		await field.press("ControlOrMeta+a");
		await field.press("Backspace");
		// Let Roam finish replacing the temporary upload with a real file chip
		// before typing. Neither the clipboard nor a live sign-in is involved.
		await page.keyboard.insertText("before after\nnext line\nend");
		await field.evaluate((f) => getSelection()?.collapse(f.firstChild, 7));
		await at("1:8");
		await field.evaluate(async (f) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 4;
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
			if (!blob) throw new Error("PNG unavailable");
			const dt = new DataTransfer();
			dt.items.add(new File([blob], "image.png", { type: "image/png" }));
			f.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
		});
		await field.locator("[data-mention-type='pi.files.file']").first().waitFor();
		await at("1:10");
		await page.keyboard.type("X");
		assert.equal(
			await field.evaluate((f) => f.lastChild?.textContent?.replaceAll("\u200b", "")),
			" Xafter\nnext line\nend",
		);
		await field.press("ControlOrMeta+a");
		await field.press("Backspace");
		// The suggestion list must receive Enter, even with Vim enabled.
		await page.keyboard.type("@");
		await page.locator("[data-message][data-popup-open]").waitFor();
		await field.press("Enter");
		await field.locator("[data-chip-id]").first().waitFor();
		await page.keyboard.type("hello");
		await field.press("Escape");
		await page.keyboard.type("0d$");
		assert.equal(await field.locator("[data-chip-id]").count(), 1);
		assert.match((await field.textContent()) ?? "", /hello/);
		await page.keyboard.type("A");
		await field.press("ControlOrMeta+a");
		await field.press("Backspace");
		await page.keyboard.insertText("a\u{1f469}\u{1f3fd}\u200d\u{1f4bb}b");
		await field.press("Escape");
		await at("1:3");
		const shape = () => field.evaluate((f) => getComputedStyle(f).getPropertyValue("caret-shape"));
		const animation = () => field.evaluate((f) => getComputedStyle(f).getPropertyValue("caret-animation"));
		assert.equal(await shape(), "block");
		assert.equal(await animation(), "manual");
		await page.keyboard.type("hx");
		assert.equal(await field.textContent(), "ab");
		await page.keyboard.type("cc");
		await page.keyboard.insertText(`${"row\n".repeat(80)}last`);
		await field.press("Escape");
		await page.keyboard.type("gg");
		assert.ok(
			await field.evaluate((el) => {
				const rect = getSelection()?.getRangeAt(0).getBoundingClientRect();
				return (
					!!rect &&
					rect.top >= 0 &&
					rect.bottom <= innerHeight &&
					rect.top >= (el.closest("[data-composer]")?.getBoundingClientRect().top ?? 0)
				);
			}),
		);
		await page.keyboard.type("cG");
		await page.keyboard.type("one two");
		await field.press("Enter");
		await page.keyboard.type("three");
		assert.equal(await field.textContent(), "one two\nthree");
		await at("2:6");
		assert.notEqual(await shape(), "block");
		assert.equal(await animation(), "auto");
		await field.press("Escape");
		assert.equal(await mode.textContent(), "NORMAL");
		await at("2:5");
		const color = () => mode.evaluate((el) => getComputedStyle(el).backgroundColor);
		const normal = await color();
		assert.equal(normal, await position.evaluate((el) => getComputedStyle(el).backgroundColor));
		await page.keyboard.type("ggwciw");
		await page.keyboard.type("new");
		assert.equal(await field.textContent(), "one new\nthree");
		await field.press("Escape");
		await page.keyboard.type("Gdd");
		assert.equal(await field.textContent(), "one new");
		await page.keyboard.type("u");
		assert.equal(await field.textContent(), "one new\nthree");
		await field.press("Control+r");
		assert.equal(await field.textContent(), "one new");
		await page.keyboard.type("0ve");
		assert.equal(await page.evaluate(() => getSelection()?.toString()), "one");
		await at("1:3");
		assert.notEqual(await color(), normal);
		await page.keyboard.type("V");
		await at("1:3");
		await field.press("Enter");
		assert.equal(await field.textContent(), "one new");
		await field.press("Escape");
		await field.press("Enter");
		await page.getByText("one new", { exact: true }).filter({ visible: true }).first().waitFor();
		await page.waitForFunction(
			() => document.querySelector("[data-message][contenteditable=true]")?.textContent === "",
		);
		await mode.waitFor();
		assert.equal(await mode.textContent(), "INSERT");
		await toggle();
		await mode.waitFor({ state: "detached" });
		// Exercise the overlay used by engines without a steady native block.
		await page.evaluate(() => {
			const supports = CSS.supports.bind(CSS);
			CSS.supports = (condition: string, value?: string) =>
				condition.includes("caret-shape")
					? false
					: value === undefined
						? supports(condition)
						: supports(condition, value);
		});
		await toggle();
		await mode.waitFor();
		await field.click();
		await page.keyboard.type("test");
		await field.press("Escape");
		await at("1:4");
		const caret = () => field.evaluate((f) => getComputedStyle(f).caretColor);
		assert.equal(await caret(), "rgba(0, 0, 0, 0)");
		assert.notEqual(await field.evaluate((f) => getComputedStyle(f, "::after").transform), "none");
		await field.press("i");
		assert.notEqual(await caret(), "rgba(0, 0, 0, 0)");
		assert.equal(await field.getAttribute("data-vim-block"), null);
		assert.equal(await animation(), "auto");
		await page.keyboard.type("jk");
		await page.keyboard.press("Space");
		await page.keyboard.press("w");
		await page.getByText("test", { exact: true }).filter({ visible: true }).first().waitFor();
		await page.waitForFunction(
			() => document.querySelector("[data-message][contenteditable=true]")?.textContent === "",
		);
		assert.equal(await mode.textContent(), "INSERT");
		// Send from Insert, including the last j even if the escape timer hasn't expired.
		await field.click();
		await page.keyboard.type("send project j");
		await field.press("Control+Enter");
		await page.waitForFunction(
			() => document.querySelector("[data-message][contenteditable=true]")?.textContent === "",
		);
		await page.getByText("send project j", { exact: true }).first().waitFor();
		assert.equal(await mode.textContent(), "INSERT");
		assert.deepEqual(server.errors, []);
	},
);
