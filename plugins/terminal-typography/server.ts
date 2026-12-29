// roam-test: keeps no state
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { FontFamily, FontSize, Ligatures } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [FontFamily, FontSize, Ligatures]);
});
