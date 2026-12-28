import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { QuotaLabel } from "../web.tsx";

it("shows remaining percentage with reset time, compact on phones and unavailable after reset", async () => {
	const page = await componentPage();
	page.render(<QuotaLabel weekly={{ remaining: 62, resetAt: Date.now() + 2 * 86400000 + 1800000 }} name="Demo" />);
	const label = await page.screen.findByText("Codex 62%");
	assert.equal(label.innerText, "Codex 62% · resets 2d 0h");
	assert.match(label.title, /Demo: weekly Codex quota remaining/);
	await page.setViewport({ width: 390, height: 844, phone: true });
	assert.equal(label.innerText, "Codex 62%");
	page.render(<QuotaLabel weekly={{ remaining: 0, resetAt: null }} name="Demo" />);
	await page.screen.findByText("Codex 0%");
	page.render(<QuotaLabel weekly={{ remaining: 0, resetAt: 1 }} name="Demo" />);
	await page.screen.findByText("Codex —");
});
