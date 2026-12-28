import { randomUUID } from "node:crypto";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { Page } from "playwright";
import type { Action, Result } from "./contract.ts";
import { Capture } from "./diagnostics.ts";

type Snapshot = Extract<Result, { kind: "snapshot" }>;
type Node = {
	role: string;
	name?: string;
	text?: string;
	ref?: string;
	url?: string;
	disabled?: boolean;
	checked?: boolean | string;
	selected?: boolean;
	children?: (Node | string)[];
};
type Target = { ref: string; role: string; name: string; url?: string };
const stale = { kind: "error", code: "stale_ref" } as const;
const invalid = { kind: "error", code: "invalid_input" } as const;

// Never forward the raw AI tree. Playwright includes filled values (including passwords) and link URLs there.
function describe(nodes: (Node | string)[], targets: Map<string, Target>): Snapshot {
	const records: Snapshot["records"] = [];
	const pending = nodes.slice(0, 2000).reverse();
	let truncated = nodes.length > pending.length,
		bytes = 0,
		visited = 0;
	while (pending.length) {
		const node = pending.pop()!;
		if (++visited > 2000 || records.length >= 100) {
			truncated = true;
			break;
		}
		const item: Node = typeof node === "string" ? { role: "text", text: node } : node;
		if (item.children && !["textbox", "searchbox", "combobox", "spinbutton"].includes(item.role)) {
			const n = Math.min(2000 - pending.length, item.children.length);
			if (n < item.children.length) truncated = true;
			for (let i = n - 1; i >= 0; i--) pending.push(item.children[i]!);
		}
		if (item.role === "generic" && !item.name) continue;
		const name =
			item.name ?? (["text", "paragraph", "heading", "listitem"].includes(item.role) ? (item.text ?? "") : "");
		const row: Snapshot["records"][number] = { role: item.role.slice(0, 60), name: name.slice(0, 240) };
		if (name.length > 240 || item.role.length > 60) truncated = true;
		else if (item.ref && (item.url?.length ?? 0) <= 4096) {
			row.ref = randomUUID();
		}
		for (const key of ["disabled", "checked", "selected"] as const) {
			const value = item[key];
			if (typeof value === "boolean") row[key] = value;
		}
		bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
		if (bytes > 11900) {
			truncated = true;
			break;
		}
		if (row.ref && item.ref)
			targets.set(row.ref, {
				ref: item.ref,
				role: item.role,
				name: item.name ?? "",
				...(item.url === undefined ? {} : { url: item.url }),
			});
		records.push(row);
	}
	return { kind: "snapshot", records, truncated };
}

export class Tab {
	readonly page: Page;
	readonly diagnostics: Capture;
	readonly id = randomUUID();
	private refs = new Map<string, Target>();
	constructor(page: Page) {
		this.page = page;
		this.diagnostics = new Capture(page);
		const invalidate = () => {
			this.refs = new Map();
		};
		page.on("framenavigated", invalidate);
		page.on("framedetached", invalidate);
	}
	async snapshot(): Promise<Result> {
		const refs = new Map<string, Target>();
		this.refs = refs;
		const tree = await this.page.ariaSnapshotJSON({ mode: "ai", timeout: 5000 });
		if (refs !== this.refs) return stale;
		return describe(tree as Node[], refs);
	}
	async act(input: Static<typeof Action>): Promise<Result> {
		const { action, value, ref } = input;
		const target = this.refs.get(ref);
		if (!target) return stale;
		if ((action === "fill" || action === "select" || action === "press") && value === undefined) return invalid;
		// A locator-scoped AI snapshot would invalidate every sibling. Refresh the page and
		// validate the original identity before pinning the element for a single dispatch.
		const current = new Map<string, Target>();
		describe((await this.page.ariaSnapshotJSON({ mode: "ai", timeout: 5000 })) as Node[], current);
		const match = Array.from(current.values()).find((item) => item.ref === target.ref);
		if (
			this.refs.get(ref) !== target ||
			!match ||
			match.role !== target.role ||
			match.name !== target.name ||
			match.url !== target.url
		)
			return stale;
		const element = await this.page
			.getByRef(target.ref)
			.elementHandle({ timeout: 1500 })
			.catch(() => null);
		if (!element) return stale;
		try {
			if (
				await element.evaluate((el) =>
					el.matches(
						'input[type="password" i],input[type="file" i],[autocomplete*="password" i],[autocomplete="one-time-code" i]',
					),
				)
			)
				return invalid;
			if (this.refs.get(ref) !== target) return stale;
			switch (action) {
				case "click":
					await element.click();
					break;
				case "fill":
					await element.fill(value!);
					break;
				case "press":
					await element.press(value!);
					break;
				case "select":
					await element.selectOption(value!);
					break;
				case "scroll":
					await element.scrollIntoViewIfNeeded();
					break;
				case "wait":
					await element.waitForElementState("visible");
					break;
			}
			return { kind: "done", tab: this.id };
		} finally {
			await element.dispose().catch(() => {});
		}
	}
	async screenshot(): Promise<Result> {
		const data = await this.page.screenshot({
			type: "png",
			timeout: 8000,
			mask: this.page.frames().map((frame) => frame.locator("input,textarea,[contenteditable]")),
		});
		if (data.length > 1050000) return { kind: "error", code: "too_large" };
		return { kind: "image", type: "image", mimeType: "image/png", data: data.toString("base64") };
	}
	async extract(): Promise<Result> {
		const body = await this.page.locator("body").evaluate((el) => (el as HTMLElement).innerText.slice(0, 16001));
		return { kind: "text", text: body.slice(0, 16000), truncated: body.length > 16000 };
	}
}
