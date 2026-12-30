import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Overrides, Policy } from "./contract.ts";
import { policy } from "./plugin.ts";

const Fields = policy.thingValue(Policy, "fields", { version: 1, schema: Overrides, empty: {} });
export default defineFacet((host) => {
	thingServer(host, Policy, {
		values: [Fields],
		implement: ({ self, thing }) => {
			const saved = Fields.at(self, thing);
			return {
				overrides: () => saved.value,
				set: (change, ctx) =>
					saved.update((current) => {
						const row = current[change.task] ?? {};
						if ("family" in change) {
							if (change.family === null) delete row.family;
							else row.family = change.family;
						} else if (change.thinking === null) delete row.thinking;
						else row.thinking = change.thinking;
						if (row.family || row.thinking) current[change.task] = row;
						else delete current[change.task];
						return current;
					}, ctx),
			};
		},
	});
});
