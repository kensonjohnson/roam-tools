import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { FileInfo, Request, Result } from "./contract.ts";
import { record, SlackError, slack } from "./transport.ts";

export function safeLink(raw: unknown, external = false) {
	if (typeof raw !== "string" || raw.length > 1024) return;
	const url = URL.parse(raw);
	if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return;
	if (external) return raw;
	if ((url.hostname === "slack.com" || url.hostname.endsWith(".slack.com")) && url.hostname !== "files.slack.com")
		return url.origin + url.pathname;
}
export function fileInfo(raw: unknown): FileInfo {
	if (!record(raw) || typeof raw.id !== "string" || !/^F[A-Z0-9]{1,31}$/.test(raw.id))
		throw new SlackError("bad_response");
	const external = raw.mode === "external" || raw.is_external === true || raw.filetype === "remote";
	const info: FileInfo = { id: raw.id, external, truncated: false };
	for (const field of ["name", "title", "mimetype"] as const) {
		const value = raw[field];
		if (typeof value === "string") {
			info[field] = value.slice(0, 256);
			info.truncated ||= value.length > 256;
		}
	}
	if (typeof raw.size === "number" && Number.isSafeInteger(raw.size) && raw.size >= 0) info.size = raw.size;
	const permalink = safeLink(raw.permalink);
	if (permalink) info.permalink = permalink;
	const link = external && safeLink(raw.external_url, true);
	if (link) info.externalUrl = link;
	return info;
}
export async function readFile(
	input: Extract<Request, { kind: "file" | "download" }>,
	team: string,
	access: string,
	signal?: AbortSignal,
	canSave?: () => Promise<boolean>,
): Promise<Result> {
	const { file: raw } = await slack("files.info", new URLSearchParams({ file: input.fileId }), signal, access);
	if (!record(raw) || raw.id !== input.fileId) throw new SlackError("bad_response");
	const file = fileInfo(raw);
	if (input.kind === "file") return { kind: "file", team, file };
	if (file.external) throw new SlackError("external_file");
	const source = raw.url_private_download || raw.url_private;
	const url = typeof source === "string" ? URL.parse(source) : null;
	if (url?.protocol !== "https:" || url.origin !== "https://files.slack.com" || url.username || url.password)
		throw new SlackError("untrusted_url");
	const path = input.outputPath;
	if (!isAbsolute(path) || path.includes("\0")) throw new SlackError("write_failed");
	if (!canSave || !(await canSave())) throw new SlackError("access_denied");
	const limit = 1024 ** 3;
	if (file.size !== undefined && file.size > limit) throw new SlackError("too_large");
	const timeout = AbortSignal.timeout(120000);
	const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
	const stage = join(dirname(path), `.slack-${randomUUID()}.part`);
	let bytes = 0;
	let written = false;
	let problem: SlackError | undefined;
	try {
		const handle = await fs.open(stage, "wx", 0o600);
		written = true;
		try {
			const response = await fetch(url, {
				headers: { Authorization: `Bearer ${access}` },
				redirect: "manual",
				signal: stop,
			}).catch(() => {
				throw new SlackError("network");
			});
			if (response.status !== 200 || !response.body) {
				await response.body?.cancel();
				throw new SlackError(
					response.status === 429
						? "rate_limited"
						: response.status >= 300 && response.status < 400
							? "untrusted_url"
							: "slack_error",
				);
			}
			for await (const chunk of response.body) {
				bytes += chunk.byteLength;
				if (bytes > limit) throw new SlackError("too_large");
				await handle.writeFile(chunk);
			}
			if (file.size !== undefined && file.size !== bytes) throw new SlackError("bad_response");
		} finally {
			await handle.close();
		}
		if (!(await canSave())) throw new SlackError("access_denied");
		stop.throwIfAborted();
		// Publish only a complete file; link refuses any existing destination, including symlinks.
		await fs.link(stage, path);
	} catch (error) {
		if (signal?.aborted) problem = new SlackError("cancelled");
		else if (timeout.aborted) problem = new SlackError("timeout");
		else if (error instanceof SlackError) problem = error;
		else problem = new SlackError(record(error) && error.code === "EEXIST" ? "file_exists" : "write_failed");
	}
	// A leftover staging file does not undo publication or replace the original error.
	let cleanupWarning = false;
	if (written) {
		try {
			await fs.unlink(stage);
		} catch (error) {
			cleanupWarning = !record(error) || error.code !== "ENOENT";
		}
	}
	if (problem) {
		if (cleanupWarning) problem.failure.cleanupWarning = true;
		throw problem;
	}
	return { kind: "download", file, team, path, bytes, ...(cleanupWarning && { cleanupWarning }) };
}
