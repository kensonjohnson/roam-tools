import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv, JsonObject } from "@earendil-works/pi-roam/v1/worker";
import type { MachineProcess, MachineProcessStarter } from "@earendil-works/pi-roam/v1/worker/environments";
import type { Mode } from "./contract.ts";

export const prefix = "mcp__gortex__";
const coding = new Map([
	["read", "Read"],
	["bash", "Bash"],
	["edit", "Edit"],
	["write", "Write"],
]);
// The Pi bridge needs selectors, not file bodies, patches, Code Mode source or unrelated plugin arguments.
export function toolEvent(name: string, args: JsonObject) {
	const graph = name.startsWith(prefix);
	const tool = graph ? name.slice(prefix.length) : coding.get(name);
	if (!tool) return;
	const input: JsonObject = {};
	if (graph) {
		for (const key of [
			"path",
			"file",
			"file_path",
			"query",
			"pattern",
			"symbol",
			"name",
			"repo",
			"project",
			"tool",
		]) {
			if (typeof args[key] === "string") input[key] = args[key];
		}
	} else if (tool === "Bash") {
		if (typeof args.command !== "string") return;
		input.command = args.command;
	} else {
		if (typeof args.path !== "string") return;
		input.file_path = args.path;
		if (tool === "Read")
			for (const key of ["offset", "limit"]) if (typeof args[key] === "number") input[key] = args[key];
	}
	return { event: "tool_call", tool_name: tool, tool_input: input, is_gortex_tool: graph } as const;
}

type Event = { event: "session_start" } | NonNullable<ReturnType<typeof toolEvent>>;
type Decision = { block?: boolean; reason?: string; additional_context?: string; orientation?: string };
const limit = 64 * 1024;
function parse(text: string): Decision {
	const data: unknown = JSON.parse(text);
	if (!data || typeof data !== "object" || Array.isArray(data)) return {};
	const decision: Decision = {};
	if ("block" in data && data.block === true) decision.block = true;
	for (const key of ["orientation", "reason", "additional_context"] as const) {
		const value = Object.getOwnPropertyDescriptor(data, key)?.value;
		if (typeof value === "string") decision[key] = value.slice(0, key === "orientation" ? 16000 : 2048);
	}
	return decision;
}

/** Run on the agent's machine, under its Work grant. Broken or cancelled hooks never block a tool. */
export async function invoke(
	starter: MachineProcessStarter,
	env: ExecutionEnv,
	mode: Mode,
	session: string,
	event: Event,
	ctx: Context,
): Promise<Decision> {
	let child: MachineProcess | undefined;
	const timeout = AbortSignal.timeout(5000);
	const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, timeout]) : timeout;
	const stop = () => child?.close();
	try {
		signal.throwIfAborted();
		const input = JSON.stringify({ ...event, cwd: env.cwd, session_id: session });
		if (Buffer.byteLength(input) > limit) return {};
		const argv = ["gortex", "hook", "--agent=pi"];
		if (mode !== "brief") argv.push(`--mode=${mode}`);
		const chunks: Uint8Array[] = [];
		let size = 0;
		child = await starter.start(
			env,
			{
				argv,
				onStdout: (bytes) => {
					size += bytes.length;
					if (size <= limit) chunks.push(bytes);
					else stop();
				},
			},
			withAbortSignal(signal, ctx),
		);
		signal.addEventListener("abort", stop, { once: true });
		if (signal.aborted || size > limit) stop();
		else {
			child.write(input);
			child.closeStdin();
		}
		const status = await child.exited;
		child = undefined;
		if (status !== 0 || signal.aborted || size > limit || size === 0) return {};
		return parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		return {};
	} finally {
		signal.removeEventListener("abort", stop);
		stop();
	}
}
