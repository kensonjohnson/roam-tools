import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { readPage } from "../article.ts";
import { MARKDOWN_LIMIT, PageResult } from "../contract.ts";

const file = fileURLToPath(new URL("../extract.mjs", import.meta.url));
const source = "https://news.example.org/start";
function article(body: string) {
	return readPage(source, file, undefined, async () => ({ status: 200, body }));
}

it("returns the final URL and readable Markdown without running scripts or sending credentials", async () => {
	const text = "These are notes from a synthetic weather station. Measurements were recorded in the morning. ".repeat(
		8,
	);
	const body = `<title>Weather report</title><nav>Menu</nav><article><h2>Conditions</h2><p>${text}</p>
 <p><strong>Rain</strong> — <a href="details">Forecast</a></p>
 <script>document.body.textContent='executed'</script></article><footer>Legal</footer>`;
	const headers: string[][] = [];
	const result = await readPage(source, file, undefined, async (url, sent) => {
		headers.push(Object.keys(sent));
		return url.href === source
			? { status: 302, body: "", location: "/today/story" }
			: { status: 200, body, type: "text/html" };
	});
	assert.deepEqual(headers, [["Accept"], ["Accept"]]);
	assert.equal(checkValue(PageResult, result), undefined);
	assert.equal(result.kind, "article");
	assert.equal(result.title, "Weather report");
	assert.equal(result.url, "https://news.example.org/today/story");
	assert.match(result.markdown, /\*\*Rain\*\*/);
	assert.ok(result.markdown.includes("[Forecast](https://news.example.org/today/details)"));
	assert.doesNotMatch(result.markdown, /Menu|Legal|executed/);
	assert.equal(result.truncated, false);
});
it("falls back to the main element for short pages and rejects empty ones", async () => {
	const result = await article(
		'<title>Notes</title><nav>noise</nav><main><h2>Brief</h2><p>See <a href="javascript:alert(1)">note</a>.</p></main><div>unrelated</div>',
	);
	assert.deepEqual(result, {
		kind: "article",
		url: source,
		title: "Notes",
		markdown: "## Brief\n\nSee note.",
		truncated: false,
	});
	assert.deepEqual(await article("<script>throw new Error()</script>"), { kind: "error", code: "unreadable" });
});
it("bounds the returned Markdown", async () => {
	const result = await article(`<article><p>${"wind ".repeat(7000)}</p></article>`);
	assert.equal(result.kind, "article");
	assert.equal(result.markdown.length, MARKDOWN_LIMIT);
	assert.equal(result.truncated, true);
});
