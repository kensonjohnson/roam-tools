import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Change, Report } from "../contract.ts";
import styles from "../pane.module.css";
import { View } from "../pane.tsx";

it("keeps repository writes behind path-specific confirmation and separates usage periods", async () => {
	const page = await componentPage();
	const report: Report = {
		installed: "v1",
		daemon: null,
		current: null,
		trackable: true,
		repos: [{ path: "/test/demo", name: "demo", indexed: true, stale: true, graph: null, saved: 6000, last: null }],
		periods: [
			{ label: "Today", tokens_saved: 0, tokens_returned: 0, calls_counted: 0, per_tool: [] },
			{
				label: "Last 7 days",
				tokens_saved: 150,
				tokens_returned: 50,
				calls_counted: 4,
				per_tool: [{ tool: "search_text", calls_counted: 4, tokens_saved: 150, tokens_returned: 50 }],
			},
		],
	};
	const changes: Change[] = [];
	page.render(
		<div className={styles.pane} style={{ width: 320 }}>
			<View folder="/test/new" pending={false} report={report} change={(c) => changes.push(c)} />
		</div>,
	);
	const click = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
	const frame = (await page.screen.findByText("75.0%")).closest("section")!.parentElement!;
	assert.ok(frame.scrollWidth <= frame.clientWidth);
	await click("Track");
	await click("Cancel");
	await click("Repositories");
	await page.user.click(await page.screen.findByText("demo"));
	await click("Untrack");
	await page.screen.findByText(/dependent views/);
	assert.deepEqual(changes, []);
	await click("Confirm Untrack");
	assert.deepEqual(changes, [{ action: "untrack", path: "/test/demo" }]);
	await click("Usage");
	await page.screen.findByText("search_text");
	const period = await page.screen.findByLabelText("Period");
	period.focus();
	await page.user.keyboard("t");
	await page.screen.findByText("No calls counted in this period.");
	assert.ok(frame.scrollWidth <= frame.clientWidth);
});
