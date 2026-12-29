import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { arr, bool, checkValue, map, nul, obj, opt, type Schema, type Static, union } from "@earendil-works/pi-roam/v1";
import { type Change, Count, Label, Path, type Report, Tool } from "./contract.ts";

const open = { open: true };
const Repos = arr(
	obj({ name: Label, path: Path, indexed: bool(), stale: bool(), last_indexed: opt(union([Label, nul()])) }, open),
	{ max: 512 },
);
const Status = obj(
	{
		version: Label,
		ready: bool(),
		uptime_seconds: Count,
		runtime: obj({ rss: Count }, open),
		sessions: Count,
		binary_stale: opt(bool()),
		tracked_repos: opt(union([arr(obj({ path: Path, files: Count, nodes: Count, edges: Count }, open)), nul()])),
	},
	open,
);
const Savings = obj(
	{
		buckets: arr(
			obj(
				{
					label: Label,
					tokens_saved: Count,
					tokens_returned: Count,
					calls_counted: Count,
					per_tool: opt(union([arr(Tool, { max: 512 }), nul()])),
				},
				open,
			),
			{ max: 3 },
		),
		per_repo: opt(union([map(obj({ tokens_saved: Count }, open)), nul()])),
	},
	open,
);

// Never run the dashboard CLI in a conversation's checkout or relay its raw stderr to the page.
const execute = promisify(execFile);
async function run(args: string[], signal: AbortSignal | undefined, timeout = 8000) {
	const { stdout } = await execute("gortex", args, {
		cwd: homedir(),
		signal,
		timeout,
		maxBuffer: 2 * 1024 * 1024,
		windowsHide: true,
	});
	return stdout;
}
async function read<S extends Schema>(schema: S, args: string[], signal: AbortSignal | undefined) {
	const data: unknown = JSON.parse(await run(args, signal));
	if (checkValue(schema, data)) throw new Error("Unexpected Gortex report");
	return data as Static<S>;
}
function repos(signal: AbortSignal | undefined) {
	return read(Repos, ["repos", "--json"], signal);
}
async function gitRoot(path: string) {
	if (!isAbsolute(path) || path === dirname(path) || path === homedir() || resolve(path) !== path) return false;
	try {
		const git = await stat(join(path, ".git"));
		return (git.isFile() || git.isDirectory()) && (await realpath(path)) === path;
	} catch {
		return false;
	}
}
export async function report(folder: string | null, signal?: AbortSignal): Promise<Report> {
	const [version, status, rows, savings] = await Promise.all([
		run(["version"], signal).catch(() => ""),
		read(Status, ["daemon", "status", "--format", "json"], signal).catch(() => null),
		repos(signal).catch(() => null),
		read(Savings, ["savings", "--json", "--verbose"], signal).catch(() => null),
	]);
	const graphs = new Map(status?.tracked_repos?.map((r) => [r.path, r]));
	const current = folder
		? rows
				?.filter((r) => folder === r.path || folder.startsWith(r.path + sep))
				.sort((a, b) => b.path.length - a.path.length)[0]
		: undefined;
	return {
		installed: /^gortex (v[\w.+-]{1,100})/m.exec(version)?.[1] ?? null,
		daemon: status && {
			version: status.version,
			ready: status.ready,
			uptime: status.uptime_seconds,
			rss: status.runtime.rss,
			sessions: status.sessions,
			stale: status.binary_stale ?? false,
		},
		current: current?.path ?? null,
		trackable: Boolean(folder && rows && !current && (await gitRoot(folder))),
		repos:
			rows?.map(({ name, path, indexed, stale, last_indexed }) => {
				const g = graphs.get(path);
				const byRepo = savings?.per_repo;
				return {
					name,
					path,
					indexed,
					stale,
					last: last_indexed ?? null,
					graph: g ? { files: g.files, nodes: g.nodes, edges: g.edges } : null,
					saved: byRepo && Object.hasOwn(byRepo, name) ? (byRepo[name]?.tokens_saved ?? null) : null,
				};
			}) ?? null,
		periods:
			savings?.buckets.map(({ label, tokens_saved, tokens_returned, calls_counted, per_tool }) => ({
				label,
				tokens_saved,
				tokens_returned,
				calls_counted,
				per_tool: per_tool ?? [],
			})) ?? null,
	};
}

export async function manage(
	{ action, path }: Change,
	signal?: AbortSignal,
): Promise<"invalid" | "submitted" | "failed"> {
	try {
		if (!isAbsolute(path) || resolve(path) !== path || /[\p{Cc}\p{Cf}]/u.test(path)) return "invalid";
		const tracked = (await repos(signal)).some((r) => r.path === path);
		if (action === "track") {
			if (tracked || !(await gitRoot(path))) return "invalid";
			await run(["track", "--", path], signal, 60000);
		} else {
			if (!tracked) return "invalid";
			if (action === "untrack") await run(["untrack", "--confirm", "--", path], signal, 60000);
			else {
				const raw = await run(
					[
						"call",
						"workspace_admin",
						"--index",
						path,
						"--format",
						"json",
						"--json",
						JSON.stringify({ operation: "reindex", arguments: { path } }),
					],
					signal,
					60000,
				);
				const result = JSON.parse(raw);
				if (!result || result.error || result.isError || result.ok === false) return "failed";
			}
		}
		return "submitted";
	} catch {
		return "failed";
	}
}
