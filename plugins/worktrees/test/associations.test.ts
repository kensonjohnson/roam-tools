import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { associations } from "../associations.ts";
import type { VisibleSession } from "../sessions.ts";

it("joins canonical folders on one machine, prefers the deepest root and drops stale reads", async (t) => {
	const home = await realpath(await mkdtemp(join(tmpdir(), "locations-")));
	t.after(() => rm(home, { recursive: true, force: true }));
	const root = join(home, "topic");
	const nested = join(root, "linked");
	const child = join(nested, "dir");
	const sibling = `${root}-other`;
	const alias = join(home, "alias");
	await mkdir(child, { recursive: true });
	await mkdir(sibling);
	await symlink(child, alias, "junction");
	const env = new NodeExecutionEnv({ cwd: home });
	const machine = "here" as MachineId;
	const project = {
		machine,
		checkouts: [root, nested].map((folder) => ({
			folder,
			head: "a".repeat(40),
			branch: "main",
			main: folder === root,
			locked: false,
			status: "clean" as const,
		})),
	};
	const at = (folder: string, main = true) => ({ folder, machine, main });
	const session = (name: string, ...locations: VisibleSession["locations"]): VisibleSession => ({
		workspace: name as WorkspaceId,
		name,
		busy: null,
		locations,
	});
	const shared = [
		session("one", at(child, false), at(nested)),
		session("two", at(alias, false)),
		session("other", at(sibling)),
		session("another machine", { ...at(root), machine: "not-here" as MachineId }),
		session("missing", at(join(home, "missing"))),
		session("missing child", at(join(nested, "missing"))),
	];
	let i = 0;
	const matches = await associations(
		env,
		project,
		async () =>
			i++ === 0
				? [...shared, session("moved", at(root)), session("revoked", at(root))]
				: [...shared, session("moved", at(nested))],
		ctx,
	);
	assert.deepEqual(
		matches.map((s) => [s.name, s.root, s.main, s.issue]),
		[
			["one", nested, true, "none"],
			["two", nested, false, "none"],
			["missing", "", true, "missing"],
			["missing child", nested, true, "missing"],
		],
	);
	await rm(child, { recursive: true });
	await symlink(sibling, child, "junction");
	const load = async () => [session("one", at(child)), session("two", at(root))];
	assert.equal((await associations(env, project, load, ctx))[0]?.issue, "conflict");
	assert.equal(
		(
			await associations(
				env,
				{ machine, checkouts: [{ ...project.checkouts[0]!, status: "unavailable" }] },
				async () => [session("two", at(root))],
				ctx,
			)
		)[0]?.issue,
		"unknown",
	);
});
