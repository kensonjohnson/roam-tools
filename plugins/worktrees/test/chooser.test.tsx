import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { Creation, Listing, Review } from "../contract.ts";
import { Chooser } from "../web.tsx";

const base = {
	folder: "/src/project",
	branch: "main",
	head: "a".repeat(40),
	main: true,
	locked: false,
	status: "clean",
} as const;
const topic = {
	...base,
	folder: "/other/topic checkout",
	branch: "feature/topic",
	main: false,
	status: "dirty",
} as const;
const data: Listing = {
	sessions: [],
	sessionsUnavailable: false,
	folder: base.folder,
	machine: "test" as MachineId,
	checkouts: [base, topic, { ...topic, branch: "", folder: "/missing", status: "unavailable", locked: true }],
};

const options = async () => ({
	repository: base.folder,
	home: "/home/test",
	bases: [
		{ ref: "refs/heads/main", head: base.head },
		{ ref: "refs/remotes/origin/review", head: "b".repeat(40) },
	],
});
const creation = { options, create: async () => topic };
const unexpectedRemove = async () => assert.fail("unexpected removal");
it("names a session in a chosen checkout, rejects unavailable rows and prevents repeat submissions", async () => {
	const page = await componentPage();
	const starts: unknown[] = [];
	const pending = Promise.withResolvers<void>();
	page.render(
		<Chooser
			remove={unexpectedRemove}
			review={async () => assert.fail("unexpected review")}
			openSession={() => assert.fail("unexpected session open")}
			creation={creation}
			load={async () => data}
			start={async (list, checkout, name) => {
				starts.push({ list, checkout, name });
				await pending.promise;
			}}
		/>,
	);
	const select = await page.screen.findByRole("radio", { name: /feature\/topic/ });
	const missing = page.screen.getByRole<HTMLInputElement>("radio", { name: /Detached HEAD aaaaaaaa/ });
	assert.ok(missing.disabled);
	assert.match(missing.labels![0]!.textContent, /Locked.*Unavailable/);
	const submit = page.screen.getByRole<HTMLButtonElement>("button", { name: "Create session" });
	assert.ok(submit.disabled);
	await page.user.click(select);
	const name = await page.screen.findByRole<HTMLInputElement>("textbox", { name: "Session name" });
	assert.equal(name.value, topic.branch);
	name.select();
	await page.user.keyboard("{Backspace}");
	assert.ok(submit.disabled);
	await page.user.type(name, "Feature test");
	await page.user.keyboard("{Enter}{Enter}");
	await waitFor(() => assert.equal(starts.length, 1));
	assert.ok(submit.disabled);
	assert.deepEqual(starts, [{ list: data, checkout: topic, name: "Feature test" }]);
	pending.resolve();
	await page.loaded();
});

it("refreshes the listing after a failed selection without retrying creation", async () => {
	const page = await componentPage();
	let loads = 0;
	let attempts = 0;
	page.render(
		<Chooser
			remove={unexpectedRemove}
			review={async () => assert.fail("unexpected review")}
			openSession={() => assert.fail("unexpected session open")}
			creation={creation}
			load={async () => (++loads === 1 ? data : { ...data, checkouts: [base] })}
			start={async () => {
				++attempts;
				throw new Error("Selection expired");
			}}
		/>,
	);
	await page.user.click(await page.screen.findByRole("radio", { name: /feature\/topic/ }));
	await page.user.click(page.screen.getByRole("button", { name: "Create session" }));
	await page.screen.findByText(/check the project for your session/);
	await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
	await waitFor(() => assert.equal(page.screen.getAllByRole("radio").length, 1));
	assert.equal(page.screen.queryByRole("textbox"), null);
	assert.equal(attempts, 1);
});

