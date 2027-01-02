import {
	type Context,
	type FolderPath,
	invalid,
	isFullPath,
	pathBelow,
	pathOf,
	pathParts,
	withAbortSignal,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { type ExecutionEnv, placedFolder } from "@earendil-works/pi-roam/v1/server";
import type { Listing } from "./contract.ts";

export type Checkout = Listing["checkouts"][number];

type Registration = Omit<Checkout, "status"> & { unavailable: boolean };
type Repository = { root: FolderPath; common: FolderPath; gitDir: FolderPath };

const MAX_OUTPUT = 256 * 1024;
const MAX_PATH = 16 * 1024;
const MAX_LABEL = 4096;
const MAX_CHECKOUTS = 128;
const GIT_ENV = {
	GIT_ALLOW_PROTOCOL: "",
	GIT_ATTR_NOSYSTEM: "1",
	GIT_CONFIG_NOSYSTEM: "1",
	// Ancestry must not be changed by repository-local grafts or replacement objects.
	GIT_GRAFT_FILE: "",
	GIT_NO_LAZY_FETCH: "1",
	GIT_NO_REPLACE_OBJECTS: "1",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_TERMINAL_PROMPT: "0",
	LC_ALL: "C",
};
const GIT_ARGS = [
	"git",
	"--no-pager",
	"--no-optional-locks",
	"-c",
	"core.fsmonitor=false",
	"-c",
	"protocol.allow=never",
	"-c",
	"diff.external=",
];

function badGit(): never {
	throw new Error("Invalid or unavailable Git data");
}

class Git {
	readonly env: ExecutionEnv;
	readonly ctx: Context;

	constructor(env: ExecutionEnv, ctx: Context) {
		this.env = env;
		this.ctx = ctx;
	}

	async run(cwd: string, args: readonly string[], limit = MAX_OUTPUT, userConfig = false) {
		const run = withCancel(this.ctx);
		let output = "";
		let bytes = 0;
		let cut = false;
		let stderr = false;
		const result = await this.env.exec(
			[...GIT_ARGS, ...(userConfig ? [] : ["-c", "core.attributesFile="]), ...args],
			{
				cwd,
				// Only the read-only filter preflight consults user and system settings.
				env: userConfig
					? {
							...GIT_ENV,
							GIT_ATTR_NOSYSTEM: "0",
							GIT_CONFIG_NOSYSTEM: "0",
							GIT_CONFIG_COUNT: "0",
							GIT_CONFIG_PARAMETERS: "",
						}
					: { ...GIT_ENV, GIT_CONFIG_GLOBAL: "" },
				inheritEnv: userConfig,
				timeout: 10,
				onOutput: (text, _ctx, info) => {
					if (cut) return;
					bytes += Buffer.byteLength(text);
					if (info.skipped || bytes > limit) {
						cut = true;
						run.cancel();
					} else if (info.stream === "stderr") {
						stderr ||= text.length > 0;
					} else {
						output += text;
					}
				},
			},
			run.context,
		);
		this.ctx.abortSignal?.throwIfAborted();
		if (!result.ok || cut || stderr) badGit();
		return { code: result.value.exitCode, output };
	}

	async read(cwd: string, args: readonly string[], limit?: number, userConfig = false) {
		const { code, output } = await this.run(cwd, args, limit, userConfig);
		if (code !== 0) badGit();
		return output;
	}

	async place(path: string): Promise<FolderPath> {
		const result = await placedFolder(this.env, path, this.ctx);
		if (!result.ok) badGit();
		return result.value;
	}

	async repo(cwd: FolderPath): Promise<Repository> {
		// Each value gets its own command. Even a newline in a directory name is data.
		const path = async (option: string) => {
			const output = await this.read(cwd, ["rev-parse", "--path-format=absolute", option], MAX_PATH);
			if (!output.endsWith("\n")) badGit();
			const newline = !cwd.startsWith("/") && output.endsWith("\r\n") ? 2 : 1;
			return this.place(fullPath(output.slice(0, -newline)));
		};
		const [root, common, gitDir] = await Promise.all([
			path("--show-toplevel"),
			path("--git-common-dir"),
			path("--absolute-git-dir"),
		]);
		if (pathBelow(root, cwd) === undefined) badGit();
		return { root, common, gitDir };
	}
}

function fullPath(path: string) {
	if (!isFullPath(path) || path.includes("\0") || path.includes("\uFFFD")) badGit();
	const parts = pathParts(path);
	if (!parts) badGit();
	return pathOf(parts);
}

function branchName(ref: string) {
	const prefix = "refs/heads/";
	if (!ref.startsWith(prefix)) badGit();
	const name = ref.slice(prefix.length);
	if (
		!name ||
		name.length > MAX_LABEL ||
		name.endsWith(".") ||
		name.includes("..") ||
		name.includes("@{") ||
		[...name].some((c) => c <= " " || c === "\x7f" || "~^:?*[\\".includes(c) || c === "\uFFFD") ||
		name.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
	)
		badGit();
	return name;
}

function listing(output: string): Registration[] {
	if (!output.endsWith("\0\0")) badGit();
	const records = output.slice(0, -2).split("\0\0");
	if (records.length > MAX_CHECKOUTS) badGit();
	const seen = new Set<string>();
	return records.map((record, i) => {
		const [worktree, oid, ref, ...flags] = record.split("\0");
		if (!worktree?.startsWith("worktree ")) badGit();
		const folder = fullPath(worktree.slice(9));
		if (folder.length > MAX_LABEL || seen.has(folder)) badGit();
		seen.add(folder);
		const main = i === 0;
		if (main && oid === "bare" && ref === undefined)
			return { folder, branch: "", head: "", main, locked: false, unavailable: true };
		if (!oid?.startsWith("HEAD ") || ref === undefined) badGit();
		const head = oid.slice(5);
		if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) badGit();
		const branch = ref === "detached" ? "" : branchName(ref.startsWith("branch ") ? ref.slice(7) : "");
		if (!branch && /^0+$/.test(head)) badGit();
		let locked = false;
		let unavailable = false;
		for (const flag of flags) {
			if (!locked && !unavailable && (flag === "locked" || flag.startsWith("locked "))) locked = true;
			else if (!unavailable && (flag === "prunable" || flag.startsWith("prunable "))) unavailable = true;
			else badGit();
		}
		return { folder, branch, head, main, locked, unavailable };
	});
}

