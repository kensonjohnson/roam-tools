import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Dashboard, Guidance, Mode } from "./contract.ts";
import { manage, report } from "./dashboard.ts";
import { gortex } from "./plugin.ts";

const Posture = gortex.thingValue(Guidance, "mode", { version: 1, schema: Mode, empty: "deny" });
export default defineFacet((host) => {
	host.serve(
		Dashboard,
		() => ({
			report: ({ folder }, ctx) => report(folder, ctx.abortSignal),
			manage: (change, ctx) => manage(change, ctx.abortSignal),
		}),
		{ admit: admitOwner, untraced: true },
	);
	thingServer(host, Guidance, {
		values: [Posture],
		implement: ({ self, thing }) => {
			const saved = Posture.at(self, thing);
			return {
				mode: () => saved.value,
				setMode: async (mode, ctx) => {
					await saved.update(() => mode, ctx);
					return null;
				},
			};
		},
	});
});
