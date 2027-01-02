import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { addCheckout, branchOptions, listCheckouts, removeCheckout, reviewCheckout, verifyCheckout } from "../git.ts";

function git(cwd: string, ...args: string[]) {
	return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], {
		cwd,
		env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "", GIT_CONFIG_NOSYSTEM: "1" },
		encoding: "utf8",
	}).trimEnd();
}

function fixture(t: TestContext) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-test-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const repo = join(dir, "main checkout");
	mkdirSync(repo);
	git(repo, "init", "--quiet", "-b", "trunk");
	writeFileSync(join(repo, "tracked.txt"), "committed\n");
	git(repo, "add", "--", "tracked.txt");
	git(repo, "commit", "--quiet", "-m", "first");
	const head = git(repo, "rev-parse", "HEAD");
	return { dir, repo, head, env: new NodeExecutionEnv({ cwd: repo }) };
}

it("lists main, linked, detached, locked, dirty and missing checkouts from a nested project folder", async (t) => {
	const { dir, repo, env, head } = fixture(t);
	const linked = join(dir, "review space");
	const detached = join(dir, "detached\ncheckout");
	const missing = join(dir, "missing");
	git(repo, "worktree", "add", "--quiet", "-b", "topic/review", linked);
	git(repo, "worktree", "add", "--quiet", "--detach", detached);
	git(repo, "worktree", "lock", "--reason", "line one\nline two", detached);
	git(repo, "worktree", "add", "--quiet", "-b", "missing", missing);
	rmSync(missing, { recursive: true });
	const nested = join(repo, "project");
	mkdirSync(nested);
	writeFileSync(join(linked, "untracked.txt"), "dirty");
	const checkouts = await listCheckouts(env, nested, ctx);
	assert.equal(checkouts[0]?.folder, repo);
	assert.deepEqual(
		new Map(
			checkouts.map((entry) => [entry.folder, [entry.branch, entry.head, entry.main, entry.locked, entry.status]]),
		),
		new Map([
			[repo, ["trunk", head, true, false, "clean"]],
			[linked, ["topic/review", head, false, false, "dirty"]],
			[detached, ["", head, false, true, "clean"]],
			[missing, ["missing", head, false, false, "unavailable"]],
		]),
	);
	const choice = checkouts.find(({ folder }) => folder === linked)!;
	assert.equal(await verifyCheckout(env, nested, choice, ctx), linked);
	assert.deepEqual(await listCheckouts(env, linked, ctx), checkouts);
});

it("rejects stale branch, stale HEAD, vanished worktrees and forged paths, but allows a changed dirtiness", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	const choose = async () => (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const first = await choose();
	writeFileSync(join(linked, "tracked.txt"), "changed");
	assert.equal(await verifyCheckout(env, repo, first, ctx), linked);
	await assert.rejects(
		verifyCheckout(env, repo, { ...first, folder: dir }, ctx),
		/checkout changed or is unavailable/i,
	);
	git(linked, "switch", "--quiet", "-c", "new-topic");
	await assert.rejects(verifyCheckout(env, repo, first, ctx), /checkout changed or is unavailable/i);
	const second = await choose();
	git(linked, "commit", "--quiet", "--allow-empty", "-m", "new HEAD");
	await assert.rejects(verifyCheckout(env, repo, second, ctx), /checkout changed or is unavailable/i);
	const third = await choose();
	git(repo, "worktree", "remove", "--force", linked);
	await assert.rejects(verifyCheckout(env, repo, third, ctx), /checkout changed or is unavailable/i);
});

it("rejects stale gitfiles into both another repository and a different registration of the same repository", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	const other = join(dir, "other");
	git(repo, "worktree", "add", "--quiet", "--detach", linked);
	git(repo, "worktree", "add", "--quiet", "--detach", other);
	const choose = async () => (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const selected = await choose();
	const otherGitDir = git(other, "rev-parse", "--absolute-git-dir");
	writeFileSync(join(linked, ".git"), `gitdir: ${otherGitDir}\n`);
	assert.equal((await choose()).status, "unavailable");
	await assert.rejects(verifyCheckout(env, repo, selected, ctx), /checkout changed or is unavailable/i);
	await assert.rejects(listCheckouts(env, linked, ctx), /could not be listed/i);

	const foreign = join(dir, "foreign");
	git(dir, "clone", "--quiet", "--no-local", repo, foreign);
	writeFileSync(join(linked, ".git"), `gitdir: ${join(foreign, ".git")}\n`);
	assert.equal((await choose()).status, "unavailable");
	await assert.rejects(verifyCheckout(env, repo, selected, ctx), /checkout changed or is unavailable/i);
});

