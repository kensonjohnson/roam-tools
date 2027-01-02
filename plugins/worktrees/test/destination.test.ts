import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Creation } from "../contract.ts";
import { defaultRoot, destination } from "../destination.ts";
import { reserve } from "../reserve.ts";

it("previews the project's own path style and rejects unsafe components", () => {
	assert.equal(
		destination("/home/me", "/src/repo name", defaultRoot, "feature/login"),
		"/home/me/Developer/worktrees/repo name/feature-login",
	);
	assert.equal(destination("D:\\Home", "C:\\src\\demo", "~/Other root", "fix/a"), "D:\\Home\\Other root\\demo\\fix-a");
	for (const root of ["/tmp", "~/../other", "~/.config", "~/dir//other", "~/dir\\other", "~/bad.", "~/nul"])
		assert.equal(destination("/home", "/project", root, "x"), undefined);
	for (const branch of [
		"",
		"-b",
		"HEAD",
		"test.lock/sub",
		"foo\u202Ebar",
		"bad\uD800",
		"../bad",
		"space name",
		"feature//topic",
		"feature/.hidden",
		"a..b",
		"CON",
		"x\\y",
		"foo:bar",
		"x@{y",
		"x".repeat(256),
	])
		assert.equal(destination("/home", "/project", defaultRoot, branch), undefined);
});

async function fixture(t: TestContext) {
	const home = (await realpath(await mkdtemp(join(tmpdir(), "reserve-")))) as FolderPath;
	t.after(() => rm(home, { recursive: true, force: true }));
	const host = { env: new NodeExecutionEnv({ cwd: home }), home, hidden: [] };
	const input: Creation = {
		branch: "feature/demo",
		base: { ref: "refs/heads/main", head: "a".repeat(40) },
		machine: "test" as MachineId,
		root: defaultRoot,
		repository: join(home, "src", "repo"),
		folder: join(home, "src", "repo"),
		destination: join(home, "Developer", "worktrees", "repo", "feature-demo"),
	};
	return { home, host, input };
}

it("reserves exclusively, detects namespace collisions and permits another verified worktree of the same repo", async (t) => {
	const { host, input } = await fixture(t);
	const results = await Promise.allSettled([reserve(host, input, [], ctx), reserve(host, input, [], ctx)]);
	assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
	const first = {
		folder: input.destination,
		branch: input.branch,
		main: false,
		head: input.base.head,
		locked: false,
		status: "clean" as const,
	};
	await assert.rejects(reserve(host, { ...input, branch: "feature-demo" }, [first], ctx));
	const next = { ...input, branch: "next", destination: join(host.home, "Developer", "worktrees", "repo", "next") };
	await assert.rejects(reserve(host, { ...next, repository: join(host.home, "other", "repo") }, [], ctx));
	assert.equal(await reserve(host, next, [first], ctx), next.destination);
	await assert.rejects(reserve(host, next, [first], ctx));
});

it("refuses forged destinations, protected directories and symlinked parents before writing", async (t) => {
	const { home, host, input } = await fixture(t);
	await assert.rejects(reserve(host, { ...input, destination: join(home, "forged") }, [], ctx));
	await assert.rejects(reserve({ ...host, hidden: [join(home, "Developer")] }, input, [], ctx));
	await assert.rejects(
		reserve(
			host,
			input,
			[
				{
					folder: join(home, "Developer"),
					branch: "main",
					main: true,
					head: input.base.head,
					locked: false,
					status: "clean",
				},
			],
			ctx,
		),
	);
	assert.deepEqual(await readdir(home), []);
	const elsewhere = join(home, "other");
	await mkdir(elsewhere);
	await symlink(elsewhere, join(home, "Developer"), "junction");
	await assert.rejects(reserve(host, input, [], ctx));
	assert.deepEqual(await readdir(elsewhere), []);
});
