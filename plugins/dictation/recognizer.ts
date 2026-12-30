import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

// The executable is installed separately. A page never supplies a path, arguments or environment.
export function recognizer(onClose: () => void, autoStop: boolean) {
	const home = homedir();
	const dir = join(home, "Library", "Application Support", "roam-tools", "dictation");
	const child = spawn(join(dir, "recognizer"), [join(dir, "model")], {
		cwd: dir,
		env: {
			HOME: home,
			PATH: "/usr/bin:/bin",
			...(autoStop ? { ROAM_DICTATION_VAD: join(dir, "vad.mlmodelc") } : {}),
		},
		stdio: ["pipe", "pipe", "ignore"],
	});
	let pending: { resolve: (value: unknown) => void; reject: () => void } | undefined;
	let buffer = "";
	let closed = false;
	let vad = false;
	let timeout = setTimeout(close, 30000);
	function close() {
		if (closed) return;
		closed = true;
		clearTimeout(timeout);
		child.kill("SIGKILL");
		pending?.reject();
		pending = undefined;
		onClose();
	}
	child.once("error", close);
	child.once("close", close);
	child.stdin.on("error", close);
	child.stdout.on("error", close);
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		if (!pending || buffer.length > 256 * 1024) return close();
		if (!buffer.includes("\n")) return;
		try {
			const reply: unknown = JSON.parse(buffer);
			buffer = "";
			pending.resolve(reply);
			pending = undefined;
		} catch {
			close();
		}
	});
	// One request at a time. A stalled helper, abandoned page or lost link cannot keep the slot forever.
	async function read(signal: AbortSignal | undefined, pcm?: Uint8Array) {
		if (closed || pending || signal?.aborted) {
			close();
			throw new Error("Dictation stopped");
		}
		signal?.addEventListener("abort", close, { once: true });
		try {
			const reply = await new Promise<unknown>((resolve, reject) => {
				pending = { resolve, reject: () => reject(new Error("Dictation stopped")) };
				if (pcm) {
					const frame = Buffer.allocUnsafe(4 + pcm.length);
					frame.writeUInt32LE(pcm.length);
					frame.set(pcm, 4);
					child.stdin.write(frame);
				}
			});
			if (!reply || typeof reply !== "object") throw new Error("Invalid reply");
			if (!pcm && "ready" in reply && reply.ready === true) {
				// Existing helpers have no detector. Keep them usable for manual dictation.
				vad = autoStop && "vad" in reply && reply.vad === true;
				return { text: "", vad, endpoint: false };
			}
			if (pcm && "text" in reply && typeof reply.text === "string" && reply.text.length <= 32768) {
				vad = vad && "vad" in reply && reply.vad === true;
				return { text: reply.text, vad, endpoint: vad && "endpoint" in reply && reply.endpoint === true };
			}
			throw new Error("Invalid reply");
		} finally {
			signal?.removeEventListener("abort", close);
		}
	}
	return {
		close,
		async request(signal: AbortSignal | undefined, pcm?: Uint8Array) {
			clearTimeout(timeout);
			timeout = setTimeout(close, pcm ? 5000 : 30000);
			try {
				const result = await read(signal, pcm);
				clearTimeout(timeout);
				timeout = setTimeout(close, pcm ? 5000 : 35000);
				return result;
			} catch (error) {
				close();
				throw error;
			}
		},
	};
}
