import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { RowList, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PreferenceViews, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { waitFor } from "@testing-library/dom";

import { AutoStop } from "../plugin.ts";

function Panel() {
	const text = useMessageText();
	const view = useRegistry(PreferenceViews)?.find((view) => view.preference.name === AutoStop.name);
	const [autoStop] = usePreference(AutoStop);
	if (!view) return null;
	const Row = view.component;
	return (
		<>
			<RowList>
				<Row label={text(view.title)} description={view.description && text(view.description)} />
			</RowList>
			<output>{autoStop ? "auto" : "manual"}</output>
		</>
	);
}

it("defaults to auto-stop and allows manual-only dictation in personal preferences", async () => {
	const page = await componentPage();
	page.render(<Panel />);
	await page.loaded();
	assert.ok(page.screen.getByText("auto"));
	const control = page.screen.getByRole("switch", { name: /Stop after a pause/ });
	await page.user.click(control);
	await waitFor(() => assert.ok(page.screen.getByText("manual")));
});