it("rechecks membership and repository identity after the status scan", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "--detach", linked);
	const foreign = join(dir, "foreign");
	git(dir, "clone", "--quiet", "--no-local", repo, foreign);
	git(foreign, "switch", "--quiet", "--detach");
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const run = env.exec.bind(env);
	env.exec = async (argv, options, context) => {
		const result = await run(argv, options, context);
		if (Array.isArray(argv) && argv.includes("status") && options?.cwd === linked) {
			renameSync(linked, `${linked}.previous`);
			renameSync(foreign, linked);
		}
		return result;
	};
	await assert.rejects(verifyCheckout(env, repo, selected, ctx), /checkout changed or is unavailable/i);
});

it("reports unavailable status and keeps Git stderr and environment errors out of refusals", async (t) => {
	const { dir, repo, env } = fixture(t);
	const [selected] = await listCheckouts(env, repo, ctx);
	assert.ok(selected);
	const run = env.exec.bind(env);
	env.exec = async (argv, options, context) => {
		assert.ok(Array.isArray(argv));
		if (argv.includes("status")) {
			options?.onOutput?.(`private path ${repo}`, context, { stream: "stderr" });
			return { ok: true, value: { exitCode: 0 } };
		}
		return run(argv, options, context);
	};
	assert.equal((await listCheckouts(env, repo, ctx))[0]?.status, "unavailable");
	await assert.rejects(verifyCheckout(env, repo, selected, ctx), (error: Error) => {
		assert.match(error.message, /checkout changed or is unavailable/i);
		assert.ok(!error.message.includes(repo));
		return true;
	});
	await assert.rejects(listCheckouts(env, dir, ctx), (error: Error) => {
		assert.match(error.message, /could not be listed/i);
		assert.ok(!error.message.includes(dir));
		return true;
	});
});

it("refuses malformed, incomplete and oversized listings and cancels the oversized command", async (t) => {
	const { repo, env, head } = fixture(t);
	const run = env.exec.bind(env);
	const record = `worktree ${repo}\0HEAD ${head}\0branch refs/heads/trunk\0\0`;
	let output = "";
	let stopped = false;
	env.exec = async (argv, options, context) => {
		assert.ok(Array.isArray(argv));
		if (argv.includes("worktree")) {
			options?.onOutput?.(output, context, { stream: "stdout" });
			stopped = context.abortSignal?.aborted === true;
			return { ok: true, value: { exitCode: 0 } };
		}
		return run(argv, options, context);
	};
	for (output of [
		"",
		record.slice(0, -1),
		record + record,
		record.replace(head, "not-an-object-id"),
		record.replace("refs/heads/trunk", "refs/heads/../trunk"),
		record.replace(repo, "relative"),
		record + Array.from({ length: 128 }, (_, i) => record.replace(repo, `/different-${i}`)).join(""),
		record.replace("refs/heads/trunk", `refs/heads/${"x".repeat(4097)}`),
		`${record}worktree /${"x".repeat(256 * 1024)}`,
	]) {
		await assert.rejects(listCheckouts(env, repo, ctx), /could not be listed/i);
	}
	assert.equal(stopped, true);
});

it("does not run configured filters or fsmonitor helpers and leaves the index unchanged", async (t) => {
	const { dir, repo, env } = fixture(t);
	const marker = join(dir, "ran-unsafe-helper");
	const command = `touch ${JSON.stringify(marker)}`;
	writeFileSync(join(repo, ".gitattributes"), "tracked.txt filter=custom.driver\n");
	git(repo, "add", ".gitattributes");
	git(repo, "commit", "--quiet", "-m", "attributes");
	git(repo, "config", "filter.custom.driver.clean", command);
	git(repo, "config", "filter.custom.driver.smudge", command);
	git(repo, "config", "filter.custom.driver.process", command);
	git(repo, "config", "filter.custom.driver.required", "true");
	git(repo, "config", "core.fsmonitor", command);
	writeFileSync(join(repo, "tracked.txt"), "contents on disk changed");
	const indexPath = join(repo, ".git", "index");
	const before = await env.readBinaryFile(indexPath, ctx);
	assert.ok(before.ok);
	const [selected] = await listCheckouts(env, repo, ctx);
	assert.equal(selected?.status, "dirty");
	assert.equal((await reviewCheckout(env, repo, selected!, ctx)).tracked, true);
	assert.deepEqual(await env.readBinaryFile(indexPath, ctx), before);
	assert.deepEqual(await env.exists(marker, ctx), { ok: true, value: false });
});

