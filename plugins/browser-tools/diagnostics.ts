import type { Static } from "@earendil-works/pi-roam/v1";
import type { ConsoleMessage, Page, Request, Response } from "playwright";
import type { DiagnosticEntry, Diagnostics, Result } from "./contract.ts";

// Best effort only. Message text and URL paths are separately opt-in.
function preview(value: string) {
	if (value.length > 320) return "[too long]";
	if (
		/authorization|bearer|cookie|password|passwd|secret|token|api[-_ ]?key|session[-_ ]?id|:\/\/|[?#]|[\w-]{32}/i.test(
			value,
		)
	)
		return "[redacted]";
	return value;
}

export class Capture {
	private readonly page: Page;
	private active = false;
	private messages = false;
	private paths = false;
	private seq = 0;
	private cleared = 0;
	private events: DiagnosticEntry[] = [];
	private requests = new WeakMap<Request, { id: number; start: number }>();

	constructor(page: Page) {
		this.page = page;
	}

	private record(event: DiagnosticEntry) {
		this.events.push(event);
		if (this.events.length > 100) this.events.shift();
	}

	private log(level: string, text?: string) {
		this.record({
			kind: "console",
			seq: ++this.seq,
			at: Date.now(),
			level,
			...(text === undefined ? {} : { message: preview(text) }),
		});
	}
	private console = (event: ConsoleMessage) => this.log(event.type(), this.messages ? event.text() : undefined);
	private error = (event: Error) =>
		this.log("pageerror", this.messages && typeof event?.message === "string" ? event.message : undefined);

	private request = (req: Request) => {
		if (!/^https?:/.test(req.url())) return;
		this.requests.set(req, { id: this.seq + 1, start: performance.now() });
		this.network(req, "pending");
	};
	private response = (res: Response) => this.network(res.request(), "response", res.status());
	private failed = (req: Request) => this.network(req, "failed");
	private network(req: Request, outcome: "pending" | "response" | "failed", status?: number) {
		// Ignore completions from before start/clear, including those on an already open page.
		const request = this.requests.get(req);
		if (request === undefined) return;
		const parsed = URL.parse(req.url());
		if (!parsed) return;
		const method = req.method();
		const path = this.paths ? `/${preview(parsed.pathname.slice(1))}` : "";
		const url = parsed.origin + path;
		this.record({
			kind: "network",
			seq: ++this.seq,
			at: Date.now(),
			request: request.id,
			outcome,
			method: /^(GET|POST|HEAD|OPTIONS|PUT|PATCH|DELETE|CONNECT|TRACE)$/.test(method) ? method : "OTHER",
			resource: req.resourceType(),
			url: url.length > 320 ? "[too long]" : url,
			...(status === undefined ? {} : { status }),
			...(outcome !== "pending" ? { elapsedMs: Math.round(performance.now() - request.start) } : {}),
		});
	}

	private clear() {
		this.events = [];
		this.requests = new WeakMap();
		this.cleared = this.seq;
	}
	stop() {
		if (!this.active) return;
		this.page.off("console", this.console);
		this.page.off("pageerror", this.error);
		this.page.off("request", this.request);
		this.page.off("response", this.response);
		this.page.off("requestfailed", this.failed);
		this.active = this.messages = this.paths = false;
		this.clear();
	}

	run(input: Static<typeof Diagnostics>): Result {
		if (input.action === "stop" || input.action === "start") this.stop();
		if (input.action === "start") {
			this.active = true;
			this.messages = input.messages ?? false;
			this.paths = input.paths ?? false;
			this.page.on("console", this.console);
			this.page.on("pageerror", this.error);
			this.page.on("request", this.request);
			this.page.on("response", this.response);
			this.page.on("requestfailed", this.failed);
		}
		if (input.action === "clear") this.clear();
		const after = input.action === "read" ? (input.after ?? this.cleared) : this.seq;
		if (after > this.seq) return { kind: "error", code: "invalid_input" };
		// Return the newest complete records. Bound serialized bytes even for escaped text.
		let bytes = 0;
		const events: DiagnosticEntry[] = [];
		for (let i = this.events.length - 1; i >= 0; i--) {
			const entry = this.events[i]!;
			if (entry.seq <= after) break;
			bytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
			if (bytes > 15500) break;
			events.push(entry);
		}
		return {
			kind: "diagnostics",
			active: this.active,
			messages: this.messages,
			paths: this.paths,
			events: events.reverse(),
			next: this.seq,
			truncated: this.seq - after > events.length,
		};
	}
}
