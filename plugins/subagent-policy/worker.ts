import { contribute, defineFacet, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { builtInKindOf, ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { CODEMODE_TOOL_NAME, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { policy } from "./plugin.ts";
import { selection } from "./policy.ts";

const codex = builtInKindOf("openai-codex")!;
export default defineFacet((host) => {
	contribute(host, policy.id("recommendations"), (self) => {
		const workspace = self.registry(WorkerRuntime).value.session;
		const catalog = self.get(SessionModels, { workspace, agents: "own" });
		thingHarness(self, ModelProvider, (providers) => {
			const accounts = providers.filter((p) => p.kind === codex.name && p.granted.has("use"));
			if (!accounts.length) return {};
			return {
				prompt: [
					section("subagent_policy", async ({ agent }, ctx) => {
						if (
							!agent.tools.some((t) => t.name === CODEMODE_TOOL_NAME) ||
							!agent.callable.some((t) => t.name === "pi__subagents__tools__spawn")
						)
							return;
						try {
							const timeout = AbortSignal.timeout(1000);
							const signal = ctx.abortSignal ? AbortSignal.any([timeout, ctx.abortSignal]) : timeout;
							const rows = await catalog.list?.({ query: "OpenAI Codex" }, withAbortSignal(signal, ctx));
							if (!rows) return;
							return selection(
								rows.filter((row) =>
									accounts.some(
										({ ref, thing }) =>
											thing === row.provider &&
											ref.state.value.kind === "live" &&
											ref.granted.has("use") &&
											ref.info.value.status === "signedIn",
									),
								),
							);
						} catch {
							// Advisory only. A catalog outage must not stop a model request.
							return undefined;
						}
					}),
				],
			};
		});
	});
});
