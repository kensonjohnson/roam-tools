import assert from "node:assert/strict";
import { it } from "node:test";
import { normal } from "../motions.ts";
import { Vim } from "../vim.ts";

function run(input: string, keys: string, pos = 0) {
	const vim = new Vim();
	const s = Array.from(input);
	vim.key(s, pos, "Escape");
	for (const key of keys) {
		const r = vim.key(s, pos, key);
		if (!r) continue;

		if (typeof r === "string") throw new Error(r);
		if (r.edit) {
			const { start, end, text } = r.edit;
			assert.ok(start >= 0 && end >= start && end <= s.length);
			s.splice(start, end - start, ...text);
		}
		pos = vim.mode === "INSERT" ? r.cursor : normal(s, r.cursor);
		assert.ok(pos >= 0 && pos <= s.length);
	}
	return { text: s.join(""), pos, mode: vim.mode };
}
it("moves between words, punctuation, logical lines and empty lines", () => {
	const text = "  one two\n\nthree!\nlast";
	for (const [keys, pos] of [
		["^", 2],
		["$0", 0],
		["^e", 4],
		["2w", 6],
		["$b", 6],
		["ggjj", 13],
		["Gk$", 16],
		["3gg", 11],
		["2G", 10],
		["gg2l3h", 1],
		["G", 18],
		["G2b", 11],
	] as const)
		assert.equal(run(text, keys).pos, pos, keys);
});
it("multiplies counts and composes motions with operators", () => {
	assert.equal(run("a b c d e f g", "2d3w").text, "g");
	assert.equal(run("one two\nthree", "wdw").text, "one \nthree");
	assert.equal(run("one two\nthree", "d2w").text, "\nthree");
	assert.deepEqual(run("one two", "cw"), { text: " two", pos: 0, mode: "INSERT" });
	assert.equal(run("one\ntwo\nthree", "2dd").text, "three");
	assert.equal(run("one\ntwo\nthree", "Gdk").text, "one");
	assert.equal(run("one", "dj").text, "one");
	assert.equal(run("one", "2r!").text, "!!e");
	assert.equal(run("one", "2x").text, "e");
	assert.equal(run("one", "xP").text, "one");
	assert.equal(run("one\ntwo", "yyp").text, "one\none\ntwo");
	assert.equal(run("one two", "yiw$p").text, "one twoone");
});
it("handles inner and around objects, nesting, escaped quotes and missing pairs", () => {
	assert.equal(run("one two", "wdaw").text, "one");
	assert.equal(run("one two", "diw").text, " two");
	assert.deepEqual(run("f((hi))", "ci(", 3), { text: "f(())", pos: 3, mode: "INSERT" });
	assert.equal(run("x [one] y", "da]", 4).text, "x  y");
	assert.equal(run('x "hi\\" there"', 'di"', 5).text, 'x ""');
	assert.equal(run("(one", "di(", 2).text, "(one");
});
it("finds in both directions, stops at line boundaries and repeats a search", () => {
	assert.equal(run("a.b.c.d", "2f.;,").pos, 3);
	assert.equal(run("a.b.c.d", "t.;").pos, 2);
	assert.equal(run("a.b.c.d", "$F.").pos, 5);
	assert.equal(run("a.b.c.d", "$T.").pos, 6);
	assert.equal(run("one.t", "dt.").text, ".t");
	assert.equal(run("abc\n.", "df.").text, "abc\n.");
});
it("uses inclusive visual selections and never treats a mention as plain text", () => {
	assert.equal(run("one two", "ved").text, " two");
	assert.equal(run("one two", "$vbd").text, "one ");
	assert.equal(run("one\ntwo\nthree", "Vjd").text, "three");
	assert.equal(run("one two", "wviwc").mode, "INSERT");
	for (const keys of ["dd", "d$", "v$d", "llx", "llra", "yyp"])
		assert.equal(run("a \ufffc b", keys).text, "a \ufffc b");
});
it("enters Insert at the requested position, including new lines", () => {
	for (const [key, pos] of [
		["i", 2],
		["a", 3],
		["I", 1],
		["A", 4],
		["o", 5],
		["O", 0],
	] as const) {
		const r = run(" abc\ndef", key, 2);
		assert.equal(r.mode, "INSERT");
		assert.equal(r.pos, pos);
	}
});
it("deletes through the line end with D, preserving newlines and the register", () => {
	const s = "stay tail\nnext\nlast";
	assert.equal(run(s, "wD").text, "stay \nnext\nlast");
	assert.equal(run(s, "wDp").text, s);
	assert.equal(run(s, "w2D").text, "stay \nlast");
	assert.equal(run(s, "$D").text, "stay tai\nnext\nlast");
	assert.equal(run("\ntext", "D").text, "\ntext");
	assert.equal(run("text \ufffc", "D").text, "text \ufffc");
	assert.equal(run("a b", "f ").pos, 1);
});
it("recognizes Space w only as a standalone Normal command", () => {
	const v = new Vim();
	const press = (key: string) => v.key(["x", " ", "y"], 0, key);
	press(" ");
	assert.notEqual(press("w"), "send");
	press("Escape");
	press(" ");
	assert.equal(v.pending, "Space");
	assert.equal(press("Enter"), undefined);
	press(" ");
	press("Escape");
	assert.notEqual(press("w"), "send");
	press("v");
	press(" ");
	assert.notEqual(press("w"), "send");
	press("Escape");
	press(" ");
	assert.equal(press("w"), "send");
	assert.equal(v.mode, "INSERT");
});
it("submits on a standalone Normal Enter and starts the next draft in Insert", () => {
	const v = new Vim();
	const s = ["a"];
	const press = (key: string) => v.key(s, 0, key);
	assert.equal(press("Enter"), undefined);
	press("Escape");
	press("d");
	assert.equal(press("Enter"), undefined);
	press("v");
	assert.equal(press("Enter"), undefined);
	press("Escape");
	assert.equal(press("Enter"), "send");
	assert.equal(v.mode, "INSERT");
});
