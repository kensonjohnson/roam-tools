import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, openPage, owner, person, type TestServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { SessionInWorktree } from "../contract.ts";
import { git, repository } from "./repository.ts";

const options = { plugins: [fileURLToPath(new URL("../", import.meta.url))], viewport: DESKTOP };
const skip = process.env.PI_ROAM_BROWSER_TESTS !== "1";
const shortcut = `[data-things-make="${SessionInWorktree.name}"]`;
const recommended = "[data-things-recommended] ";
const newAction = '[data-coding-action="pi.coding.new"]';
const actions = '[aria-label="Actions for Second project"]';

async function makeProject(server: TestServer, name: string, folder: string) {
	const store = await thingsStore(server.host, ctx);
	return server.host.root(
		async (c) => {
			const pi = await c.get(Workspace, { workspace: store.pi });
			return (await pi.makeWorkspace!({ kind: Project.name, name, input: { folder, model: null } }, c)).workspace;
		},
		ctx,
		{ principal: await owner(server, ctx) },
	);
}

it("routes New on another project to one normal session and preserves the native choices", { skip }, async (t) => {
	const page = await openPage({ ...options, as: owner }, ctx);
	t.after(() => page.close(ctx));
	const { browser: b, server } = page;
	const store = await thingsStore(server.host, ctx);
	const home = await realpath(server.home);
	const first = await makeProject(server, "First project", repository(home, "one"));
	const secondFolder = repository(home, "two");
	const linked = join(home, "topic checkout");
	git(secondFolder, "worktree", "add", "--quiet", "-b", "topic", linked);
	const disposable = join(home, "cleanup checkout");
	git(secondFolder, "worktree", "add", "--quiet", "-b", "cleanup", disposable);
	const second = await makeProject(server, "Second project", secondFolder);
	const openNew = async () => {
		await b.wait('!document.querySelector("[role=dialog]")');
		await b.click(actions);
		await b.click(newAction);
		await b.settled(recommended + shortcut);
	};
	const has = (selector: string) => b.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);

	await page.open(`/w/${store.pi}/${first}?app=pi.coding.app`);
	await b.settled("[data-composer-field]");
	await openNew();
	const session = `[data-things-make="${SessionWorkspace.name}"]`;
	const document = '[data-things-make="pi.markdown-documents.document"]';
	assert.ok(await has(recommended + session));
	assert.ok(await has(recommended + document));
	assert.match(await b.text(recommended + shortcut), /Session in worktree/);
	await b.evaluate(`document.querySelector('${shortcut}').focus()`);
	await b.enter();
	const topic = 'input[name=checkout][value$="topic checkout"]';
	await b.settled(topic);
	assert.equal(await b.evaluate(`document.querySelector('${topic}').value`), linked);

	// The real removal RPC only runs on confirmation, and removes the checkout without deleting its branch.
	const cleanup = '[aria-label="Remove: cleanup"]';
	const remove = "[role=dialog] section > div:last-child > button:last-child";
	await b.click(cleanup);
	await b.wait('document.activeElement.textContent.trim() === "Cancel"');
	await b.enter();
	await b.settled(cleanup);
	assert.equal(await realpath(disposable), disposable);
	await b.click(cleanup);
	await b.wait('document.activeElement.textContent.trim() === "Cancel"');
	await b.click(remove);
	await b.wait('document.body.innerText.includes("Worktree removed.")');
	await b.settled(topic);
	assert.equal(await has(cleanup), false);
	await assert.rejects(realpath(disposable), { code: "ENOENT" });
	git(secondFolder, "show-ref", "--verify", "refs/heads/cleanup");

	await b.escape();
	await b.wait(`document.activeElement.matches('${actions}') && !location.search.includes("modal")`);
	assert.equal((await store.children(second, ctx)).length, 0);
	await openNew();
	await b.click(shortcut);
	await b.click(topic);
	await b.click("form:has(input[name=checkout]) button[type=submit]");
	await b.wait(`location.pathname.includes("/${second}/") && !location.search.includes("modal")`);
	const created = await b.evaluate<WorkspaceId>('location.pathname.split("/").at(-1)');
	assert.equal((await store.children(first, ctx)).length, 0);
	assert.equal((await store.children(second, ctx)).length, 1);
	const row = await store.workspace(created, ctx);
	assert.equal(row?.kind, SessionWorkspace.name);
	assert.equal(row?.parent, second);
	const agent = (await store.placesIn(created, ctx)).find((r) => r.kind === AgentKind.name);
	assert.ok(agent);
	const folder = await server.host.root(
		async (c) => (await c.get(AgentKind.contract, { workspace: created, thing: agent.thing })).location.value?.folder,
		ctx,
		{ principal: page.as },
	);
	assert.equal(folder, linked);
	await page.open(`/w/${store.pi}/${first}?app=pi.coding.app`);
	await b.settled("[data-composer-field]");
	await openNew();
	await b.click(shortcut);
	await b.click('[aria-label="Remove: topic"]');
	await b.wait('document.body.innerText.includes("Remove worktree?")');
	assert.equal(await has('[aria-label="Open session: topic"]'), false);
	await b.click("[role=dialog] section > div:last-child > button:first-child");
	await b.click('[aria-label="Open session: topic"]');
	await b.wait(`location.pathname.endsWith("/${created}") && !location.search.includes("modal")`);
	assert.equal((await store.children(second, ctx)).length, 1);

	await openNew();
	await b.click(document);
	await b.wait('document.body.innerText.includes("This document is empty.")');
	await openNew();
	await b.click(session);
	await b.wait(`location.pathname.endsWith("/~new/${second}")`);

	// New lists permitted workspace kinds under Places even where they are not recommended.
	await page.open(`/w/${store.pi}?app=pi.coding.app`);
	await b.settled("[data-composer-field]");
	await b.click('[aria-label="More to make"]');
	await b.click('[data-coding-new-entry="any"]');
	await b.settled(shortcut);
	assert.equal(await has(recommended + shortcut), false);
	await b.click(shortcut);
	await b.wait('document.body.innerText.includes("open New… on a project")');
	assert.equal(await has("input[name=checkout]"), false);
	assert.equal(await has("[role=dialog] button[type=submit]"), false);
});

it("withdraws the open chooser when its editor loses access to make sessions", { skip }, async (t) => {
	let project!: WorkspaceId;
	const page = await openPage(
		{
			...options,
			as: async (server, context) => {
				const folder = repository(await realpath(server.home), "shared");
				project = await makeProject(server, "Second project", folder);
				return person(server, { name: "Editor", in: [project], role: "editor" }, context);
			},
		},
		ctx,
	);
	t.after(() => page.close(ctx));
	const { browser: b, server } = page;
	const store = await thingsStore(server.host, ctx);
	await page.open(`/w/${store.pi}/${project}?app=pi.coding.app`);
	await b.settled("[data-composer-field]");
	await b.click(actions);
	await b.click(newAction);
	await b.click(recommended + shortcut);
	await b.click("input[name=checkout]");
	await b.settled("form:has(input[name=checkout]) button[type=submit]:enabled");
	const admin = await owner(server, ctx);
	await server.host.root(
		async (c) =>
			(await c.get(Workspace, { workspace: project })).setRole!(
				{ party: { kind: "person", person: page.as.person }, role: "viewer" },
				c,
			),
		ctx,
		{ principal: admin },
	);
	await b.wait(
		'!document.querySelector("input[name=checkout]") && document.body.innerText.includes("permission to create sessions")',
	);
	assert.equal((await store.children(project, ctx)).length, 0);
});
