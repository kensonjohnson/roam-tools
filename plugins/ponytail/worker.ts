import { defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { section } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Ponytail } from "./contract.ts";
import { guidance } from "./guidance.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, Ponytail, (things) => {
		const held = things.at(-1);
		if (!held) return {};
		return {
			prompt: [
				section("ponytail", () => {
					if (held.ref.state.value.kind !== "live") return;
					const use = withTicks(held.ref, "use");
					return use && guidance(use.mode.value);
				}),
			],
		};
	});
});
