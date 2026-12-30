import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { PlainAccess } from "@earendil-works/pi-roam/v1/web";
import type { prepare } from "./capture.ts";
import { type Dictation, maxFrame, maxSeconds } from "./contract.ts";

export type Service = Pick<PlainAccess<typeof Dictation>, "start" | "cancel" | "push" | "finish">;
export type Problem = "busy" | "setup" | "microphone" | "interrupted" | "slow" | "empty";
export type Status = { phase: "preparing" | "recording" | "finishing"; text: string; since: number; manual: boolean };

// One invocation belongs to one button press. Only the Stop path (including the time limit) can return words.
export function record(
	service: Service,
	context: Context,
	capture: typeof prepare,
	show: (status: Status) => void,
	autoStop: boolean,
) {
	const id = crypto.randomUUID();
	const controller = new AbortController();
	const { signal } = controller;
	const ctx = withAbortSignal(signal, context);
	const stopped = Promise.withResolvers<void>();
	const ended = Promise.withResolvers<string | undefined>();
	let problem: Problem | undefined;
	let mic: Awaited<ReturnType<typeof prepare>> | undefined;
	let phase: Status["phase"] = "preparing";
	let text = "";
	let since = 0;
	let deadline: ReturnType<typeof setTimeout>;
	let duration: ReturnType<typeof setTimeout>;
	let queue = new Uint8Array();
	let sending: Promise<void> | undefined;
	let seq = 0;
	let ready = false;
	let manual = !autoStop;
	let confirmBytes = 0;

	function end(issue?: Problem, final?: string) {
		if (signal.aborted) return;
		problem = issue;
		clearTimeout(deadline);
		clearTimeout(duration);
		controller.abort();
		mic?.cancel();
		queue = new Uint8Array();
		stopped.resolve();
		if (ready && !final)
			void service.cancel({ id }, withAbortSignal(AbortSignal.timeout(1500), context)).catch(() => {});
		ended.resolve(final);
	}
	function limit(ms: number) {
		clearTimeout(deadline);
		deadline = setTimeout(() => end("interrupted"), ms);
	}
	function update() {
		if (!signal.aborted) show({ phase, text, since, manual });
	}
	async function drain() {
		try {
			while (queue.length && !signal.aborted) {
				const pcm = queue.slice(0, maxFrame);
				queue = queue.slice(pcm.length);
				limit(4000);
				const next = await service.push({ id, seq: seq++, pcm }, ctx);
				if (signal.aborted) return;
				if (next.text !== text || (!manual && !next.vad)) {
					text = next.text;
					manual ||= !next.vad;
					update();
				}
				if (manual || !next.endpoint) {
					confirmBytes = 0;
					continue;
				}
				// After a delayed reply, let VAD see the backlog and another full
				// 256 ms block (4096 PCM16 samples) in case speech has resumed.
				if (!confirmBytes && queue.length) confirmBytes = queue.length + 4096 * 2;
				else confirmBytes = Math.max(0, confirmBytes - pcm.length);
				if (!confirmBytes && queue.length <= maxFrame) stop();
			}
		} catch {
			end("interrupted");
		} finally {
			sending = undefined;
		}
	}
	function audio(pcm: Uint8Array) {
		if (signal.aborted || !pcm.length) return;
		// On resuming speech the Mac processes the held pause in one call.
		// Allow 2 s of catch-up with VAD, otherwise keep the 640 ms limit.
		if (queue.length + pcm.length > (manual ? 20480 : 64000)) return end("slow");
		const joined = new Uint8Array(queue.length + pcm.length);
		joined.set(queue);
		joined.set(pcm, queue.length);
		queue = joined;
		sending ??= drain();
	}
	function stop() {
		if (signal.aborted || phase !== "recording") return;
		phase = "finishing";
		update();
		stopped.resolve();
	}
	async function run() {
		limit(30000);
		update();
		try {
			const permission = capture(signal, audio, () => end("microphone")).catch(() => end("microphone"));
			const start = service.start({ id, autoStop }, ctx).then((result) => {
				if (result !== "ready") return end(result);
				ready = true;
			});
			const [device] = await Promise.all([permission, start]);
			if (signal.aborted || !device) return;
			mic = device;
			phase = "recording";
			since = Date.now();
			mic.start();
			limit(5000);
			duration = setTimeout(stop, maxSeconds * 1000);
			update();
			await stopped.promise;
			if (signal.aborted) return;
			limit(5000);
			await mic.stop();
			await sending;
			if (signal.aborted) return;
			limit(5000);
			const final = (await service.finish({ id, seq }, ctx)).trim();
			ready = false;
			if (final) end(undefined, final);
			else end("empty");
		} catch {
			end("interrupted");
		}
	}
	void run();
	return { stop, cancel: () => end(), done: ended.promise.then((final) => ({ final, problem })) };
}
