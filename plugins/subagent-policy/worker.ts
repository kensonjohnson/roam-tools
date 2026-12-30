import { contribute, defineFacet, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { builtInKindOf, ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { CODEMODE_TOOL_NAME, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { type InterfaceHeld, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Policy } from "./contract.ts";
import { policy } from "./plugin.ts";
import { effective, selection } from "./policy.ts";

const codex = builtInKindOf("openai-codex")!;
export default defineFacet((host) => {
	contribute(host, policy.id("recommendations"), (self) => {
		const workspace = self.registry(WorkerRuntime).value.session;
		const catalog = self.get(SessionModels, { workspace, agents: "own" });
		let accounts: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(self, ModelProvider, (providers) => {
			accounts = providers.filter((p) => p.kind === codex.name && p.granted.has("use"));
			return {};
		});
		thingHarness(self, Policy, (things) => {
			if (!things.length) return {};
			return {
				prompt: [
					section("subagent_policy", async ({ agent }, ctx) => {
						if (
							!accounts.length ||
							!agent.tools.some((t) => t.name === CODEMODE_TOOL_NAME) ||
							!agent.callable.some((t) => t.name === "pi__subagents__tools__spawn")
						)
							return;
						try {
							const timeout = AbortSignal.timeout(1000);
							const signal = ctx.abortSignal ? AbortSignal.any([timeout, ctx.abortSignal]) : timeout;
							const rows = await catalog.list?.({ query: "OpenAI Codex" }, withAbortSignal(signal, ctx));
							if (!rows) return;
							const layers = things.flatMap(({ ref }) => {
								const use = ref.state.value.kind === "live" && withTicks(ref, "use");
								return use ? [use.overrides.value] : [];
							});
							if (!layers.length) return;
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
								effective(layers),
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