async function registered(git: Git, repo: Repository, entry: Registration) {
	if (entry.unavailable || repo.root !== entry.folder || entry.main !== (repo.gitDir === repo.common)) badGit();
	if (entry.main) return;
	// A live worktree must point back to this exact registration, not just share its common directory.
	const { env, ctx } = git;
	const admin = await env.joinPath([repo.common, "worktrees"], ctx);
	if (!admin.ok || pathBelow(admin.value, repo.gitDir)?.length !== 1) badGit();
	const backlink = await env.joinPath([repo.gitDir, "gitdir"], ctx);
	const dotGit = await env.joinPath([repo.root, ".git"], ctx);
	if (!backlink.ok || !dotGit.ok) badGit();
	const file = await env.fileInfo(dotGit.value, ctx);
	if (!file.ok || file.value.kind !== "file") badGit();
	const reader = await env.openBinaryReader(backlink.value, { noFollow: true }, ctx);
	if (!reader.ok) badGit();
	try {
		const bytes = await reader.value.read(0, MAX_PATH + 1, ctx);
		if (!bytes.ok || bytes.value.length > MAX_PATH) badGit();
		const path = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.value).replace(/\r?\n$/, "");
		if (!path) badGit();
		const absolute = isFullPath(path)
			? { ok: true as const, value: path }
			: await env.joinPath([repo.gitDir, path], ctx);
		if (!absolute.ok || fullPath(absolute.value) !== dotGit.value) badGit();
	} finally {
		await reader.value.close(ctx);
	}
}

async function registry(git: Git, folder: string) {
	const cwd = await git.place(folder);
	const repo = await git.repo(cwd);
	const entries = listing(await git.read(cwd, ["worktree", "list", "--porcelain", "-z"]));
	const current = entries.find((entry) => entry.folder === repo.root);
	if (!current) badGit();
	await registered(git, repo, current);
	return { repo, entries };
}

