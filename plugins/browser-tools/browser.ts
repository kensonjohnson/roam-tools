import { randomUUID } from "node:crypto";
import type { BrowserContext, chromium, Dialog, Page } from "playwright";
import { Downloads } from "./artifacts.ts";
import type { Command, Decision, Result, Status } from "./contract.ts";
import { Tab } from "./page.ts";
import { acquire } from "./profiles.ts";

export const IDLE_MS = 15 * 60 * 1000;

type Failure = Extract<Result, { kind: "error" }>;
const error = (code: Failure["code"]): Failure => ({ kind: "error", code });
type Lease = Awaited<ReturnType<typeof acquire>>;
export type Launch = (directory: string, visible: boolean, downloads?: boolean) => Promise<BrowserContext>;

export function launchWith(engine: Pick<typeof chromium, "launchPersistentContext">): Launch {
	return async (directory, visible, downloads = false) => {
		// Inspector modes can override launch settings or expose browser activity.
		if (process.env.PWDEBUG || process.env.npm_config_pwdebug || process.env.npm_package_config_pwdebug)
			throw new Error("Disable Playwright debugging");
		return engine.launchPersistentContext(directory, {
			headless: !visible,
			acceptDownloads: !visible && downloads,
			timeout: 15000,
			chromiumSandbox: true,
			serviceWorkers: "block",
			handleSIGINT: false,
			handleSIGTERM: false,
			handleSIGHUP: false,
			viewport: visible ? null : { width: 1280, height: 800 },
		});
	};
}

// One live context per (Thing, session). No implicit current tab or URL-based targeting.
export class Browser {
	private status: Status = { phase: "idle", id: randomUUID() };
	private lease?: Lease;
	private context?: BrowserContext;
	private readonly tabs = new Map<string, Tab>();
	private pending?: { dialog: Dialog; result: Extract<Result, { kind: "dialog" }> };
	private wake?: (value: Result) => void;
	private running?: Promise<Result>;
	private interrupted?: Promise<Result>;
	private readonly ended = new AbortController();
	private get closing() {
		return this.ended.signal.aborted;
	}
	private timer?: ReturnType<typeof setTimeout>;
	private downloads = new Downloads(false);
	private readonly uploads: string;
	private readonly root: string;
	private readonly scope: string;
	private readonly launch: Launch;
	private readonly publish: (status: Status) => void;
	constructor(root: string, scope: string, launch: Launch, publish: (status: Status) => void, uploads: string) {
		this.uploads = uploads;
		this.root = root;
		this.scope = scope;
		this.launch = launch;
		this.publish = publish;
	}

