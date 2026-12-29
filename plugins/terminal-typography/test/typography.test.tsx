import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { RowList, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PreferenceViews } from "@earendil-works/pi-roam/v1/web/preferences";
import { waitFor } from "@testing-library/dom";

function Panel() {
	const text = useMessageText();
	const views = useRegistry(PreferenceViews);
	return (
		<>
			<RowList>
				{views
					?.filter((view) => view.group && text(view.group) === "Terminal typography")
					.map(({ component: Row, preference, title, description }) => (
						<Row key={preference.name} label={text(title)} description={description && text(description)} />
					))}
			</RowList>
			<div data-terminal="1" style={{ color: "rgb(15, 25, 35)", fontSize: "12px", width: 400 }}>
				<div data-terminal-screen="">operator =&gt; icon</div>
				<div>Footer</div>
			</div>
		</>
	);
}

it("applies all three preferences to current and future terminal screens without styling the footer or colors", async () => {
	const page = await componentPage();
	page.render(<Panel />);
	await page.loaded();
	const screen = page.screen.getByText("operator => icon");
	const style = getComputedStyle(screen);
	const sheets = document.adoptedStyleSheets.length;
	assert.match(style.fontFamily, /^"Roam Box Lines", "FiraCode Nerd Font Mono",/);
	assert.equal(style.fontSize, "16px");
	assert.equal(style.lineHeight, "20px");
	assert.match(style.fontVariantLigatures, /contextual/);
	assert.equal(style.color, "rgb(15, 25, 35)");
	assert.equal(getComputedStyle(page.screen.getByText("Footer")).fontSize, "12px");

	const input = page.screen.getByRole<HTMLInputElement>("textbox", { name: /Font family/ });
	input.select();
	await page.user.type(input, "Test Mono");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await waitFor(() => assert.match(style.fontFamily, /Test Mono/));
	assert.doesNotMatch(style.fontFamily, /Roam Box Lines/);
	// With the selected family unavailable, both Nerd Font prompt arrows should render, not two missing-glyph boxes.
	const arrows = "\u{F0055}\uE285";
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d")!;
	for (const weight of [400, 700]) {
		const font = `${weight} 24px ${style.fontFamily}`;
		const faces = await document.fonts.load(font, arrows);
		assert.equal(faces.length, 1);
		ctx.font = font;
		const glyphs = new Set<string>();
		for (const arrow of arrows) {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.fillText(arrow, 0, 30);
			glyphs.add(canvas.toDataURL());
			assert.equal(ctx.measureText(arrow).width, ctx.measureText("W").width);
		}
		assert.equal(glyphs.size, 2);
	}
	await page.user.click(page.screen.getByText("Programming ligatures"));
	await waitFor(() => assert.equal(style.fontVariantLigatures, "none"));

	// Like the terminal, observe the content box of a fixed-width screen, not a text node.
	const widths = new Set<number>();
	const observer = new ResizeObserver(([entry]) => widths.add(entry!.contentRect.width));
	observer.observe(screen);
	try {
		await waitFor(() => assert.equal(widths.size, 1));
		await page.user.click(page.screen.getByText("16px"));
		await page.user.click(await page.screen.findByText("18px"));
		await waitFor(() => assert.equal(style.fontSize, "18px"));
		await waitFor(() => assert.ok(widths.size > 1));
	} finally {
		observer.disconnect();
	}
	page.render(<Panel key="new" />);
	await page.loaded();
	const updated = getComputedStyle(page.screen.getByText("operator => icon"));
	assert.equal(updated.fontSize, "18px");
	assert.match(updated.fontFamily, /Test Mono/);
	assert.equal(updated.fontVariantLigatures, "none");
	assert.equal(document.adoptedStyleSheets.length, sheets);
});

it("renders thin box strokes in one cell and narrows only a focused bar cursor", async () => {
	const page = await componentPage();
	page.render(
		<div data-terminal="1">
			<div data-terminal-screen="">
				<b>┏━┗</b>
				<span data-style="bar">cursor</span>
			</div>
			<textarea aria-label="Terminal input" />
		</div>,
	);
	await page.loaded();
	const family = getComputedStyle(page.screen.getByText("┏━┗")).fontFamily;
	const font = `bold 16px ${family}`;
	await document.fonts.load(font, "┏━┗W");
	const ctx = document.createElement("canvas").getContext("2d")!;
	ctx.font = font;
	for (const c of "┏━┗") assert.equal(ctx.measureText(c).width, ctx.measureText("W").width);
	const line = ctx.measureText("━");
	const height = line.actualBoundingBoxAscent + line.actualBoundingBoxDescent;
	assert.ok(height > 0 && height <= 2, `heavy line was ${height}px at 16px`);

	const cursor = page.screen.getByText("cursor");
	const style = getComputedStyle(cursor);
	const initial = style.inlineSize;
	page.screen.getByRole("textbox").focus();
	assert.equal(style.inlineSize, "1px");
	cursor.dataset.style = "block";
	assert.equal(style.inlineSize, initial);
});