async function configRecords(git: Git, cwd: FolderPath, args: string[], userConfig = false) {
	const { code, output } = await git.run(cwd, ["config", "--null", ...args], 8 * 1024, userConfig);
	if (code === 1 && !output) return [];
	if (code !== 0 || !output.endsWith("\0")) badGit();
	return output.slice(0, -1).split("\0");
}

function filterDriver(key: string) {
	const name = /^filter\.([^=\r\n\uFFFD]+)\.[a-z0-9-]+$/.exec(key)?.[1];
	if (name === undefined) badGit();
	return name;
}

async function filterOverrides(git: Git, cwd: FolderPath, required = new Set<string>()) {
	const names = await configRecords(git, cwd, ["--name-only", "--get-regexp", "^filter\\."]);
	const drivers = new Set([...names.map(filterDriver), ...required]);
	if (drivers.size > 64) badGit();
	const overrides: string[] = [];
	// Even status can run a configured clean or process filter on a stat-dirty file.
	for (const name of drivers)
		for (const key of ["clean=", "smudge=", "process=", `required=${required.has(name)}`])
			overrides.push("-c", `filter.${name}.${key}`);
	return overrides;
}

async function status(git: Git, cwd: FolderPath, entry: Registration): Promise<"clean" | "dirty"> {
	const overrides = await filterOverrides(git, cwd);
	const output = await git.read(cwd, [
		...overrides,
		"status",
		"--porcelain=v2",
		"-z",
		"--branch",
		"--no-ahead-behind",
		"--no-renames",
		"--untracked-files=normal",
		// Do not run status inside submodules. Gitlink changes still show up.
		"--ignore-submodules=dirty",
	]);
	if (!output.endsWith("\0")) badGit();
	const [oid, branch, ...changes] = output.slice(0, -1).split("\0");
	const expectedOid = /^0+$/.test(entry.head) ? "(initial)" : entry.head;
	if (oid !== `# branch.oid ${expectedOid}` || branch !== `# branch.head ${entry.branch || "(detached)"}`) badGit();
	if (branch === "# branch.head (detached)") {
		// The literal branch name "(detached)" is legal, too.
		const ref = await git.run(cwd, ["symbolic-ref", "--quiet", "HEAD"], MAX_PATH);
		if (
			entry.branch ? ref.code !== 0 || ref.output !== "refs/heads/(detached)\n" : ref.code !== 1 || ref.output !== ""
		)
			badGit();
	}
	if (changes[0]?.match(/^# branch\.upstream .+$/)) changes.shift();
	if (changes[0]?.match(/^# branch\.ab \+(?:\d+|\?) -(?:\d+|\?)$/)) changes.shift();
	if (changes.some((change) => !/^(?:[1u] [A-Z.]{2} |[?] )[\s\S]+$/.test(change))) badGit();
	return changes.length ? "dirty" : "clean";
}

async function checkoutRepo(git: Git, common: FolderPath, entry: Registration) {
	if (entry.unavailable) badGit();
	const cwd = await git.place(entry.folder);
	if (cwd !== entry.folder) badGit();
	const repo = await git.repo(cwd);
	if (repo.common !== common) badGit();
	await registered(git, repo, entry);
	return repo;
}

function gitFor(env: ExecutionEnv, ctx: Context) {
	return new Git(env, withAbortSignal(AbortSignal.timeout(30_000), ctx));
}

export async function listCheckouts(env: ExecutionEnv, folder: string, ctx: Context): Promise<Checkout[]> {
	try {
		const git = gitFor(env, ctx);
		const { repo, entries } = await registry(git, folder);
		const result: Checkout[] = [];
		for (let i = 0; i < entries.length; i += 4) {
			result.push(
				...(await Promise.all(
					entries.slice(i, i + 4).map(async (entry): Promise<Checkout> => {
						const { unavailable: _unavailable, ...checkout } = entry;
						try {
							const current = await checkoutRepo(git, repo.common, entry);
							return { ...checkout, status: await status(git, current.root, entry) };
						} catch {
							git.ctx.abortSignal?.throwIfAborted();
							return { ...checkout, status: "unavailable" };
						}
					}),
				)),
			);
		}
		return result;
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "Git worktrees could not be listed for the project folder.");
	}
}

export async function verifyCheckout(
	env: ExecutionEnv,
	folder: string,
	selected: Checkout,
	ctx: Context,
): Promise<FolderPath> {
	try {
		if (selected.status === "unavailable") badGit();
		const git = gitFor(env, ctx);
		const { repo, entries } = await registry(git, folder);
		const matches = (entry: Registration) =>
			entry.folder === selected.folder &&
			entry.head === selected.head &&
			entry.branch === selected.branch &&
			entry.main === selected.main &&
			!entry.unavailable;
		const entry = entries.find(matches);
		if (!entry) badGit();
		const current = await checkoutRepo(git, repo.common, entry);
		await status(git, current.root, entry);
		// The status scan can take time. Recheck membership and both Git directories afterward.
		const latest = await registry(git, folder);
		if (!sameRepository(latest.repo, repo)) badGit();
		const stillRegistered = latest.entries.find(matches);
		if (!stillRegistered) badGit();
		const verified = await checkoutRepo(git, repo.common, stillRegistered);
		if (verified.gitDir !== current.gitDir) badGit();
		return verified.root;
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "The checkout changed or is unavailable. Refresh worktrees and try again.");
	}
}

function matchesReview(entry: Registration, expected: Omit<Checkout, "status">) {
	return (
		!entry.unavailable &&
		entry.folder === expected.folder &&
		entry.branch === expected.branch &&
		entry.head === expected.head &&
		entry.main === expected.main &&
		entry.locked === expected.locked
	);
}

async function reviewRepo(git: Git, common: FolderPath, entry: Registration) {
	const repo = await checkoutRepo(git, common, entry);
	const [ref, oid] = await Promise.all([
		git.run(repo.root, ["symbolic-ref", "--quiet", "HEAD"], MAX_PATH),
		git.run(repo.root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], MAX_PATH),
	]);
	if (entry.branch ? ref.code !== 0 || ref.output !== `refs/heads/${entry.branch}\n` : ref.code !== 1 || ref.output)
		badGit();
	if (/^0+$/.test(entry.head) ? oid.code !== 1 || oid.output : oid.code !== 0 || oid.output !== `${entry.head}\n`)
		badGit();
	return repo;
}

async function reviewStatus(git: Git, cwd: FolderPath) {
	const overrides = await filterOverrides(git, cwd);
	const output = await git.read(cwd, [
		...overrides,
		"status",
		"--porcelain=v1",
		"-z",
		"--ignored=matching",
		"--untracked-files=all",
		"--no-renames",
		"--ignore-submodules=dirty",
	]);
	const facts = { tracked: false, untracked: false, ignored: false };
	if (!output) return facts;
	if (!output.endsWith("\0")) badGit();
	for (const record of output.slice(0, -1).split("\0")) {
		if (record.length < 4 || record[2] !== " " || record.includes("\uFFFD")) badGit();
		const xy = record.slice(0, 2);
		if (xy === "??") facts.untracked = true;
		else if (xy === "!!") facts.ignored = true;
		else if (/^(?: [AMTD]|[MTA][ MTD]|D |DD|AU|UD|UA|DU|AA|UU)$/.test(xy)) facts.tracked = true;
		else badGit();
	}
	return facts;
}

async function reviewIntegration(
	git: Git,
	cwd: FolderPath,
	entry: Registration,
	main: Registration,
): Promise<"contained" | "not-contained" | "unknown"> {
	if (entry.main || !entry.branch || !main.branch || /^0+$/.test(entry.head) || /^0+$/.test(main.head))
		return "unknown";
	const shallow = () => git.read(cwd, ["rev-parse", "--is-shallow-repository"], 16);
	const before = await shallow();
	if (before === "true\n") return "unknown";
	if (before !== "false\n") badGit();
	const { code, output } = await git.run(cwd, ["merge-base", "--is-ancestor", entry.head, main.head], MAX_PATH);
	if (output || (code !== 0 && code !== 1) || (await shallow()) !== before) badGit();
	return code === 0 ? "contained" : "not-contained";
}

export async function reviewCheckout(
	env: ExecutionEnv,
	folder: string,
	selected: Checkout,
	ctx: Context,
): Promise<{
	tracked: boolean;
	untracked: boolean;
	ignored: boolean;
	integration: "contained" | "not-contained" | "unknown";
	mainHead: string;
}> {
	try {
		if (selected.status === "unavailable") badGit();
		const git = gitFor(env, ctx);
		async function snapshot() {
			const { repo, entries } = await registry(git, folder);
			const entry = entries.find((row) => matchesReview(row, selected));
			const main = entries[0];
			if (!entry || !main) badGit();
			const checkout = await reviewRepo(git, repo.common, entry);
			const primary = entry === main ? checkout : await reviewRepo(git, repo.common, main);
			return { repo, entry, checkout, main, primary };
		}
		const { repo, entry, checkout, main, primary } = await snapshot();
		const facts = await reviewStatus(git, checkout.root);
		const integration = await reviewIntegration(git, checkout.root, entry, main);
		const latest = await snapshot();
		if (
			!sameRepository(latest.repo, repo) ||
			!sameRepository(latest.checkout, checkout) ||
			!sameRepository(latest.primary, primary) ||
			!matchesReview(latest.main, main)
		)
			badGit();
		return { ...facts, integration, mainHead: /^0+$/.test(main.head) ? "" : main.head };
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "The checkout changed or is unavailable. Refresh worktrees and try again.");
	}
}