it("supports the named branch '(detached)' and an initial repository, and respects cancellation", async (t) => {
	const { repo, env } = fixture(t);
	git(repo, "switch", "--quiet", "-c", "(detached)");
	const [attached] = await listCheckouts(env, repo, ctx);
	assert.equal(attached?.branch, "(detached)");
	git(repo, "switch", "--quiet", "--detach");
	await assert.rejects(verifyCheckout(env, repo, attached!, ctx), /checkout changed or is unavailable/i);
	git(repo, "switch", "--quiet", "--orphan", "unborn");
	const [unborn] = await listCheckouts(env, repo, ctx);
	assert.equal(unborn?.branch, "unborn");
	assert.match(unborn?.head ?? "", /^0{40}$/);
	assert.equal(unborn?.status, "clean");
	const signal = AbortSignal.abort(new Error("user canceled"));
	await assert.rejects(listCheckouts(env, repo, withAbortSignal(signal, ctx)), /user canceled/);
});

it("reviews ignored, untracked and tracked paths independently without changing them", async (t) => {
	const { dir, repo, env, head } = fixture(t);
	const linked = join(dir, "review");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	writeFileSync(join(repo, ".git", "info", "exclude"), "scratch/\n");
	const selected = (await listCheckouts(env, linked, ctx)).find(({ folder }) => folder === linked)!;
	const review = () => reviewCheckout(env, linked, selected, ctx);
	const clean = { tracked: false, untracked: false, ignored: false, integration: "contained", mainHead: head };
	assert.deepEqual(await review(), clean);
	mkdirSync(join(linked, "scratch"));
	writeFileSync(join(linked, "scratch", "private.txt"), "ignored work");
	assert.deepEqual(await review(), { ...clean, ignored: true });
	writeFileSync(join(linked, "new\nfile.txt"), "untracked work");
	assert.deepEqual(await review(), { ...clean, ignored: true, untracked: true });
	writeFileSync(join(linked, "tracked.txt"), "modified work");
	assert.deepEqual(await review(), { ...clean, ignored: true, untracked: true, tracked: true });
	assert.deepEqual(await env.readTextFile(join(linked, "scratch", "private.txt"), ctx), {
		ok: true,
		value: "ignored work",
	});
	assert.equal(git(linked, "rev-parse", "HEAD"), head);
	assert.equal(git(linked, "branch", "--show-current"), "topic");
});

it("compares against the current primary tip without treating detached, primary or shallow reviews as contained", async (t) => {
	const { dir, repo, env, head } = fixture(t);
	const linked = join(dir, "review");
	const detached = join(dir, "detached");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	git(repo, "worktree", "add", "--quiet", "--detach", detached);
	git(linked, "commit", "--quiet", "--allow-empty", "-m", "unmerged work");
	const [primary, ...others] = await listCheckouts(env, repo, ctx);
	const topic = others.find(({ folder }) => folder === linked)!;
	const det = others.find(({ folder }) => folder === detached)!;
	assert.deepEqual(await reviewCheckout(env, repo, topic, ctx), {
		tracked: false,
		untracked: false,
		ignored: false,
		integration: "not-contained",
		mainHead: head,
	});
	assert.equal((await reviewCheckout(env, repo, primary!, ctx)).integration, "unknown");
	assert.equal((await reviewCheckout(env, repo, det, ctx)).integration, "unknown");

	git(repo, "merge", "--quiet", "--ff-only", "topic");
	const futureHead = git(repo, "rev-parse", "HEAD");
	assert.equal(futureHead, topic.head);
	const backOnTopic = await reviewCheckout(env, repo, topic, ctx);
	assert.deepEqual(backOnTopic, {
		tracked: false,
		untracked: false,
		ignored: false,
		integration: "contained",
		mainHead: futureHead,
	});

	writeFileSync(join(repo, ".git", "shallow"), `${futureHead}\n`);
	assert.equal((await reviewCheckout(env, repo, topic, ctx)).integration, "unknown");
	rmSync(join(repo, ".git", "shallow"));
	git(repo, "switch", "--quiet", "--detach");
	assert.equal((await reviewCheckout(env, repo, topic, ctx)).integration, "unknown");
	git(repo, "switch", "--quiet", "--orphan", "unborn");
	assert.deepEqual(await reviewCheckout(env, repo, topic, ctx), {
		...backOnTopic,
		integration: "unknown",
		mainHead: "",
	});
});

