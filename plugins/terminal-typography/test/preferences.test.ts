import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { FontFamily, FontSize, Ligatures } from "../plugin.ts";

it("accepts one bounded family name, whole pixel sizes and boolean ligatures", () => {
	assert.equal(checkValue(FontFamily.schema, "JetBrains Mono"), undefined);
	for (const invalid of ["", "x".repeat(101), "a,b", 'a"; color: red; }', "a\nb", "a\\b"]) {
		assert.notEqual(checkValue(FontFamily.schema, invalid), undefined);
	}
	for (const invalid of [9, 33, 12.5, "16px"]) assert.notEqual(checkValue(FontSize.schema, invalid), undefined);
	assert.notEqual(checkValue(Ligatures.schema, "false"), undefined);
});