class RemovalRefusal extends Error {}

async function removalConfig(git: Git, cwd: FolderPath) {
	// Don't let a worktree-specific config or include change the meaning of Git's final cleanliness check.
	const keys = await configRecords(git, cwd, [
		"--local",
		"--no-includes",
		"--name-only",
		"--get-regexp",
		"^(core\\.worktree|include\\.path|includeif\\..*\\.path)$",
	]);
	const booleans = await configRecords(git, cwd, [
		"--local",
		"--no-includes",
		"--type=bool",
		"--get-regexp",
		"^(core\\.sparsecheckout|extensions\\.worktreeconfig)$",
	]);
	if (keys.length || booleans.some((entry) => !entry.endsWith("\nfalse")))
		throw new RemovalRefusal("This repository uses Git settings that are not supported for worktree removal.");
	return [
		...(await filterOverrides(git, cwd)),
		"-c",
		"core.fileMode=true",
		"-c",
		"core.ignoreStat=false",
		"-c",
		"core.trustctime=true",
		"-c",
		"core.checkStat=default",
		"-c",
		"core.untrackedCache=false",
		"-c",
		"status.showUntrackedFiles=all",
	];
}

async function checkRemovalIndex(git: Git, cwd: FolderPath) {
	const output = await git.read(cwd, ["ls-files", "-v", "--stage", "-z"], 2 * 1024 * 1024);
	if (!output) return;
	if (!output.endsWith("\0")) badGit();
	// Only ordinary stage-zero files, executable files and symlinks. Reject gitlinks and
	// skip-worktree or assume-unchanged entries even if Git's status says the checkout is clean.
	const ordinary = /^H (?:100644|100755|120000) [a-f0-9]{40}(?:[a-f0-9]{24})? 0\t[^\uFFFD]+$/;
	const entries = output.slice(0, -1).split("\0");
	if (entries.some((record) => !ordinary.test(record)))
		throw new RemovalRefusal("The checkout has submodules or index entries that cannot be checked safely.");
}

