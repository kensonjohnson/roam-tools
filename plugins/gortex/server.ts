import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Guidance, Mode } from "./contract.ts";
import { gortex } from "./plugin.ts";

const Posture = gortex.thingValue(Guidance, "mode", { version: 1, schema: Mode, empty: "deny" });
export default defineFacet((host) => {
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
