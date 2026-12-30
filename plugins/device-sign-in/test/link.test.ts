import assert from "node:assert/strict";
import { it } from "node:test";
import { devicePath } from "../src/link.ts";

it("accepts only the canonical HTTPS device link for this exact origin", () => {
	const origin = "https://roam.example:8443";
	const path = "/_pi-roam/sign-in/link/";
	const token = "00000000-0000-7000-8000-000000000000.ABCDEFGHIJKLMNOPQRSTUQ";
	const target = `${path}#${token}`;
	const valid = origin + target;
	assert.equal(devicePath(` ${valid}\n`, origin), target);
	assert.equal(devicePath(`http://roam.example${target}`, "http://roam.example"), undefined);
	for (const bad of [
		target,
		`https://roam.example${target}`,
		`https://elsewhere.example${target}`,
		`https://user@roam.example:8443${target}`,
		valid.replace("/link/", "/owner/"),
		valid.replace(path, "/_pi-roam/invite/"),
		valid.replace(path, `/a/..${path}`),
		valid.replace("#", "?other=1#"),
		valid.replace("#", ""),
		valid.replace(".ABC", "%2EABC"),
		valid.replace("00000000", "person"),
		valid.slice(0, -1),
		`${valid}#`,
		`${valid}?x`,
		valid.replace(".ABC", ".AB/"),
	])
		assert.equal(devicePath(bad, origin), undefined);
});
