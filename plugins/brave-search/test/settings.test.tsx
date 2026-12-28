import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { ConnectionKind } from "../contract.ts";
import { Settings } from "../web.tsx";

function Panel({ workspace, thing }: { workspace: WorkspaceId; thing: IdOf<typeof ConnectionKind> }) {
	const hold = useThing(ConnectionKind, workspace, thing, ["configured"]);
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
it("only admins can enter a key; saved credentials never refill the password field", async () => {
	const page = await componentPage({ as: "admin" });
	const thing = await page.make(ConnectionKind);
	page.render(<Panel workspace={page.team} thing={thing} />);
	const input = await page.screen.findByLabelText<HTMLInputElement>("Brave API key");
	assert.equal(input.type, "password");
	await page.user.type(input, "synthetic-input");
	await page.user.click(await page.screen.findByRole("button", { name: "Save key" }));
	await page.screen.findByText("A Brave API key is saved.");
	assert.equal(input.value, "");
	await page.user.click(await page.screen.findByRole("button", { name: "Remove key" }));
	await page.screen.findByText("No Brave API key saved.");
	await page.setRole("participant");
	await waitFor(() => assert.ok(!page.screen.queryByLabelText("Brave API key")));
});