it("refuses a stale lock or a lock or primary tip changed during review", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "review");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	const choose = async () => (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const unlocked = await choose();
	const refusal = /checkout changed or is unavailable/i;
	git(repo, "worktree", "lock", linked);
	await assert.rejects(reviewCheckout(env, repo, unlocked, ctx), refusal);
	const locked = await choose();
	assert.equal((await reviewCheckout(env, repo, locked, ctx)).integration, "contained");

	const run = env.exec.bind(env);
	let duringScan = () => git(repo, "worktree", "unlock", linked);
	env.exec = async (argv, options, context) => {
		const result = await run(argv, options, context);
		if (Array.isArray(argv) && argv.includes("--porcelain=v1")) duringScan();
		return result;
	};
	await assert.rejects(reviewCheckout(env, repo, locked, ctx), refusal);
	duringScan = () => git(repo, "commit", "--quiet", "--allow-empty", "-m", "changed primary tip");
	await assert.rejects(reviewCheckout(env, repo, unlocked, ctx), refusal);
});

it("refuses malformed, failed or oversized status without leaking paths or stderr", async (t) => {
	const { repo, env } = fixture(t);
	const [selected] = await listCheckouts(env, repo, ctx);
	const run = env.exec.bind(env);
	const refuse = () =>
		assert.rejects(reviewCheckout(env, repo, selected!, ctx), (error: Error) => {
			assert.match(error.message, /checkout changed or is unavailable/i);
			assert.ok(!error.message.includes(repo));
			assert.ok(!error.message.includes("private"));
			return true;
		});
	let output = "";
	let exitCode = 0;
	let stream: "stdout" | "stderr" = "stdout";
	let stopped = false;
	env.exec = async (argv, options, context) => {
		if (Array.isArray(argv) && argv.includes("--porcelain=v1")) {
			options?.onOutput?.(output, context, { stream });
			stopped = context.abortSignal?.aborted === true;
			return { ok: true, value: { exitCode } };
		}
		return run(argv, options, context);
	};
	for (output of ["?? private", "?? private\0invalid\0", "!! \0", `?? ${"x".repeat(256 * 1024)}\0`]) {
		await refuse();
	}
	assert.equal(stopped, true);
	output = "?? private\0";
	exitCode = 2;
	await refuse();
	exitCode = 0;
	stream = "stderr";
	output = `private path ${repo}`;
	await refuse();
});

it("authorizes directly before non-forced removal and leaves the branch at its unmerged commit", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "remove me");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	git(linked, "commit", "--quiet", "--allow-empty", "-m", "unmerged commit");
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const run = env.exec.bind(env);
	let authorized = false;
	let removed = false;
	env.exec = async (argv, options, context) => {
		if (authorized) {
			assert.ok(Array.isArray(argv));
			assert.deepEqual(argv.slice(-4), ["worktree", "remove", "--", linked]);
			assert.ok(!argv.includes("--force"));
			removed = true;
		}
		return run(argv, options, context);
	};
	await removeCheckout(
		env,
		repo,
		selected,
		async () => {
			assert.deepEqual(await env.exists(linked, ctx), { ok: true, value: true });
			authorized = true;
		},
		ctx,
	);
	assert.equal(removed, true);
	assert.deepEqual(await env.exists(linked, ctx), { ok: true, value: false });
	assert.equal(git(repo, "rev-parse", "refs/heads/topic"), selected.head);
	assert.ok(!git(repo, "worktree", "list", "--porcelain").includes(linked));
});

