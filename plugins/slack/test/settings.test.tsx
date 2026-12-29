import assert from "node:assert/strict";
import { it } from "node:test";
import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { Connection } from "../contract.ts";
import { Settings } from "../web.tsx";

function Panel({ workspace, thing }: { workspace: WorkspaceId; thing: IdOf<typeof Connection> }) {
	const hold = useThing(Connection, workspace, thing, ["team"]);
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
it("only admins can start Slack sign-in and the form asks for a client ID, not a token", async () => {
	const page = await componentPage({ as: "admin" });
	const thing = await page.make(Connection);
	page.render(<Panel workspace={page.team} thing={thing} />);
	await page.screen.findByText(/Already have a Slack app from Pi CLI/);
	await page.screen.findByText(/private channels, DMs and files/);
	const create = await page.screen.findByRole("link", { name: "Create a read-only Slack app" });
	assert.ok(create.getAttribute("href")?.startsWith("https://api.slack.com/apps?"));
	await page.user.click(await page.screen.findByRole("button", { name: "Sign in to Slack" }));
	await page.screen.findByPlaceholderText("123456.789012");
	await page.setRole("participant");
	await waitFor(() => assert.ok(!page.screen.queryByRole("link", { name: "Create a read-only Slack app" })));
	assert.equal(page.screen.queryByPlaceholderText("123456.789012"), null);
});