const GIT_IN_PROGRESS = new Set([
	"index.lock",
	"MERGE_HEAD",
	"CHERRY_PICK_HEAD",
	"REVERT_HEAD",
	"rebase-apply",
	"rebase-merge",
	"sequencer",
	"BISECT_START",
]);

export async function removeCheckout(
	env: ExecutionEnv,
	folder: string,
	expected: Listing["checkouts"][number],
	beforeRemove: () => Promise<void>,
	ctx: Context,
): Promise<void> {
	const git = gitFor(env, ctx);
	async function snapshot() {
		const project = await git.place(folder);
		const { repo, entries } = await registry(git, project);
		const entry = entries.find((row) => matchesReview(row, expected));
		if (!entry) badGit();
		const checkout = await reviewRepo(git, repo.common, entry);
		const target = checkout.root;
		if (
			[project, fullPath(folder), repo.common, repo.gitDir, checkout.gitDir].some(
				(path) => pathBelow(target, path) !== undefined,
			) ||
			entries.some(
				(other) =>
					other !== entry &&
					(pathBelow(target, other.folder) !== undefined || pathBelow(other.folder, target) !== undefined),
			)
		)
			throw new RemovalRefusal("The checkout overlaps the project, Git's own files or another checkout.");
		return { project, repo, checkout };
	}

	let current: Awaited<ReturnType<typeof snapshot>>;
	let overrides: string[];
	try {
		if (expected.main || expected.locked || !expected.branch || /^0+$/.test(expected.head))
			throw new RemovalRefusal("Only unlocked linked checkouts on a named branch can be removed.");
		if (expected.status !== "clean")
			throw new RemovalRefusal("The checkout must be clean and available before it can be removed.");
		current = await snapshot();
		const cwd = current.checkout.root;
		overrides = await removalConfig(git, cwd);
		await checkRemovalIndex(git, cwd);
		if (
			await git.read(cwd, [
				...overrides,
				"status",
				"--porcelain=v1",
				"-z",
				"--ignored=matching",
				"--untracked-files=all",
				"--no-renames",
			])
		)
			throw new RemovalRefusal("The checkout contains tracked changes, untracked files or ignored files.");
		const admin = await env.listDir(current.checkout.gitDir, git.ctx);
		if (!admin.ok) badGit();
		if (admin.value.some(({ name }) => GIT_IN_PROGRESS.has(name)))
			throw new RemovalRefusal("Finish or abort the Git operation in the checkout before removing it.");
		const latest = await snapshot();
		if (
			latest.project !== current.project ||
			!sameRepository(latest.repo, current.repo) ||
			!sameRepository(latest.checkout, current.checkout)
		)
			badGit();
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		throw invalid(
			"args",
			error instanceof RemovalRefusal ? error.message : "The checkout changed or is unavailable. Refresh worktrees.",
		);
	}

	await beforeRemove();
	git.ctx.abortSignal?.throwIfAborted();
	try {
		await git.read(current.repo.root, [...overrides, "worktree", "remove", "--", current.checkout.root]);
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "Git could not confirm removal. Refresh worktrees before retrying.");
	}
}

