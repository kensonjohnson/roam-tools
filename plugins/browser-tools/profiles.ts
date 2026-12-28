import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";

async function privateDirectory(path: string) {
	try {
		await mkdir(path, { mode: 0o700 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
	const stat = await lstat(path);
	if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
		throw new Error("Unsafe profile directory");
}

// Refuse a previous crash's Chromium singleton symlinks, hard links and unowned content.
async function verify(root: string, signal: AbortSignal) {
	const pending = [root];
	while (pending.length) {
		const dir = pending.pop()!;
		for (const name of await readdir(dir)) {
			signal.throwIfAborted();
			const path = join(dir, name);
			const stat = await lstat(path);
			if (stat.uid !== process.getuid?.()) throw new Error("Unsafe profile owner");
			if (stat.isDirectory()) pending.push(path);
			else if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unsafe profile entry");
		}
	}
}

// The lease is a durable exclusive marker. Never reclaim it on timeout, crash or uncertain browser exit.
export async function acquire(root: string, scope: string, profile: string | undefined, signal: AbortSignal) {
	signal.throwIfAborted();
	await privateDirectory(root);
	if (profile === undefined) {
		const path = await mkdtemp(join(root, "temporary-"));
		return { path, release: () => rm(path, { recursive: true, force: true }) };
	}
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(profile)) throw new Error("Invalid profile");
	const key = createHash("sha256")
		.update(JSON.stringify([scope, profile]))
		.digest("hex");
	const path = join(root, key);
	const lock = `${path}.lease`;
	await mkdir(lock, { mode: 0o700 });
	try {
		await privateDirectory(path);
		await verify(path, signal);
	} catch (error) {
		await rmdir(lock);
		throw error;
	}
	return { path, release: () => rmdir(lock) };
}