it("refuses tracked, staged, untracked and ignored work before authorization", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	git(repo, "config", "status.showUntrackedFiles", "no");
	writeFileSync(join(repo, ".git", "info", "exclude"), "scratch/\n");
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const authorize = async () => assert.fail("dirty checkout reached authorization");
	const refuse = () =>
		assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /contains tracked changes/i);

	const file = join(linked, "tracked.txt");
	writeFileSync(file, "changed");
	await refuse();
	git(linked, "add", "tracked.txt");
	writeFileSync(file, "committed\n");
	await refuse();
	git(linked, "reset", "--quiet", "--", "tracked.txt");
	const untracked = join(linked, "untracked\nfile.txt");
	writeFileSync(untracked, "do not remove");
	await refuse();
	rmSync(untracked);
	mkdirSync(join(linked, "scratch"));
	const ignored = join(linked, "scratch", "private.txt");
	writeFileSync(ignored, "still do not remove");
	await refuse();
	assert.deepEqual(await env.readTextFile(ignored, ctx), { ok: true, value: "still do not remove" });
});

it("refuses project, main, locked, stale, unavailable, detached and nested checkouts", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	const detached = join(dir, "detached");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	git(repo, "worktree", "add", "--quiet", "--detach", detached);
	const checkouts = await listCheckouts(env, repo, ctx);
	const selected = checkouts.find(({ folder }) => folder === linked)!;
	const authorize = async () => assert.fail("unsafe checkout reached authorization");
	await assert.rejects(removeCheckout(env, repo, checkouts[0]!, authorize, ctx), /unlocked linked checkouts/i);
	await assert.rejects(
		removeCheckout(env, repo, checkouts.find(({ folder }) => folder === detached)!, authorize, ctx),
		/named branch/i,
	);
	const project = join(linked, "project");
	mkdirSync(project);
	await assert.rejects(removeCheckout(env, project, selected, authorize, ctx), /overlaps the project/i);
	rmSync(project, { recursive: true });

	const nested = join(linked, "nested");
	git(repo, "worktree", "add", "--quiet", "-b", "nested", nested);
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /another checkout/i);
	git(repo, "worktree", "remove", nested);
	mkdirSync(nested);
	git(nested, "init", "--quiet");
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /contains tracked changes/i);
	rmSync(nested, { recursive: true });

	git(repo, "worktree", "lock", linked);
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /changed or is unavailable/i);
	git(repo, "worktree", "unlock", linked);
	git(linked, "commit", "--quiet", "--allow-empty", "-m", "new HEAD");
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /changed or is unavailable/i);
	rmSync(linked, { recursive: true });
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), /changed or is unavailable/i);
});

it("refuses settings, index flags and submodules that make the checkout unsafe to scan", async (t) => {
	const { dir, repo, env, head } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const authorize = async () => assert.fail("unsafe checkout reached authorization");
	const remove = () => removeCheckout(env, repo, selected, authorize, ctx);
	git(repo, "config", "includeIf.onbranch:topic.path", join(dir, "other-config"));
	await assert.rejects(remove(), /settings that are not supported/i);
	git(repo, "config", "--unset", "includeIf.onbranch:topic.path");
	for (const flag of ["assume-unchanged", "skip-worktree"]) {
		git(linked, "update-index", `--${flag}`, "tracked.txt");
		await assert.rejects(remove(), /index entries/i);
		git(linked, "update-index", `--no-${flag}`, "tracked.txt");
	}
	const lock = join(git(linked, "rev-parse", "--absolute-git-dir"), "index.lock");
	writeFileSync(lock, "");
	await assert.rejects(remove(), /finish or abort the Git operation/i);
	rmSync(lock);
	git(linked, "update-index", "--add", "--cacheinfo", `160000,${head},nested`);
	await assert.rejects(remove(), /submodules/i);
});

it("rechecks identity after scanning, preserves callback failures and honors cancellation", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const run = env.exec.bind(env);
	let lockDuringScan = true;
	env.exec = async (argv, options, context) => {
		assert.ok(Array.isArray(argv));
		assert.ok(!argv.includes("remove"));
		const result = await run(argv, options, context);
		if (lockDuringScan && argv.includes("--ignored=matching")) git(repo, "worktree", "lock", linked);
		return result;
	};
	await assert.rejects(
		removeCheckout(env, repo, selected, async () => assert.fail("stale checkout reached authorization"), ctx),
		/changed or is unavailable/i,
	);
	lockDuringScan = false;
	git(repo, "worktree", "unlock", linked);

	const denied = new Error("permission lost");
	const authorize = async () => {
		throw denied;
	};
	await assert.rejects(removeCheckout(env, repo, selected, authorize, ctx), (error: unknown) => error === denied);
	const controller = new AbortController();
	const cancelled = new Error("cancelled");
	await assert.rejects(
		removeCheckout(
			env,
			repo,
			selected,
			async () => controller.abort(cancelled),
			withAbortSignal(controller.signal, ctx),
		),
		(error: unknown) => error === cancelled,
	);
	assert.deepEqual(await env.exists(linked, ctx), { ok: true, value: true });
});

