import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Decision } from "../contract.ts";
import { Controls } from "../web.tsx";

it("requires a human click bound to the displayed request and warns about restarting", async () => {
	const page = await componentPage();
	const calls: Decision[] = [];
	const status = { phase: "pending", id: "request" } as const;
	page.render(<Controls status={status} pending={false} decide={undefined} />);
	await page.screen.findByText(/Unsaved state will be lost/);
	assert.equal(page.screen.queryByRole("button"), null);
	const decide = (d: Decision) => {
		calls.push(d);
	};
	page.render(<Controls status={status} pending={false} decide={decide} />);
	const button = await page.screen.findByRole("button", { name: "Approve and open window" });
	assert.deepEqual(calls, []);
	await page.user.click(button);
	page.render(<Controls status={{ phase: "manual", id: "manual" }} pending={false} decide={decide} />);
	await page.user.click(await page.screen.findByRole("button", { name: "Close window and return control" }));
	assert.deepEqual(calls, [
		{ action: "open", id: "request" },
		{ action: "resume", id: "manual" },
	]);
});
