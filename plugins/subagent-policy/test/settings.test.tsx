// roam-test: server plugins/subagent-policy/test/fixture.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, PluginName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { Policy } from "../contract.ts";
import { Settings } from "../web.tsx";

function Panel({ workspace, thing }: { workspace: WorkspaceId; thing: IdOf<typeof Policy> }) {
	const hold = useThing(Policy, workspace, thing, ["overrides"]);
	return hold.kind === "ready" ? (
		<Settings
			held={hold.held}
			workspace={workspace}
			thing={thing}
			readOnly={false}
			kept={null}
			route={{ value: undefined, inner: [], go: () => {}, replace: () => {} }}
		/>
	) : null;
}

it("previews Codex choices, resets one field to inherited and enforces read-only settings", async () => {
	const page = await componentPage({ as: "admin", viewport: { width: 320, height: 720, phone: false } });
	await page.things.make({
		kind: Policy.name,
		workspace: page.pi,
		by: { kind: "plugin", plugin: "pi.testing" as PluginName },
		input: {},
		name: "Global policy",
	});
	const thing = await page.make(Policy);
	page.render(<Panel workspace={page.team} thing={thing} />);
	const thinking = await page.screen.findByLabelText<HTMLSelectElement>("Code review: Thinking");
	assert.equal(page.screen.getAllByRole("combobox").length, 10);
	assert.equal(thinking.selectedOptions[0]?.textContent, "Inherit (High)");
	await page.loaded();
	const family = page.screen.getByLabelText<HTMLSelectElement>("Code review: Model family");
	assert.equal(family.selectedOptions[0]?.textContent, "Inherit (Sol)");
	await waitFor(
		() =>
			assert.ok(
				[...family.options].some((o) => o.value === "terra"),
				family.outerHTML,
			),
		{ timeout: 5000 },
	);
	fireEvent.change(family, { target: { value: "terra" } });
	await page.loaded();
	assert.equal(family.value, "terra");
	await page.screen.findByText("gpt-77-terra");
	thinking.focus();
	await page.user.keyboard("l");
	await waitFor(() => assert.equal(thinking.value, "low"));
	await page.loaded();
	assert.equal(page.screen.getByLabelText<HTMLSelectElement>("Architecture & design: Thinking").value, "");
	fireEvent.change(thinking, { target: { value: "" } });
	await waitFor(() => assert.equal(thinking.value, ""));
	await page.loaded();
	assert.equal(family.value, "terra");
	await page.setRole("participant");
	await waitFor(() => assert.ok(page.screen.getByLabelText<HTMLSelectElement>("Code review: Thinking").disabled));
});

it("aligns desktop columns and keeps the full set of choices inside narrow panes", async () => {
	const page = await componentPage({
		as: "admin",
		viewport: { width: 640, height: 720, phone: false },
		colorScheme: "dark",
	});
	const thing = await page.make(Policy);
	page.render(<Panel workspace={page.team} thing={thing} />);
	await page.screen.findByText("gpt-77-luna");
	const family = page.screen.getByLabelText("Research & exploration: Model family");
	const thinking = page.screen.getByLabelText("Research & exploration: Thinking");
	const task = page.screen.getByText("Research & exploration");
	const last = page.screen.getByLabelText("Complex debugging: Model family");
	assert.equal(family.getBoundingClientRect().left, last.getBoundingClientRect().left);
	assert.equal(family.getBoundingClientRect().top, thinking.getBoundingClientRect().top);
	assert.ok(family.getBoundingClientRect().left >= task.getBoundingClientRect().right);
	assert.ok(last.getBoundingClientRect().bottom < window.innerHeight);
	for (const width of [420, 320]) {
		await page.setViewport({ width, height: 720, phone: false });
		assert.ok(task.getBoundingClientRect().bottom <= family.getBoundingClientRect().top);
		for (const field of page.screen.getAllByRole("combobox")) {
			const box = field.getBoundingClientRect();
			assert.ok(box.left >= 0 && box.right <= width && box.width > 0);
		}
	}
});