it("previews a new branch, preserves an edited name and retries only the session after Git succeeded", async () => {
	const page = await componentPage();
	const writes: Creation[] = [];
	const starts: unknown[] = [];
	const slow = Promise.withResolvers<void>();
	page.render(
		<Chooser
			remove={unexpectedRemove}
			review={async () => assert.fail("unexpected review")}
			openSession={() => assert.fail("unexpected session open")}
			load={async () => data}
			creation={{
				options,
				create: async (input) => {
					writes.push(input);
					await slow.promise;
					return { ...topic, folder: input.destination, branch: input.branch };
				},
			}}
			start={async (_, checkout, name) => {
				starts.push([checkout.folder, name]);
				if (starts.length === 1) throw new Error("Session refused");
			}}
		/>,
	);
	const button = (name: string) => page.screen.getByRole<HTMLButtonElement>("button", { name });
	await page.screen.findByText("main");
	await page.user.click(button("New worktree"));
	const branch = await page.screen.findByRole<HTMLInputElement>("textbox", { name: "New branch" });
	assert.equal(document.activeElement, branch);
	await page.user.type(branch, "feat");
	const name = page.screen.getByRole<HTMLInputElement>("textbox", { name: "Session name" });
	assert.equal(name.value, "feat");
	name.select();
	await page.user.keyboard("Review");
	await page.user.type(branch, "/topic");
	assert.equal(name.value, "Review");
	const source = page.screen.getByRole<HTMLSelectElement>("combobox", { name: "Based on" });
	source.focus();
	await page.user.keyboard("r");
	await waitFor(() => assert.equal(source.value, "refs/remotes/origin/review"));
	const root = page.screen.getByRole<HTMLInputElement>("textbox", { name: "Worktree root" });
	root.select();
	await page.user.keyboard("~/Other root");
	const target = "/home/test/Other root/project/feat-topic";
	await page.screen.findByText(target);
	await page.user.keyboard("{Enter}{Enter}");
	await waitFor(() => assert.equal(writes.length, 1));
	assert.ok(button("Create worktree and session").disabled);
	slow.resolve();
	await page.screen.findByText(/The worktree was created/);
	assert.deepEqual(writes, [
		{
			machine: data.machine,
			folder: data.folder,
			repository: base.folder,
			branch: "feat/topic",
			base: (await options()).bases[1],
			root: "~/Other root",
			destination: target,
		},
	]);
	assert.ok(branch.disabled);
	await page.user.click(button("Retry session only"));
	assert.deepEqual(starts, [
		[target, "Review"],
		[target, "Review"],
	]);
	assert.equal(writes.length, 1);
});

it("does not write on cancel and requires refresh after an unknown creation outcome", async () => {
	const page = await componentPage();
	let writes = 0,
		reads = 0;
	page.render(
		<Chooser
			remove={unexpectedRemove}
			review={async () => assert.fail("unexpected review")}
			openSession={() => assert.fail("unexpected session open")}
			load={async () => {
				reads++;
				return data;
			}}
			creation={{
				options,
				create: async () => {
					writes++;
					throw new Error("Disconnected");
				},
			}}
			start={async () => assert.fail("not created")}
		/>,
	);
	const click = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
	await page.screen.findByText("main");
	await click("New worktree");
	await click("Back to worktrees");
	assert.equal(writes, 0);
	await page.screen.findByText("main");
	await click("New worktree");
	await page.user.type(await page.screen.findByLabelText("New branch"), "test");
	await click("Create worktree and session");
	await page.screen.findByText(/Creation could not be confirmed/);
	assert.ok(page.screen.getByRole<HTMLButtonElement>("button", { name: "Create worktree and session" }).disabled);
	await click("Refresh worktrees");
	await page.screen.findByText("main");
	assert.equal(writes, 1);
	assert.equal(reads, 3);
});

it("opens only a still-matching session, labels subagent use and blocks missing locations", async () => {
	const page = await componentPage();
	const session = {
		workspace: "demo" as WorkspaceId,
		root: topic.folder,
		folder: topic.folder,
		name: "Review",
		main: false,
		activity: "busy" as const,
		issue: "none" as const,
	};
	const lost = {
		...session,
		main: true,
		workspace: "other" as WorkspaceId,
		root: "",
		name: "Missing",
		issue: "missing" as const,
	};
	const snapshot = { ...data, sessions: [session, lost] };
	let current = snapshot;
	const opened: WorkspaceId[] = [];
	page.render(
		<Chooser
			remove={unexpectedRemove}
			review={async () => assert.fail("unexpected review")}
			load={async () => current}
			creation={creation}
			openSession={(w) => opened.push(w)}
			start={async () => assert.fail("unexpected make")}
		/>,
	);
	const button = () => page.screen.findByRole("button", { name: "Open session: Review" });
	const open = await button();
	assert.ok(page.screen.getByText(/Subagent only.*Busy/));
	assert.equal(page.screen.queryByRole("button", { name: /Open session: Missing/ }), null);
	assert.ok(page.screen.getByText("Folder missing"));
	current = { ...snapshot, checkouts: [base, { ...topic, branch: "reused" }] };
	open.focus();
	await page.user.keyboard("{Enter}");
	await page.screen.findByText(/session or checkout changed/);
	assert.deepEqual(opened, []);
	current = snapshot;
	await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
	await page.user.click(await button());
	await waitFor(() => assert.deepEqual(opened, [session.workspace]));
});

