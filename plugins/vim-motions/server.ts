import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { VimEnabled } from "./plugin.ts";
export default defineFacet((_host, facet) => {
	facet.contribute(Preferences, [VimEnabled]);
});