type Base = { ref: string; head: string };
type Ref = Base & { type: string; symbolic: boolean };
const MAX_REFS = 1024;
const HEADS = "refs/heads/";
const REMOTES = "refs/remotes/";

async function refs(git: Git, cwd: FolderPath): Promise<Ref[]> {
	const output = await git.read(cwd, [
		"for-each-ref",
		"--count=1025",
		"--format=%(refname)%00%(objecttype)%00%(objectname)%00%(symref)",
		HEADS,
		REMOTES,
	]);
	if (!output) return [];
	if (!output.endsWith("\n")) badGit();
	const lines = output.slice(0, -1).split("\n");
	if (lines.length > MAX_REFS) badGit();
	const seen = new Set<string>();
	return lines.map((line) => {
		const [ref, type, head, symref, ...extra] = line.split("\0");
		if (
			!ref ||
			ref.length > MAX_LABEL ||
			!type?.match(/^(commit|tree|blob|tag)$/) ||
			!head?.match(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/) ||
			symref === undefined ||
			extra.length ||
			seen.has(ref)
		)
			badGit();
		if (ref.startsWith(REMOTES)) branchName(HEADS + ref.slice(REMOTES.length));
		else branchName(ref);
		seen.add(ref);
		return { ref, head, type, symbolic: Boolean(symref) };
	});
}

async function creationRepo(git: Git, folder: string) {
	const { repo, entries } = await registry(git, folder);
	const main = entries[0];
	if (!main || main.unavailable) badGit();
	const primary = main.folder === repo.root ? repo : await checkoutRepo(git, repo.common, main);
	return { repo, entries, repository: primary.root };
}