it("leaves the checkout in place if Git refuses an untracked file added after preflight", async (t) => {
	const { dir, repo, env } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "worktree", "add", "--quiet", "-b", "topic", linked);
	git(repo, "config", "status.showUntrackedFiles", "no");
	const selected = (await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === linked)!;
	const file = join(linked, "last-minute work");
	await assert.rejects(
		removeCheckout(env, repo, selected, async () => writeFileSync(file, "keep this"), ctx),
		/could not confirm removal.*refresh worktrees/i,
	);
	assert.deepEqual(await env.readTextFile(file, ctx), { ok: true, value: "keep this" });
});

function isolatedEnv(repo: string, dir: string, global = join(dir, "gitconfig")) {
	return new NodeExecutionEnv({
		cwd: repo,
		shellEnv: {
			HOME: dir,
			XDG_CONFIG_HOME: join(dir, "xdg"),
			GIT_CONFIG_GLOBAL: global,
			GIT_CONFIG_SYSTEM: join(dir, "system-config"),
			GIT_CONFIG: undefined,
		},
	});
}

it("enumerates local and remote commit refs, puts the active branch first, and omits remote HEAD", async (t) => {
	const { dir, repo, env, head } = fixture(t);
	const linked = join(dir, "linked");
	git(repo, "branch", "a-first");
	git(repo, "worktree", "add", "--quiet", "-b", "z-current", linked);
	git(repo, "update-ref", "refs/remotes/origin/trunk", head);
	git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
	const options = await branchOptions(env, linked, ctx);
	assert.deepEqual(options, {
		repository: repo,
		bases: ["refs/heads/z-current", "refs/heads/a-first", "refs/heads/trunk", "refs/remotes/origin/trunk"].map(
			(ref) => ({ ref, head }),
		),
	});
	assert.deepEqual((await branchOptions(env, repo, ctx)).bases[0], { ref: "refs/heads/trunk", head });
});

it("rejects malformed or excessive branch listings instead of returning partial results", async (t) => {
	const { repo, env, head } = fixture(t);
	const run = env.exec.bind(env);
	let output = "";
	env.exec = async (argv, options, context) => {
		if (Array.isArray(argv) && argv.includes("for-each-ref")) {
			options?.onOutput?.(output, context, { stream: "stdout" });
			return { ok: true, value: { exitCode: 0 } };
		}
		return run(argv, options, context);
	};
	output = Array.from({ length: 1025 }, (_, i) => `refs/heads/branch-${i}\0commit\0${head}\0\n`).join("");
	await assert.rejects(branchOptions(env, repo, ctx), /could not be listed/i);
	output = `refs/heads/trunk\0commit\0${head}\0`;
	await assert.rejects(branchOptions(env, repo, ctx), /could not be listed/i);
});

it("refuses invalid names, stale choices, and branch namespace and case conflicts before reserving", async (t) => {
	const { dir, repo, head } = fixture(t);
	const env = isolatedEnv(repo, dir);
	git(repo, "branch", "Topic/Review");
	const valid = { repository: repo, branch: "wanted", base: { ref: "refs/heads/trunk", head } };
	let reserves = 0;
	const reserve = async () => {
		reserves++;
		throw new Error("unexpected reservation");
	};
	for (const branch of ["-b", "HEAD", "@{-1}", "name with space", "../escape"]) {
		await assert.rejects(addCheckout(env, repo, { ...valid, branch }, reserve, ctx), /branch name is not valid/i);
	}
	for (const branch of ["TRUNK", "topic", "topic/review", "topic/review/nested"]) {
		await assert.rejects(addCheckout(env, repo, { ...valid, branch }, reserve, ctx), /conflicts/i);
	}
	await assert.rejects(addCheckout(env, repo, { ...valid, repository: dir }, reserve, ctx), /repository changed/i);
	for (const base of [
		{ ...valid.base, head: "f".repeat(40) },
		{ ...valid.base, ref: "trunk" },
	]) {
		await assert.rejects(addCheckout(env, repo, { ...valid, base }, reserve, ctx), /base changed/i);
	}
	assert.equal(reserves, 0);
	assert.deepEqual(git(repo, "branch", "--format=%(refname:short)").split("\n"), ["Topic/Review", "trunk"]);
});

