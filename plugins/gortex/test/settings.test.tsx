import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { Guidance } from "../contract.ts";
import { Settings } from "../web.tsx";

function Panel({ workspace, thing }: { workspace: WorkspaceId; thing: IdOf<typeof Guidance> }) {
	const hold = useThing(Guidance, workspace, thing, ["mode"]);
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
it("defaults to deny and lets only human admins change guidance", async () => {
	const page = await componentPage({ as: "admin" });
	const thing = await page.make(Guidance);
	page.render(<Panel workspace={page.team} thing={thing} />);
	const mode = await page.screen.findByLabelText<HTMLSelectElement>("Read guidance");
	assert.equal(mode.value, "deny");
	assert.equal(mode.selectedOptions[0]?.text, "Enforce Gortex");
	await page.screen.findByText(/block direct file reads/);
	mode.focus();
	await page.user.keyboard("s");
	await waitFor(() => assert.equal(mode.value, "nudge"));
	assert.equal(mode.selectedOptions[0]?.text, "Suggest Gortex");
	await page.screen.findByText(/without blocking direct file reads/);
	await page.setRole("participant");
	await waitFor(() => assert.ok(page.screen.getByLabelText<HTMLSelectElement>("Read guidance").disabled));
	assert.equal(page.screen.getByLabelText<HTMLSelectElement>("Read guidance").value, "nudge");
});