it("shows removal blockers and skips the main checkout", async () => {
	const page = await componentPage();
	let reads = 0;
	page.render(
		<Chooser
			remove={unexpectedRemove}
			load={async () => ({ ...data, checkouts: data.checkouts.map((row) => (row === topic ? cleanTopic : row)) })}
			creation={creation}
			openSession={() => assert.fail("review opened a session")}
			start={async () => assert.fail("review created a session")}
			review={async () => {
				if (++reads === 3) throw new Error("Checkout changed");
				return {
					tracked: false,
					untracked: false,
					ignored: reads === 1,
					mainHead: base.head,
					integration: "not-contained",
					sessionsUnavailable: reads === 2,
					sessions:
						reads === 2
							? []
							: [
									{
										workspace: "test" as WorkspaceId,
										name: "Busy topic",
										folder: topic.folder,
										root: topic.folder,
										main: true,
										issue: "none",
										activity: "busy",
									},
								],
				};
			}}
		/>,
	);
	const button = (name: string) => page.screen.findByRole<HTMLButtonElement>("button", { name });
	assert.ok((await button("Remove: Detached HEAD aaaaaaaa")).disabled);
	assert.equal(page.screen.queryByRole("button", { name: "Remove: main" }), null);
	const review = await button("Remove: feature/topic");
	review.focus();
	await page.user.keyboard("{Enter}");
	const back = await button("Cancel");
	assert.equal(document.activeElement, back);
	assert.ok(page.screen.getByText(/Ignored files or folders/));
	assert.ok(page.screen.getByText(/Commit not in the main checkout/));
	assert.ok(page.screen.getByText("Busy topic"));
	assert.ok(page.screen.getByText(/Save or move your local changes/));
	assert.ok((await button("Remove worktree")).disabled);
	await page.user.click(back);
	await page.user.click(await button("Remove: feature/topic"));
	await page.screen.findByText("Remove worktree?");
	assert.ok(page.screen.getByText(/Session details are unavailable/));
	assert.equal(page.screen.queryByText("Busy topic"), null);
	await page.user.click(await button("Cancel"));
	await page.user.click(await button("Remove: feature/topic"));
	await page.screen.findByText(/Checkout changed/);
	assert.equal(page.screen.queryByText("Remove worktree?"), null);
	assert.equal(reads, 3);
});

const cleanTopic = { ...topic, status: "clean" } as const;
const related = {
	workspace: "demo" as WorkspaceId,
	root: topic.folder,
	folder: topic.folder,
	name: "Topic session",
	main: false,
	activity: "unknown",
	issue: "none",
} as const;
const cleanReview: Review = {
	tracked: false,
	untracked: false,
	ignored: false,
	integration: "not-contained",
	mainHead: base.head,
	sessionsUnavailable: false,
	sessions: [related],
};