it("creates one worktree at the exact validated commit with hooks and optional filters disabled", async (t) => {
	const { dir, repo } = fixture(t);
	const env = isolatedEnv(repo, dir);
	const marker = join(dir, "unexpected-checkout-helper");
	const helper = `touch ${JSON.stringify(marker)}`;
	writeFileSync(join(repo, "post-checkout"), `#!/bin/sh\n${helper}\n`, { mode: 0o755 });
	writeFileSync(join(repo, ".gitattributes"), "tracked.txt filter=optional.driver\n");
	git(repo, "add", "post-checkout", ".gitattributes");
	git(repo, "commit", "--quiet", "-m", "base contents");
	const base = { ref: "refs/remotes/origin/base", head: git(repo, "rev-parse", "HEAD") };
	git(repo, "update-ref", base.ref, base.head);
	writeFileSync(join(repo, "tracked.txt"), "newer contents\n");
	git(repo, "add", "tracked.txt");
	git(repo, "commit", "--quiet", "-m", "later main");
	const mainHead = git(repo, "rev-parse", "HEAD");
	git(repo, "config", "core.hooksPath", "");
	git(repo, "config", "filter.optional.driver.smudge", helper);
	git(repo, "config", "filter.optional.driver.process", helper);
	git(repo, "config", "core.fsmonitor", helper);
	const target = join(dir, "review folder");
	let reserves = 0;
	const added = await addCheckout(
		env,
		repo,
		{ repository: repo, branch: "topic/review", base },
		async () => {
			reserves++;
			mkdirSync(target);
			return target;
		},
		ctx,
	);
	assert.equal(reserves, 1);
	assert.deepEqual(added, {
		folder: target,
		branch: "topic/review",
		head: base.head,
		main: false,
		locked: false,
		status: "clean",
	});
	assert.equal(git(repo, "rev-parse", "HEAD"), mainHead);
	assert.deepEqual(await env.readTextFile(join(target, "tracked.txt"), ctx), { ok: true, value: "committed\n" });
	assert.deepEqual(await env.exists(marker, ctx), { ok: true, value: false });
	assert.equal(await verifyCheckout(env, repo, added, ctx), target);
});

it("refuses required filters applied by the chosen commit, including global Git settings, before reserving", async (t) => {
	const { dir, repo } = fixture(t);
	const global = join(dir, "gitconfig");
	const env = isolatedEnv(repo, dir, global);
	const marker = join(dir, "unexpected-required-helper");
	writeFileSync(join(repo, ".gitattributes"), "tracked.txt filter=required.driver\n");
	git(repo, "add", ".gitattributes");
	git(repo, "commit", "--quiet", "-m", "filter requirement is in this tree");
	const base = { ref: "refs/heads/trunk", head: git(repo, "rev-parse", "HEAD") };
	const input = { repository: repo, branch: "wanted", base };
	let reserves = 0;
	const reserve = async () => {
		reserves++;
		throw new Error("unexpected reservation");
	};
	git(repo, "config", "filter.required.driver.required", "true");
	git(repo, "config", "filter.required.driver.smudge", `touch ${JSON.stringify(marker)}`);
	await assert.rejects(addCheckout(env, repo, input, reserve, ctx), /requires a Git content filter/i);
	git(repo, "config", "--remove-section", "filter.required.driver");
	const globalInclude = join(dir, "included-config");
	git(repo, "config", "remote.origin.url", "https://example.test/repo");
	git(
		repo,
		"config",
		"--file",
		global,
		"includeIf.hasconfig:remote.*.url:https://example.test/**.path",
		globalInclude,
	);
	git(repo, "config", "--file", globalInclude, "filter.required.driver.required", "true");
	git(repo, "config", "--file", globalInclude, "filter.required.driver.smudge", `touch ${JSON.stringify(marker)}`);
	await assert.rejects(addCheckout(env, repo, input, reserve, ctx), /requires a Git content filter/i);
	assert.equal(reserves, 0);
	assert.deepEqual(await env.exists(marker, ctx), { ok: true, value: false });

	writeFileSync(join(repo, ".gitattributes"), "other-file filter=required.driver\n");
	git(repo, "add", ".gitattributes");
	git(repo, "commit", "--quiet", "-m", "required driver does not apply here");
	const target = join(dir, "safe");
	const added = await addCheckout(
		env,
		repo,
		{ ...input, base: { ...base, head: git(repo, "rev-parse", "HEAD") } },
		async () => {
			reserves++;
			mkdirSync(target);
			return target;
		},
		ctx,
	);
	assert.equal(reserves, 1);
	assert.equal(added.status, "clean");
});

