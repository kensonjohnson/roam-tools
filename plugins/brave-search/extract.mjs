// Plain ESM entry point: runs in its own Node thread, not a Roam facet or a browser.
import { parentPort, workerData } from "node:worker_threads";
import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";
import Turndown from "turndown";
import gfm from "turndown-plugin-gfm";

/** @type {{html:string,url:string,titleLimit:number,markdownLimit:number}} */
const { html, url, titleLimit, markdownLimit } = workerData;
// No runScripts or resources. Don't forward parser diagnostics or page text to the server log.
const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
const doc = dom.window.document;
const converter = new Turndown({ headingStyle: "atx", codeBlockStyle: "fenced" });
converter.use(gfm.gfm);
for (const el of doc.querySelectorAll("script,style,noscript,iframe,object,embed,form,img")) el.remove();
converter.addRule("emptyLinks", {
	filter: (node) => node.nodeName === "A" && !node.textContent?.trim(),
	replacement: () => "",
});

/** @param {HTMLElement} node */
function convert(node) {
	for (const link of node.querySelectorAll("a[href]")) {
		const to = URL.parse(link.getAttribute("href") ?? "", url);
		if (to && ["https:", "http:"].includes(to.protocol)) link.setAttribute("href", to.href);
		else link.removeAttribute("href");
	}
	return converter.turndown(node).trim();
}

/** @returns {import("./contract.ts").PageResult} */
function read() {
	const title = doc.title.trim();
	let heading = title;
	let markdown = "";
	try {
		// Readability mutates its document. Keep the original for a small or unconventional page.
		const article = new Readability(/** @type {Document} */ (doc.cloneNode(true)), {
			serializer: (node) => /** @type {HTMLElement} */ (node),
			maxElemsToParse: 15000,
		}).parse();
		if (article?.content && (article.length ?? 0) >= 100) {
			markdown = convert(article.content);
			heading = article.title?.trim() || title;
		}
	} catch {
		/* The fallback still has the untouched document. */
	}
	if (!markdown) {
		for (const el of doc.querySelectorAll("nav,header,footer,aside")) el.remove();
		const main = doc.querySelector('main,article,[role="main"],.content,#content');
		markdown = convert(main instanceof dom.window.HTMLElement ? main : doc.body);
	}
	if (!markdown) return { kind: "error", code: "unreadable" };
	return {
		kind: "article",
		url,
		title: heading.slice(0, titleLimit),
		markdown: markdown.slice(0, markdownLimit),
		truncated: heading.length > titleLimit || markdown.length > markdownLimit,
	};
}
try {
	parentPort?.postMessage(read());
} finally {
	dom.window.close();
}
