import { dictationPlugin } from "./plugin.ts";

const flushTimeout = 1000;

/** Called directly by the tap handler so microphone permission and audio resume both start in the gesture. */
export async function prepare(
	signal: AbortSignal,
	onAudio: (pcm: Uint8Array) => void,
	onError: () => void,
): Promise<{ start(): void; stop(): Promise<void>; cancel(): void }> {
	signal.throwIfAborted();
	const context = new AudioContext();
	let tracks: MediaStreamTrack[] = [];
	let source: MediaStreamAudioSourceNode | undefined;
	let node: AudioWorkletNode | undefined;
	let prepared = false;
	let started = false;
	let closed = false;
	let reason: unknown;
	let rejectSetup: ((reason: unknown) => void) | undefined;
	let stopping: Promise<void> | undefined;
	let flush: { resolve(): void; reject(reason: unknown): void; timer: ReturnType<typeof setTimeout> } | undefined;

	const stopTracks = () => {
		for (const track of tracks) {
			track.removeEventListener("ended", fail);
			track.removeEventListener("mute", fail);
			track.stop();
		}
		tracks = [];
	};

	const close = (error?: unknown) => {
		if (closed) return;
		closed = true;
		reason = error;
		stopTracks();
		signal.removeEventListener("abort", abort);
		context.removeEventListener("statechange", stateChanged);
		source?.disconnect();
		if (node) {
			node.removeEventListener("processorerror", fail);
			node.port.close();
			node.disconnect();
		}
		if (context.state !== "closed") void context.close().catch(() => {});
		rejectSetup?.(error);
		if (flush) {
			clearTimeout(flush.timer);
			if (error === undefined) flush.resolve();
			else flush.reject(error);
		}
	};

	const abort = () => close(signal.reason);
	const cancel = () => close(new DOMException("Dictation cancelled", "AbortError"));
	const fail = () => {
		if (closed) return;
		close(new Error("Microphone capture interrupted"));
		if (prepared) onError();
	};
	const stateChanged = () => {
		// Safari reports "interrupted" for capture interruptions, not just "suspended".
		if (context.state !== "running" && (prepared || context.state !== "suspended")) fail();
	};

	signal.addEventListener("abort", abort, { once: true });
	context.addEventListener("statechange", stateChanged);

	async function setup() {
		if (!navigator.mediaDevices?.getUserMedia || !context.audioWorklet) {
			throw new Error("Microphone capture is unavailable");
		}
		const grant = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }).then((stream) => {
			const granted = stream.getTracks();
			if (closed) {
				for (const track of granted) track.stop();
			} else {
				tracks = granted;
				for (const track of tracks) {
					track.addEventListener("ended", fail);
					track.addEventListener("mute", fail);
				}
				if (!tracks.length || tracks.some((track) => track.muted || track.readyState !== "live")) fail();
			}
			return stream;
		});
		const [stream] = await Promise.all([
			grant,
			context.resume(),
			context.audioWorklet.addModule(dictationPlugin.route("capture.js")),
		]);
		if (closed) return;
		if (context.state !== "running") throw new Error("Microphone capture is unavailable");
		source = context.createMediaStreamSource(stream);
		const worklet = new AudioWorkletNode(context, "roam-dictation");
		node = worklet;
		worklet.addEventListener("processorerror", fail);
		worklet.port.onmessageerror = fail;
		worklet.port.onmessage = ({ data }) => {
			if (closed || !started) return;
			if (data === "done" && flush) {
				close();
				return;
			}
			if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 2560 || data.byteLength % 2) {
				fail();
				return;
			}
			try {
				onAudio(new Uint8Array(data));
				if (!closed) worklet.port.postMessage("ack");
			} catch {
				fail();
			}
		};
		// Keep the processor pulled without playing back the microphone. Its output is always silence.
		worklet.connect(context.destination);
	}

	try {
		const abandoned = new Promise<never>((_, reject) => {
			rejectSetup = reject;
		});
		await Promise.race([setup(), abandoned]);
		if (closed) throw reason;
	} catch (error) {
		rejectSetup = undefined;
		close(error);
		throw error;
	}
	rejectSetup = undefined;
	prepared = true;
	return {
		start() {
			if (closed || started) return;
			started = true;
			try {
				node?.port.postMessage("start");
				if (node) source?.connect(node);
			} catch {
				fail();
			}
		},
		stop() {
			if (stopping) return stopping;
			if (closed) return reason === undefined ? Promise.resolve() : Promise.reject(reason);
			if (!started) {
				close();
				return Promise.resolve();
			}
			stopping = new Promise<void>((resolve, reject) => {
				flush = { resolve, reject, timer: setTimeout(fail, flushTimeout) };
				stopTracks();
				source?.disconnect();
				try {
					node?.port.postMessage("stop");
				} catch {
					fail();
				}
			});
			return stopping;
		},
		cancel,
	};
}