	private set(phase: Status["phase"], profile = this.status.profile) {
		this.status = { phase, id: randomUUID(), ...(profile && phase !== "idle" ? { profile } : {}) };
		if (!this.closing) this.publish(this.status);
	}
	private summary(): Result {
		const { phase, id } = this.status;
		return {
			kind: "status",
			phase,
			...(phase === "headless" ? { session: id } : {}),
			tabs: phase === "headless" ? [...this.tabs.keys()] : [],
		};
	}
	private watch(page: Page) {
		if (this.tabs.size >= 8) {
			void page.close().catch(() => {});
			return;
		}
		const tab = new Tab(page);
		this.tabs.set(tab.id, tab);
		page.once("close", () => {
			tab.diagnostics.stop();
			this.tabs.delete(tab.id);
			if (this.pending?.result.tab === tab.id) this.pending = undefined;
		});
		page.on("dialog", (dialog) => {
			if (this.pending || this.status.phase !== "headless" || !this.tabs.has(tab.id)) {
				void dialog.dismiss().catch(() => {});
				return;
			}
			const result = { kind: "dialog", tab: tab.id, id: randomUUID(), type: dialog.type() } as const;
			this.pending = { dialog, result };
			this.wake?.(result);
		});
	}
	private clearTabs() {
		this.downloads.stop();
		for (const tab of this.tabs.values()) tab.diagnostics.stop();
		this.tabs.clear();
	}
	private async closeContext() {
		const context = this.context;
		this.context = undefined;
		this.pending = undefined;
		this.interrupted = undefined;
		this.clearTabs();
		if (!context) return;
		const browser = context.browser();
		if (!browser?.isConnected()) throw new Error("Unverified disconnect");
		// A persistent context can finish closing before Playwright delivers the browser disconnect.
		const disconnected = Promise.withResolvers<void>();
		const onDisconnect = () => disconnected.resolve();
		browser.once("disconnected", onDisconnect);
		const deadline = Promise.withResolvers<never>();
		const timer = setTimeout(() => deadline.reject(new Error("Close timed out")), 8000);
		try {
			await Promise.race([Promise.all([context.close(), disconnected.promise]), deadline.promise]);
		} finally {
			clearTimeout(timer);
			browser.off("disconnected", onDisconnect);
		}
		if (browser.isConnected()) throw new Error("Unverified closure");
	}
	private async stop(): Promise<Result> {
		if (this.status.phase === "failed") return error("close_unverified");
		// Never give a named profile back to automation after an interrupted manual step.
		const quarantine = this.status.phase === "manual" && this.status.profile !== undefined;
		this.set("busy");
		try {
			await this.closeContext();
			if (!quarantine) await this.lease?.release();
			this.lease = undefined;
			this.set("idle");
			return this.summary();
		} catch {
			this.set("failed");
			return error("close_unverified");
		}
	}
	private async start(profile: string | undefined, signal: AbortSignal, downloads = false): Promise<Result> {
		if (this.status.phase === "failed") return error("close_unverified");
		if (this.status.phase !== "idle") return error("busy");
		try {
			this.lease = await acquire(this.root, this.scope, profile, signal);
		} catch {
			return error(signal.aborted ? "cancelled" : "profile_busy");
		}
		return this.restart(false, signal, profile, downloads);
	}
	private async restart(
		visible: boolean,
		signal: AbortSignal,
		profile = this.status.profile,
		downloads = false,
	): Promise<Result> {
		this.set("busy", profile);
		try {
			await this.closeContext();
		} catch {
			this.set("failed");
			return error("close_unverified");
		}
		if (signal.aborted || this.closing) {
			await this.stop();
			return error("cancelled");
		}
		try {
			this.context = await this.launch(this.lease!.path, visible, downloads);
		} catch {
			// Launch may have spawned Chromium. Keep the marker until a person verifies exit.
			this.lease = undefined;
			this.set("idle");
			return error("launch_failed");
		}
		const context = this.context;
		context.once("close", () => {
			if (this.context === context) {
				this.context = undefined;
				this.pending = undefined;
				this.interrupted = undefined;
				this.clearTabs();
				this.set("failed");
			}
		});
		if (signal.aborted || this.closing) {
			await this.stop();
			return error("cancelled");
		}
		if (!context.browser()?.isConnected()) {
			this.set("failed");
			return error("close_unverified");
		}
		if (visible) {
			this.set("manual");
			return this.summary();
		}
		const store = new Downloads(downloads);
		this.downloads = store;
		if (downloads)
			context.on("download", (download) => {
				const tab =
					this.context === context && this.status.phase === "headless"
						? Array.from(this.tabs.values()).find((t) => t.page === download.page())
						: undefined;
				void store.receive(download, tab?.id);
			});
		context.setDefaultTimeout(5000);
		await context.route("**/*", (route) =>
			/^https?:/.test(route.request().url()) ? route.continue() : route.abort(),
		);
		context.on("page", (page) => this.watch(page));
		for (const page of context.pages()) this.watch(page);
		if (!this.tabs.size) await context.newPage();
		if (this.context !== context) return error("close_unverified");
		if (signal.aborted || this.closing) {
			await this.stop();
			return error("cancelled");
		}
		this.set("headless");
		return this.summary();
	}
	async shutdown() {
		this.ended.abort();
		clearTimeout(this.timer);
		await this.running;
		if (this.status.phase !== "failed") await this.stop();
	}
	private async exclusive(signal: AbortSignal, work: () => Promise<Result>): Promise<Result> {
		if (this.closing || signal.aborted) return error("cancelled");
		if (this.running) return error("busy");
		clearTimeout(this.timer);
		this.running = Promise.resolve().then(async (): Promise<Result> => {
			if (this.closing || signal.aborted) return error("cancelled");
			try {
				const result = await work();
				if (!signal.aborted) return result;
			} catch (e) {
				if (this.status.phase === "busy") await this.stop();
				if (e instanceof Error && e.name === "TimeoutError") return { ...error("timeout"), mayHaveRun: true };
				return { ...error("operation_failed"), mayHaveRun: true };
			}
			return { ...error("cancelled"), mayHaveRun: true };
		});
		try {
			return await this.running;
		} finally {
			this.running = undefined;
			clearTimeout(this.timer);
			if (!this.closing && this.status.phase !== "idle" && this.status.phase !== "failed")
				this.timer = setTimeout(() => {
					void this.exclusive(this.ended.signal, () => this.stop());
				}, IDLE_MS).unref();
		}
	}
	decide(decision: Decision, signal: AbortSignal) {
		return this.exclusive(signal, async () => {
			const { phase, id } = this.status;
			if (id !== decision.id || phase === "idle") return error("stale_session");
			if (phase === "failed" && decision.action === "stop") {
				// Acknowledge the failure, but never unlock an unverified profile.
				this.lease = undefined;
				this.context = undefined;
				this.set("idle");
				return this.summary();
			}
			if (decision.action === "stop") return this.stop();
			if (phase === "pending") {
				if (decision.action === "open") return this.restart(true, signal);
				if (decision.action === "deny") {
					this.set("headless");
					return this.summary();
				}
			}
			if (decision.action === "resume" && phase === "manual") return this.restart(false, signal);
			return error("stale_session");
		});
	}
	async run(command: Command, signal: AbortSignal): Promise<Result> {
		if (command.tool === "session" && command.input.action === "status")
			return this.pending?.result ?? this.summary();
		if (this.status.phase === "manual" || this.status.phase === "pending") return error("paused");
		signal = AbortSignal.any([signal, this.ended.signal]);
		return this.exclusive(signal, async () => {
			if (command.tool === "session" && command.input.action === "start")
				return this.start(command.input.profile, signal, command.input.downloads);
			if (
				this.status.phase !== "headless" ||
				!("session" in command.input) ||
				this.status.id !== command.input.session
			)
				return error("stale_session");
			if (command.tool === "session" && command.input.action === "stop") return this.stop();
			if (command.tool === "dialog") {
				const pending = this.pending;
				if (!pending || pending.result.id !== command.input.id || pending.result.tab !== command.input.tab)
					return error("stale_dialog");
				this.pending = undefined;
				await pending.dialog[command.input.action]();
				const interrupted = this.interrupted;
				if (interrupted) return this.waitForPage(interrupted, signal);
				return this.summary();
			}
			if (this.pending) return this.pending.result;
			if (this.interrupted) return this.waitForPage(this.interrupted, signal);
			if (command.tool === "session") {
				const input = command.input;
				switch (input.action) {
					case "handoff":
						this.downloads.stop();
						for (const tab of this.tabs.values()) tab.diagnostics.stop();
						this.set("pending");
						return this.summary();
					case "new_tab": {
						if (this.tabs.size >= 8) return error("tab_limit");
						await this.context!.newPage();
						return this.summary();
					}
					case "close_tab":
					case "viewport": {
						const tab = this.tabs.get(input.tab);
						if (!tab) return error("stale_tab");
						if (input.action === "close_tab") await tab.page.close();
						else await tab.page.setViewportSize({ width: input.width, height: input.height });
						return this.summary();
					}
					default:
						return error("invalid_input");
				}
			}
			if (command.tool === "artifacts") return this.downloads.run(command.input, this.uploads, signal);
			const tab = this.tabs.get(command.input.tab);
			if (!tab) return error("stale_tab");
			if (command.tool === "diagnostics") return tab.diagnostics.run(command.input);
			return this.waitForPage(this.pageWork(command, tab), signal);
		});
	}
	// A modal may block Playwright until the next call. Never dispatch the original action twice.
	private async waitForPage(work: Promise<Result>, signal: AbortSignal): Promise<Result> {
		const wake = Promise.withResolvers<Result>();
		this.wake = wake.resolve;
		const cancel = () => wake.resolve({ ...error("cancelled"), mayHaveRun: true });
		signal.addEventListener("abort", cancel, { once: true });
		if (signal.aborted) cancel();
		if (this.pending) wake.resolve(this.pending.result);
		const timer = setTimeout(() => wake.resolve({ ...error("timeout"), mayHaveRun: true }), 20000);
		this.interrupted = undefined;
		try {
			const result = await Promise.race([wake.promise, work]);
			if (result.kind === "dialog") this.interrupted = work;
			if (result.kind === "error" && result.mayHaveRun) await this.stop();
			return result;
		} finally {
			clearTimeout(timer);
			this.wake = undefined;
			signal.removeEventListener("abort", cancel);
		}
	}
	private async pageWork(command: Command, tab: Tab): Promise<Result> {
		switch (command.tool) {
			case "navigate": {
				const url = URL.parse(command.input.url);
				if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
					return error("invalid_input");
				const response = await tab.page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 15000 });
				return { kind: "done", tab: tab.id, ...(response ? { status: response.status() } : {}) };
			}
			case "snapshot":
				return tab.snapshot();
			case "action":
				return tab.act(command.input);
			case "screenshot":
				return tab.screenshot();
			case "extract":
				return tab.extract();
			default:
				return error("invalid_input");
		}
	}
}