export async function branchOptions(
	env: ExecutionEnv,
	folder: string,
	ctx: Context,
): Promise<{ repository: string; bases: Base[] }> {
	try {
		const git = gitFor(env, ctx);
		const { repo, entries, repository } = await creationRepo(git, folder);
		const current = entries.find((entry) => entry.folder === repo.root)?.branch;
		const bases = (await refs(git, repo.root))
			.filter(({ type, symbolic }) => type === "commit" && !symbolic)
			.map(({ ref, head }) => ({ ref, head }));
		const index = current ? bases.findIndex(({ ref }) => ref === HEADS + current) : -1;
		if (index > 0) bases.unshift(bases.splice(index, 1)[0]!);
		return { repository, bases };
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "Git branches could not be listed for the project folder.");
	}
}

class CreationRefusal extends Error {}

async function checkoutConfig(git: Git, repo: Repository, head: string) {
	// A linked checkout could activate a conditional include or use different worktree configuration.
	// Read the repository settings without following include directives.
	const blockedKeys = await configRecords(git, repo.root, [
		"--local",
		"--no-includes",
		"--name-only",
		"--get-regexp",
		"^(core\\.worktree|include\\.path|includeif\\..*\\.path)$",
	]);
	const booleans = await configRecords(git, repo.root, [
		"--local",
		"--no-includes",
		"--type=bool",
		"--get-regexp",
		"^(core\\.(bare|sparsecheckout)|extensions\\.worktreeconfig)$",
	]);
	if (blockedKeys.length || booleans.some((entry) => !entry.endsWith("\nfalse")))
		throw new CreationRefusal("This repository uses Git settings that are not supported for worktree creation.");
	const requiredArgs = ["--type=bool", "--get-regexp", "^filter\\..+\\.required$"];
	const required = new Set<string>();
	for (const entry of [
		...(await configRecords(git, repo.root, ["--local", "--no-includes", ...requiredArgs])),
		...(await configRecords(git, repo.root, ["--includes", ...requiredArgs], true)),
	]) {
		const [name, value, ...extra] = entry.split("\n");
		if (name === undefined || (value !== "true" && value !== "false") || extra.length) badGit();
		if (value === "true") required.add(filterDriver(name));
	}
	const overrides = await filterOverrides(git, repo.root, required);
	if (required.size) await rejectRequiredFilters(git, repo, head, required);
	// Git cannot find any hooks below a regular file, and this path is absolute on the selected machine.
	const hooks = await git.env.joinPath([repo.common, "HEAD"], git.ctx);
	if (!hooks.ok || !isFullPath(hooks.value)) badGit();
	const info = await git.env.fileInfo(hooks.value, git.ctx);
	if (!info.ok || info.value.kind !== "file") badGit();
	return [...overrides, "-c", `core.hooksPath=${hooks.value}`];
}

