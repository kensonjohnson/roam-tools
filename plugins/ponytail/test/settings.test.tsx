import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { Ponytail } from "../contract.ts";
import { Settings } from "../web.tsx";

function Panel({ workspace, thing }: { workspace: WorkspaceId; thing: IdOf<typeof Ponytail> }) {
	const hold = useThing(Ponytail, workspace, thing, ["mode"]);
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
it("lets admins choose a level and shows participants the current level", async () => {
	const page = await componentPage({ as: "admin" });
	const thing = await page.make(Ponytail);
	page.render(<Panel workspace={page.team} thing={thing} />);
	const mode = await page.screen.findByLabelText<HTMLSelectElement>("Coding guidance");
	assert.equal(mode.value, "full");
	mode.focus();
	await page.user.keyboard("u");
	await page.screen.findByText(/question unnecessary scope/);
	assert.equal(mode.value, "ultra");
	await page.setRole("participant");
	await waitFor(() => assert.ok(page.screen.getByLabelText<HTMLSelectElement>("Coding guidance").disabled));
});
