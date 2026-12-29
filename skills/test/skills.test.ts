import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type FolderPath } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";

const source = fileURLToPath(new URL("../", import.meta.url));
async function scratch(t: TestContext) {
	const root = await realpath(await mkdtemp(join(tmpdir(), "roam skills-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	return root;
}

it("keeps state outside the checkout and separates projects and linked worktrees with identical names", async (t) => {
	const root = await scratch(t);
	const first = join(root, "a", "demo");
	const second = join(root, "b", "demo");
	await mkdir(join(first, ".git"), { recursive: true });
	await mkdir(join(first, "src"));
	await mkdir(join(second, "src"), { recursive: true });
	await writeFile(join(second, ".git"), "gitdir: example");
	const state = (cwd: string, xdg = join(root, "state")) =>
		execFileSync(process.execPath, [join(source, "roam-tools-state.mjs")], {
			cwd,
			encoding: "utf8",
			env: { ...process.env, HOME: root, USERPROFILE: root, XDG_STATE_HOME: xdg },
		}).trim();
	const a = state(first);
	assert.ok(a.startsWith(join(root, "state", "roam-tools", "projects", "demo-")));
	assert.equal(a, state(join(first, "src")));
	assert.notEqual(a, state(second));
	assert.equal(state(second), state(join(second, "src")));
	assert.ok(state(root, "relative").startsWith(join(root, ".local", "state", "roam-tools", "projects")));
});

it("offers all four copied skills in a Roam project's prompt", async (t) => {
	const folder = await scratch(t);
	const skills = join(folder, ".pi", "skills");
	const names = ["research", "planning", "bruno", "caveman"];
	await mkdir(join(folder, ".git"));
	for (const name of [...names, "roam-tools-state.mjs"])
		await cp(join(source, name), join(skills, name), { recursive: true });
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const store = await thingsStore(server.host, context);
	const device = (await store.placesIn(store.pi, context)).find((row) => row.kind === ThisDevice.name);
	assert.ok(device);
	const h = await testHarness(
		server,
		{
			plugins: [builtInPlugin("mentions"), builtInPlugin("prompt"), builtInPlugin("environments")],
			location: { machine: device.thing as MachineId, folder: folder as FolderPath },
		},
		context,
	);
	t.after(() => h.close(context));
	h.respond([fauxAssistantMessage("Done")]);
	assert.equal((await h.ask("Check available skills.", context)).status, "done");
	const offered = h.sections().get("skills") ?? "";
	assert.deepEqual(h.errors, []);
	for (const name of names) {
		assert.ok(offered.includes(`<name>${name}</name>`), name);
		assert.ok(offered.includes(join(skills, name, "SKILL.md")), name);
	}
});
