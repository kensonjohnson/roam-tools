import { randomUUID } from "node:crypto";
import { link, mkdir, open, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { Download } from "playwright";
import { type ArtifactItem, type Artifacts, MAX_FILES, type Result } from "./contract.ts";

const FILE_BYTES = 8 * 1024 * 1024;
const CHUNK_BYTES = 48 * 1024;
type File = { item: ArtifactItem; data?: Buffer; pending?: Download };

// One store per headless context. Only completed, bounded buffers can be read or published.
export class Downloads {
	private enabled: boolean;
	private files = new Map<string, File>();
	private rejected = 0;
	private cleanupWarning = false;
	constructor(enabled: boolean) {
		this.enabled = enabled;
	}

	private cancel(download: Download) {
		void download.cancel().catch(() => {
			this.cleanupWarning = true;
		});
	}
	private async remove(download: Download) {
		try {
			await download.delete();
		} catch {
			this.cleanupWarning = true;
		}
	}
	async receive(download: Download, tab: string | undefined) {
		if (!this.enabled || !tab || this.files.size >= MAX_FILES) {
			this.rejected++;
			this.cancel(download);
			return this.remove(download);
		}
		const id = randomUUID();
		const item: ArtifactItem = { id, tab, state: "pending" };
		const file: File = { item, pending: download };
		this.files.set(id, file);
		const timer = setTimeout(() => {
			item.state = "timeout";
			this.cancel(download);
		}, 60000).unref();
		try {
			// Chromium stages a native download first. Neither a site filename nor a URL is a local path.
			const stream = await download.createReadStream();
			const chunks: Buffer[] = [];
			let bytes = 0;
			for await (const chunk of stream) {
				if (!this.files.has(id) || item.state !== "pending") return;
				bytes += chunk.length;
				if (bytes > FILE_BYTES) {
					item.state = "too_large";
					return;
				}
				chunks.push(chunk);
			}
			if (!this.files.has(id) || item.state !== "pending") return;
			file.data = Buffer.concat(chunks, bytes);
			item.bytes = bytes;
			item.state = "ready";
		} catch {
			if (item.state === "pending") item.state = "failed";
		} finally {
			clearTimeout(timer);
			delete file.pending;
			await this.remove(download);
		}
	}
	stop() {
		this.enabled = false;
		for (const file of this.files.values()) if (file.pending) this.cancel(file.pending);
		this.files.clear();
	}

	private async save(folder: string, item: ArtifactItem, data: Buffer, signal: AbortSignal) {
		// The server supplies the session's Roam uploads folder. Refuse redirected destinations.
		signal.throwIfAborted();
		await mkdir(folder, { recursive: true, mode: 0o700 });
		if ((await realpath(folder)) !== folder) throw new Error("Unsafe uploads directory");
		const path = join(folder, `${item.id}-download.bin`);
		if (path.length > 4096) throw new Error("Path too long");
		const staging = join(folder, `.${randomUUID()}.part`);
		const handle = await open(staging, "wx", 0o600);
		try {
			try {
				await handle.writeFile(data, { signal });
			} finally {
				await handle.close();
			}
			signal.throwIfAborted();
			if (!this.files.has(item.id)) throw new Error("Closed browser");
			await link(staging, path); // Publish the complete file atomically, never replace an existing name.
			item.saved = path;
		} finally {
			await unlink(staging).catch(() => {
				this.cleanupWarning = true;
			});
		}
	}

	async run(input: Static<typeof Artifacts>, folder: string, signal: AbortSignal): Promise<Result> {
		const invalid = { kind: "error", code: "invalid_input" } as const;
		let chunk: Extract<Result, { kind: "artifacts" }>["chunk"];
		if (input.action !== "list") {
			const file = this.files.get(input.id);
			if (!file) return invalid;
			if (input.action === "delete") {
				this.files.delete(input.id);
				if (file.pending) this.cancel(file.pending);
			} else if (!file.data) return invalid;
			else if (input.action === "read") {
				const offset = input.offset ?? 0;
				if (offset > file.data.length) return invalid;
				const next = Math.min(file.data.length, offset + CHUNK_BYTES);
				chunk = { base64: file.data.toString("base64", offset, next), next, truncated: next < file.data.length };
			} else if (input.action === "save" && !file.item.saved) await this.save(folder, file.item, file.data, signal);
		}
		return {
			kind: "artifacts",
			enabled: this.enabled,
			items: Array.from(this.files.values(), ({ item }) => ({ ...item })),
			rejected: this.rejected,
			cleanupWarning: this.cleanupWarning,
			...(chunk && { chunk }),
		};
	}
}
