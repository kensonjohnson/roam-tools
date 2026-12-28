import { allow, BACKGROUND_CONTEXT, constant, defineFacet, deny, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { Codex, params, Quota, state, type Weekly } from "./contract.ts";
import { quotaPlugin } from "./plugin.ts";
import { fetchWeekly } from "./usage.ts";

// One poller per provider at its home, shared by all open session footers.
const Feed = quotaPlugin.local("feed", { version: 1, params, members: state });
const denied = deny("Codex quota requires Manage on the OpenAI Codex provider");
export default defineFacet((host) => {
	host.serve(
		Quota,
		(at, _principal, _admitted, self) => {
			const feed = self.get(Feed, at);
			return { weekly: feed.weekly };
		},
		{
			admit: ({ workspace, thing }, principal, self) => {
				if (principal.kind !== "person") return constant(denied);
				return self.derive([givesTo(self, workspace, callerOfPrincipal(principal))], ([answers]) => {
					const answer = Object.hasOwn(answers, thing) ? answers[thing] : undefined;
					return answer?.kind === Codex.name && answer.ticks.includes("manage") ? allow({}) : denied;
				});
			},
		},
	);
	host.serve(Feed, (at, self) => {
		const provider = self.get(Codex.contract, at);
		const weekly = self.writable<Weekly | null>(null);
		self.open(
			async () => {
				const controller = new AbortController();
				let timer: ReturnType<typeof setTimeout>;
				const refresh = async () => {
					let result: Weekly | null = null;
					try {
						const info = provider.info.value;
						if (info.method === "oauth" && info.status === "signedIn" && provider.authorize) {
							const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
							const { auth } = await provider.authorize({}, withAbortSignal(signal, BACKGROUND_CONTEXT));
							if (auth.apiKey) result = await fetchWeekly(auth.apiKey, signal);
						}
					} catch {
						/* No raw provider errors or credentials in the UI or logs. */
					}
					if (controller.signal.aborted) return;
					weekly.set(result);
					timer = setTimeout(refresh, 5 * 60000).unref();
				};
				void refresh();
				return () => {
					controller.abort();
					clearTimeout(timer);
				};
			},
			(stop) => stop(),
		);
		return { weekly: self.derive([weekly], ([value]) => value) };
	});
});