it("checks for pending work only on confirmation and refreshes after removal with an archive failure", async () => {
	const page = await componentPage();
	const requests: unknown[] = [];
	const pending = Promise.withResolvers<{ notArchived: number }>();
	let loads = 0;
	page.render(
		<Chooser
			load={async () => ({ ...data, checkouts: ++loads <= 2 ? [base, cleanTopic] : [base] })}
			creation={creation}
			openSession={() => assert.fail("removal opened a session")}
			start={async () => assert.fail("removal created a session")}
			review={async () => cleanReview}
			remove={async (input) => {
				requests.push(input);
				return pending.promise;
			}}
		/>,
	);
	const button = (name: string) => page.screen.findByRole<HTMLButtonElement>("button", { name });
	await page.user.click(await button("Remove: feature/topic"));
	assert.ok(!(await button("Remove worktree")).disabled);
	assert.ok(page.screen.getByText("No local changes"));
	assert.equal(requests.length, 0);
	await page.screen.findByText("Remove worktree?");
	const cancel = await button("Cancel");
	assert.equal(document.activeElement, cancel);
	assert.ok(page.screen.getByText(topic.branch));
	assert.ok(page.screen.getByText(topic.folder));
	assert.ok(page.screen.getByText(/Commit not in the main checkout/));
	assert.ok(page.screen.getByText(/may resume pending work/));
	assert.ok(page.screen.getByText(/whole sessions where only a subagent/));
	assert.ok(page.screen.getByText(/keeps the branch and session history/));
	const archive = () =>
		page.screen.getByRole<HTMLInputElement>("checkbox", {
			name: "Archive listed sessions",
		});
	assert.ok(archive().checked);
	await page.user.keyboard("{Enter}");
	assert.equal(requests.length, 0);
	assert.equal(loads, 2);
	assert.equal(page.screen.queryByText("Remove worktree?"), null);
	await page.user.click(await button("Remove: feature/topic"));
	const confirm = await button("Remove worktree");
	assert.ok(archive().checked);
	confirm.focus();
	await page.user.keyboard("{Enter}{Enter}");
	assert.ok(confirm.disabled);
	assert.ok((await button("Cancel")).disabled);
	assert.deepEqual(requests, [
		{ machine: data.machine, folder: data.folder, checkout: cleanTopic, sessions: [related], archive: true },
	]);
	pending.resolve({ notArchived: 1 });
	await page.screen.findByText(/Worktree removed.*1 session wasn't archived/);
	assert.deepEqual(
		(await page.screen.findAllByRole("radio")).map((radio) => radio.getAttribute("value")),
		[base.folder],
	);
	assert.equal(loads, 3);
});

it("can opt out of archiving and shows a refusal without retrying removal", async () => {
	const page = await componentPage();
	const requests: unknown[] = [];
	let loads = 0;
	page.render(
		<Chooser
			load={async () => {
				++loads;
				return { ...data, checkouts: [base, cleanTopic] };
			}}
			creation={creation}
			openSession={() => assert.fail("removal opened a session")}
			start={async () => assert.fail("removal created a session")}
			review={async () => cleanReview}
			remove={async (input) => {
				requests.push(input);
				throw new Error("A related session has pending work. Finish or cancel it before removing this checkout.");
			}}
		/>,
	);
	const click = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
	await click("Remove: feature/topic");
	await page.user.click(page.screen.getByRole("checkbox", { name: "Archive listed sessions" }));
	await click("Remove worktree");
	await page.screen.findByText(/has pending work. Finish or cancel it/);
	assert.ok(page.screen.getByRole<HTMLButtonElement>("button", { name: "Remove worktree" }).disabled);
	assert.equal(loads, 1);
	await click("Refresh worktrees");
	await page.screen.findByRole("radio", { name: /feature\/topic/ });
	assert.equal(loads, 2);
	assert.deepEqual(requests, [
		{ machine: data.machine, folder: data.folder, checkout: cleanTopic, sessions: [related], archive: false },
	]);
});

it("blocks confirmation for each disqualifying checkout or review state", async () => {
	const page = await componentPage();
	const cases: [string, Partial<Listing["checkouts"][number]>, Partial<Review>][] = [
		["main", { main: true }, {}],
		["locked", { locked: true }, {}],
		["detached", { branch: "" }, {}],
		["dirty", { status: "dirty" }, {}],
		["tracked", {}, { tracked: true }],
		["untracked", {}, { untracked: true }],
		["ignored", {}, { ignored: true }],
		["unknown sessions", {}, { sessionsUnavailable: true }],
		["busy", {}, { sessions: [{ ...related, activity: "busy" }] }],
		["issue", {}, { sessions: [{ ...related, issue: "unknown" }] }],
	];
	const listing = {
		...data,
		checkouts: cases.map(([branch, checkout]) => ({ ...cleanTopic, folder: `/src/${branch}`, branch, ...checkout })),
	};
	page.render(
		<Chooser
			load={async () => listing}
			creation={creation}
			openSession={() => assert.fail("review opened a session")}
			start={async () => assert.fail("review created a session")}
			review={async ({ checkout }) => ({
				...cleanReview,
				sessions: [],
				...cases.find(([branch]) => checkout.folder === `/src/${branch}`)?.[2],
			})}
			remove={unexpectedRemove}
		/>,
	);
	const button = (name: string) => page.screen.findByRole<HTMLButtonElement>("button", { name });
	for (const row of listing.checkouts) {
		if (row.main) continue;
		await page.user.click(await button(`Remove: ${row.branch || "Detached HEAD aaaaaaaa"}`));
		assert.ok((await button("Remove worktree")).disabled, row.folder);
		if (!row.branch) assert.ok(page.screen.getByText(/Switch to a branch/));
		await page.user.click(await button("Cancel"));
	}
});
