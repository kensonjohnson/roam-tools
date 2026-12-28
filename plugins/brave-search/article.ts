import { Worker } from "node:worker_threads";
import { MARKDOWN_LIMIT, type PageResult, TITLE_LIMIT } from "./contract.ts";
import { destination, failure, type Get, get, RequestError, requireSuccess } from "./network.ts";

// Parsing HTML is synchronous and can be expensive even for a small response. A disposable
// worker lets the same deadline cover DNS, redirects, download, DOM parsing and conversion.
async function extract(file: string, html: string, url: string, signal: AbortSignal): Promise<PageResult> {
	signal.throwIfAborted();
	const worker = new Worker(file, {
		workerData: { html, url, titleLimit: TITLE_LIMIT, markdownLimit: MARKDOWN_LIMIT },
		env: {},
		execArgv: [],
		resourceLimits: { maxOldGenerationSizeMb: 128 },
	});
	try {
		return await new Promise<PageResult>((resolve, reject) => {
			const stop = () => reject(new RequestError("unreadable"));
			signal.addEventListener("abort", stop, { once: true });
			worker.once("message", (result) => resolve(result));
			worker.once("error", stop);
			worker.once("exit", () => {
				signal.removeEventListener("abort", stop);
				stop();
			});
		});
	} finally {
		await worker.terminate();
	}
}

// Bound concurrent downloads and parser threads across callers, not just within one search.
let activePages = 0;
export async function readPage(
	raw: string,
	file: string,
	parent?: AbortSignal,
	request: Get = get,
): Promise<PageResult> {
	if (activePages >= 4) return { kind: "error", code: "busy" };
	activePages++;
	const timeout = AbortSignal.timeout(15000);
	const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
	try {
		let url = destination(raw);
		for (let hops = 0; ; hops++) {
			signal.throwIfAborted();
			const { status, location, type, body } = await request(
				url,
				{ Accept: "text/html, application/xhtml+xml" },
				signal,
			);
			if ([301, 302, 303, 307, 308].includes(status) && location) {
				if (hops >= 4) throw new RequestError("redirect_limit");
				url = destination(location, url);
				continue;
			}
			requireSuccess(status);
			if (type && type !== "text/html" && type !== "application/xhtml+xml")
				throw new RequestError("unsupported_content");
			return await extract(file, body, url.href, signal);
		}
	} catch (error) {
		return failure(error, signal);
	} finally {
		activePages--;
	}
}
