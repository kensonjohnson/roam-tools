import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Mode, Ponytail } from "./contract.ts";
import { ponytail } from "./plugin.ts";

const Level = ponytail.thingValue(Ponytail, "mode", { version: 1, schema: Mode, empty: "full" });
export default defineFacet((host) => {
	thingServer(host, Ponytail, {
		values: [Level],
		implement: ({ self, thing }) => {
			const saved = Level.at(self, thing);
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