it("reads required system filters and attributes without running their helpers", async (t) => {
	const { dir, repo, head } = fixture(t);
	const env = isolatedEnv(repo, dir);
	const system = join(dir, "system-config");
	const attributes = join(dir, "system-attributes");
	const marker = join(dir, "unexpected-system-filter");
	writeFileSync(attributes, "tracked.txt filter=installed.driver\n");
	git(repo, "config", "--file", system, "core.attributesFile", attributes);
	git(repo, "config", "--file", system, "filter.installed.driver.required", "true");
	git(repo, "config", "--file", system, "filter.installed.driver.smudge", `touch ${JSON.stringify(marker)}`);
	const input = { repository: repo, branch: "wanted", base: { ref: "refs/heads/trunk", head } };
	let reserved = false;
	await assert.rejects(
		addCheckout(
			env,
			repo,
			input,
			async () => {
				reserved = true;
				throw new Error("unexpected reservation");
			},
			ctx,
		),
		/requires a Git content filter/i,
	);
	assert.equal(reserved, false);
	assert.deepEqual(await env.exists(marker, ctx), { ok: true, value: false });
});

it("refuses hazardous worktree settings and rechecks a base that changes during preflight", async (t) => {
	const { dir, repo, head } = fixture(t);
	const env = isolatedEnv(repo, dir);
	const input = { repository: repo, branch: "wanted", base: { ref: "refs/heads/base", head } };
	const reserve = async () => {
		throw new Error("unexpected reservation");
	};
	git(repo, "branch", "base", head);
	git(repo, "config", "includeIf.onbranch:wanted.path", join(dir, "other-config"));
	await assert.rejects(addCheckout(env, repo, input, reserve, ctx), /settings that are not supported/i);
	git(repo, "config", "--unset", "includeIf.onbranch:wanted.path");
	git(repo, "config", "extensions.worktreeConfig", "true");
	await assert.rejects(addCheckout(env, repo, input, reserve, ctx), /settings that are not supported/i);
	git(repo, "config", "--unset", "extensions.worktreeConfig");
	git(repo, "commit", "--quiet", "--allow-empty", "-m", "new tip");
	const head2 = git(repo, "rev-parse", "HEAD");
	const exec = env.exec.bind(env);
	let changed = false;
	env.exec = async (argv, options, context) => {
		const result = await exec(argv, options, context);
		if (Array.isArray(argv) && argv.includes("for-each-ref") && !changed) {
			changed = true;
			git(repo, "update-ref", input.base.ref, head2, head);
		}
		return result;
	};
	await assert.rejects(addCheckout(env, repo, input, reserve, ctx), /base changed/i);
	assert.equal(changed, true);
});

it("keeps a checkout when Git mutated successfully but its answer is ambiguous", async (t) => {
	const { dir, repo, head } = fixture(t);
	const env = isolatedEnv(repo, dir);
	const target = join(dir, "linked");
	const run = env.exec.bind(env);
	let adds = 0;
	env.exec = async (argv, options, context) => {
		const result = await run(argv, options, context);
		if (Array.isArray(argv) && argv.includes("worktree") && argv.includes("add")) {
			adds++;
			assert.deepEqual(result, { ok: true, value: { exitCode: 0 } });
			return { ok: true, value: { exitCode: 1 } };
		}
		return result;
	};
	const input = { repository: repo, branch: "wanted", base: { ref: "refs/heads/trunk", head } };
	await assert.rejects(
		addCheckout(
			env,
			repo,
			input,
			async () => {
				mkdirSync(target);
				return target;
			},
			ctx,
		),
		/could not confirm creation.*refresh worktrees/i,
	);
	assert.equal(adds, 1);
	assert.equal((await listCheckouts(env, repo, ctx)).find(({ folder }) => folder === target)?.status, "clean");
});
