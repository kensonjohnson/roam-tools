import { createRequire } from "node:module";
import { join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import { type Context, defineFacet, method, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { envPathsOn, OneThing, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { Browser, IDLE_MS, launchWith } from "./browser.ts";
import { BrowserKind, Command, Decision, Result, Status } from "./contract.ts";
import { browserPlugin } from "./plugin.ts";

// One server-side owner, shared by the session's agent and its human approval UI.
const Room = browserPlugin.local("room", {
	version: 3,
	params: { workspace: WorkspaceId, thing: ThingId },
	members: { status: Status, run: method(Command, Result), decide: method(Decision, Result) },
});
const denied = { kind: "error", code: "access_denied" } as const;
const signal = (ctx: Context) => ctx.abortSignal ?? new AbortController().signal;

// Earlier callers never request the new tools. Keep their result mappings exhaustive.
function v2Result(result: Result) {
	return result.kind === "artifacts" ? ({ kind: "error", code: "invalid_input" } as const) : result;
}
function originalResult(result: Result) {
	const old = v2Result(result);
	return old.kind === "diagnostics" ? ({ kind: "error", code: "invalid_input" } as const) : old;
}

export default defineFacet((host) => {
	host.serve(
		Room,
		({ workspace, thing }, self) => {
			if (!/^[a-zA-Z0-9_-]+$/.test(workspace)) throw new Error("Invalid session folder");
			const runtime = self.registry(ServerRuntime);
			const status = self.writable<Status>({ phase: "idle", id: "idle" });
			const browser = self.open(
				async () =>
					new Browser(
						join(runtime.value.stateDir, "kenson.browser"),
						`${workspace}:${thing}`,
						(path, visible, downloads) => {
							// Playwright locates its driver assets relative to its own installation, not the facet bundle.
							const { chromium } = createRequire(pluginFile("plugin.json"))(
								"playwright",
							) as typeof import("playwright");
							return launchWith(chromium)(path, visible, downloads);
						},
						(value) => status.set(value),
						join(envPathsOn(process.platform, {}, runtime.value.home).uploads, workspace),
					),
				(opened) => opened.shutdown(),
			);
			return {
				status: self.derive([status], ([value]) => value),
				run: (input, ctx) => browser.value.run(input, signal(ctx)),
				decide: (input, ctx) => browser.value.decide(input, signal(ctx)),
			};
		},
		{ linger: IDLE_MS },
	);
	thingServer(host, BrowserKind, {
		accepts: {
			1: { methods: { run: { args: (input) => input, result: originalResult } } },
			2: { methods: { run: { args: (input) => input, result: v2Result } } },
		},
		implement: ({ workspace, thing, caller, self }) => {
			const room = self.get(Room, { workspace, thing });
			const device = self.get(OneThing, { kind: ThisDevice.name });
			const things = self.get(Things, {});
			const allowed = async (ctx: Context) => {
				const id = device.thing.value;
				return id !== "" && machineAvailable(caller, await machineAnswer(things, workspace, id, caller, ctx));
			};
			return {
				status: () => room.status,
				run: async (input, ctx) =>
					caller.kind === "agent" && caller.session === workspace && (await allowed(ctx))
						? room.run(input, ctx)
						: denied,
				decide: async (input, ctx) =>
					caller.kind === "person" && (await allowed(ctx))
						? originalResult(await room.decide(input, ctx))
						: denied,
			};
		},
	});
});