async function rejectRequiredFilters(git: Git, repo: Repository, head: string, required: Set<string>) {
	const tree = await git.read(repo.root, ["ls-tree", "-r", "--full-tree", "-z", head], 2 * 1024 * 1024);
	if (!tree) return;
	if (!tree.endsWith("\0")) badGit();
	const paths: string[] = [];
	let bytes = 0;
	const scan = async () => {
		if (!paths.length) return;
		const output = await git.read(
			repo.root,
			[
				`--git-dir=${repo.gitDir}`,
				`--work-tree=${repo.root}`,
				"check-attr",
				`--source=${head}`,
				"-z",
				"filter",
				"--",
				...paths,
			],
			MAX_OUTPUT,
			true,
		);
		if (!output.endsWith("\0")) badGit();
		const fields = output.slice(0, -1).split("\0");
		if (fields.length !== paths.length * 3) badGit();
		for (const [i, path] of paths.entries()) {
			const driver = fields[i * 3 + 2]!;
			if (fields[i * 3] !== path || fields[i * 3 + 1] !== "filter" || driver.includes("\uFFFD")) badGit();
			if (required.has(driver)) throw new CreationRefusal("The selected base requires a Git content filter.");
		}
		paths.length = 0;
		bytes = 0;
	};
	for (const record of tree.slice(0, -1).split("\0")) {
		const tab = record.indexOf("\t");
		if (
			tab < 0 ||
			!/^(?:100(?:644|755) blob|120000 blob|160000 commit) [a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(record.slice(0, tab))
		)
			badGit();
		if (!record.startsWith("100")) continue;
		const path = record.slice(tab + 1);
		if (!path || path.includes("\uFFFD")) badGit();
		const size = Buffer.byteLength(path) + 1;
		if (size > 8 * 1024) badGit();
		if (bytes + size > 8 * 1024) await scan();
		paths.push(path);
		bytes += size;
	}
	await scan();
}

function checkSelection(entries: Registration[], options: Ref[], branch: string, base: Base) {
	if (entries.length >= MAX_CHECKOUTS)
		throw new CreationRefusal("This repository has too many worktrees to add another here.");
	const fold = (name: string) => name.normalize("NFC").toUpperCase();
	const wanted = fold(branch);
	const existing = [
		...entries.map((entry) => entry.branch),
		...options.filter(({ ref }) => ref.startsWith(HEADS)).map(({ ref }) => ref.slice(HEADS.length)),
	];
	if (
		existing.some((name) => {
			const other = fold(name);
			return other === wanted || other.startsWith(`${wanted}/`) || wanted.startsWith(`${other}/`);
		})
	)
		throw new CreationRefusal("The new branch conflicts with an existing branch.");
	if (
		!options.some(
			({ ref, head, type, symbolic }) => ref === base.ref && head === base.head && type === "commit" && !symbolic,
		)
	)
		throw new CreationRefusal("The selected base changed or is unavailable. Refresh worktrees.");
}

export async function addCheckout(
	env: ExecutionEnv,
	folder: string,
	input: { repository: string; branch: string; base: Base },
	reserve: () => Promise<string>,
	ctx: Context,
): Promise<Checkout> {
	const git = gitFor(env, ctx);
	const { branch, base } = input;
	let repo: Repository;
	let overrides: string[];
	try {
		const first = await creationRepo(git, folder);
		repo = first.repo;
		if (first.repository !== input.repository)
			throw new CreationRefusal("The project repository changed. Refresh worktrees.");
		try {
			if (branch.startsWith("-") || branchName(HEADS + branch) !== branch) badGit();
			const checked = await git.read(repo.root, ["check-ref-format", "--branch", branch], MAX_PATH);
			if (checked !== `${branch}\n`) badGit();
		} catch {
			git.ctx.abortSignal?.throwIfAborted();
			throw new CreationRefusal("The new branch name is not valid.");
		}
		checkSelection(first.entries, await refs(git, repo.root), branch, base);
		overrides = await checkoutConfig(git, repo, base.head);
		const latest = await creationRepo(git, folder);
		if (latest.repository !== first.repository || !sameRepository(repo, latest.repo))
			throw new CreationRefusal("The project repository changed. Refresh worktrees.");
		checkSelection(latest.entries, await refs(git, repo.root), branch, base);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		throw invalid(
			"args",
			error instanceof CreationRefusal ? error.message : "Git could not validate the new worktree.",
		);
	}
	const target = await reserve();
	try {
		git.ctx.abortSignal?.throwIfAborted();
		if (target.length > MAX_LABEL || fullPath(target) !== target) badGit();
		await git.read(repo.root, [
			...overrides,
			"-c",
			"submodule.recurse=false",
			"-c",
			"maintenance.auto=false",
			"-c",
			"gc.auto=0",
			"-c",
			"core.protectHFS=true",
			"-c",
			"core.protectNTFS=true",
			"worktree",
			"add",
			"--quiet",
			"--no-guess-remote",
			"--no-track",
			"-b",
			branch,
			"--",
			target,
			base.head,
		]);
		const latest = await registry(git, folder);
		if (!sameRepository(latest.repo, repo)) badGit();
		const entry = latest.entries.find(({ folder }) => folder === target);
		if (!entry || entry.main || entry.branch !== branch || entry.head !== base.head) badGit();
		const current = await checkoutRepo(git, repo.common, entry);
		const { unavailable: _unavailable, ...checkout } = entry;
		return { ...checkout, status: await status(git, current.root, entry) };
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", "Git could not confirm creation of the new checkout. Refresh worktrees before retrying.");
	}
}

function sameRepository(a: Repository, b: Repository) {
	return a.root === b.root && a.common === b.common && a.gitDir === b.gitDir;
}
