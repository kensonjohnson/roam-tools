import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { deviceSignIn } from "./plugin.ts";
import { signedOut } from "./signed-out.generated.ts";

export default defineFacet((host) => {
	contribute(host, deviceSignIn.id("home-screen"), (self) => {
		self.contribute(PageHeadScripts, { when: "signedOut", source: signedOut });
	});
});
