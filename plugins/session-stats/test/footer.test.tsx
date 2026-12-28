import assert from "node:assert/strict";
import { it } from "node:test";
import { defineFacet, sessionOf } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { componentOf } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { composerPart, SessionComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { QuotaLabel } from "../../codex-quota/web.tsx";
import { RateLabel } from "../web.tsx";

it("shows the sample size on hover and keeps the phone footer compact", async () => {
	const page = await componentPage();
	page.render(<RateLabel last={42} average={42} count={1} />);
	const first = await page.screen.findByText("42 tok/s");
	assert.doesNotMatch(first.title, /average/);
	page.render(<RateLabel last={81.9} average={60.1} count={4} />);
	const label = await page.screen.findByText("82 tok/s");
	assert.equal(label.innerText, "82 tok/s · 60 avg");
	assert.match(label.title, /weighted average over 4 recent responses/);
	await page.setViewport({ width: 390, height: 844, phone: true });
	assert.equal(label.innerText, "82 tok/s");
});

it("groups the controls above the stats in the native session composer", async () => {
	const page = await componentPage({
		as: "owner",
		facets: [
			{
				name: "fixture",
				facet: defineFacet((_host, self) => {
					composerPart(self, {
						slot: "footer",
						part: "fixture.quota",
						component: () => (
							<QuotaLabel name="Sample" weekly={{ remaining: 82, resetAt: Date.now() + 5 * 86400000 }} />
						),
					});
					composerPart(self, {
						slot: "footer",
						part: "fixture.speed",
						component: () => <RateLabel last={32} average={45} count={2} />,
					});
				}),
			},
		],
		components: [
			componentOf(ModelPicker, () => <button type="button">Model (provider) · high</button>, { replaces: true }),
		],
	});
	const workspace = await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Demo",
		input: { model: null, location: null },
		by: { kind: "person", person: page.person },
	});
	page.render(
		<div data-frame="" style={{ width: 800 }}>
			<SessionComposer session={sessionOf(workspace)} conversation={ROOT_MAIN} />
		</div>,
	);
	await page.loaded();
	const model = await page.screen.findByText("Model (provider) · high");
	const footer = model.closest("[data-composer-footer]");
	assert.ok(footer);
	const frame = model.closest<HTMLElement>("[data-frame]")!;
	const quota = await page.screen.findByText("Codex 82%");
	const rate = await page.screen.findByText("32 tok/s");
	const location = footer.querySelector("[data-sessions-location]")!;
	const figures = footer.querySelector("[data-composer-figures]")!;
	for (const width of [800, 520, 320]) {
		frame.style.width = `${width}px`;
		const bounds = footer.getBoundingClientRect();
		const top = model.getBoundingClientRect();
		const right = location.getBoundingClientRect();
		const used = quota.getBoundingClientRect();
		const speed = rate.getBoundingClientRect();
		const stats = figures.getBoundingClientRect();
		assert.ok(top.top < right.bottom && top.bottom > right.top && top.right < right.left);
		assert.ok(Math.max(top.bottom, right.bottom) <= used.top);
		assert.ok(used.right < speed.left && speed.right < stats.left);
		assert.ok(Math.max(used.top, speed.top, stats.top) < Math.min(used.bottom, speed.bottom, stats.bottom));
		assert.ok(stats.right <= bounds.right + 1);
		assert.equal(quota.innerText.includes("resets"), width !== 320);
		assert.equal(rate.innerText.includes("avg"), width !== 320);
	}
});
