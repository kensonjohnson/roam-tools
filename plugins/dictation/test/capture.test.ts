import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { prepare } from "../capture.ts";
import { dictationPlugin } from "../plugin.ts";
import { worklet } from "../worklet.ts";

type Processor = {
	port: {
		postMessage(packet: ArrayBuffer | string): void;
		onmessage(event: { data: string }): void;
	};
	process(inputs: Float32Array[][]): boolean;
};

function processor(sampleRate: number, ack = true) {
	const packets: Buffer[] = [];
	const notices: string[] = [];
	let Type: (new () => Processor) | undefined;
	class AudioWorkletProcessor {
		port = {
			postMessage(packet: ArrayBuffer | string) {
				if (typeof packet === "string") notices.push(packet);
				else packets.push(Buffer.from(packet));
			},
		};
	}
	runInNewContext(worklet, {
		sampleRate,
		AudioWorkletProcessor,
		registerProcessor(name: string, ctor: new () => Processor) {
			assert.equal(name, "roam-dictation");
			Type = ctor;
		},
	});
	assert(Type);
	const instance = new Type();
	const send = (data: string) => instance.port.onmessage({ data });
	return {
		packets,
		notices,
		send,
		process(...channels: Float32Array[]) {
			const previous = packets.length;
			const active = instance.process([channels]);
			if (ack) for (let i = previous; i < packets.length; i++) send("ack");
			return active;
		},
	};
}

function tone(rate: number, frequency: number) {
	const p = processor(rate);
	p.send("start");
	const length = rate / 5;
	for (let offset = 0; offset < length; offset += 128) {
		p.process(
			Float32Array.from({ length: Math.min(128, length - offset) }, (_, i) =>
				Math.sin(((offset + i) * frequency * 2 * Math.PI) / rate),
			),
		);
	}
	p.send("stop");
	assert.deepEqual(p.notices, ["done"]);
	assert.deepEqual(
		p.packets.map((packet) => packet.length),
		[2560, 2560, 1280],
	);
	return Buffer.concat(p.packets);
}

it("downsamples actual 44.1 and 48 kHz input, preserving speech frequencies without aliasing", () => {
	for (const rate of [44100, 48000]) {
		const pass = tone(rate, 900);
		const rejected = tone(rate, 12000);
		let passError = 0;
		let rejectEnergy = 0;
		// Exclude stream edges, where the filter sees silence outside the available audio.
		for (let i = 128; i < 3072; i++) {
			const actual = pass.readInt16LE(i * 2) / 32768;
			const expected = Math.sin((i * 900 * 2 * Math.PI) / 16000);
			passError += (actual - expected) ** 2;
			rejectEnergy += (rejected.readInt16LE(i * 2) / 32768) ** 2;
		}
		assert(Math.sqrt(passError / 2944) < 0.01);
		assert(Math.sqrt(rejectEnergy / 2944) < 0.005);
	}
});

it("gates until start, mixes channels, clamps and emits little-endian PCM including a short tail", () => {
	const p = processor(16000);
	p.process(Float32Array.of(-1));
	assert.deepEqual(p.packets, []);
	p.send("start");
	p.process(Float32Array.of(3, -3, 0.5, 1), Float32Array.of(1, -1, -0.5, 0));
	p.send("stop");
	assert.deepEqual(
		p.packets.map((packet) => [...packet]),
		[[255, 127, 0, 128, 0, 0, 0, 64]],
	);
	assert.deepEqual(p.notices, ["done"]);
	assert.equal(p.process(Float32Array.of(1)), false);
});

it("fails rather than accumulating audio if the page cannot drain the worklet port", () => {
	const p = processor(16000, false);
	p.send("start");
	for (let i = 0; i < 50; i++) p.process(new Float32Array(128));
	p.send("stop");
	assert.deepEqual(
		p.packets.map((packet) => packet.length),
		[2560, 2560, 2560, 2560],
	);
	assert.deepEqual(p.notices, ["overflow"]);
});

function capture(t: TestContext) {
	const calls: string[] = [];
	const track = Object.assign(new EventTarget(), {
		muted: false,
		readyState: "live",
		stop() {
			calls.push("track stop");
		},
	});
	const stream = { getTracks: () => [track] };
	let grant!: (value: typeof stream) => void;
	const pending = new Promise<typeof stream>((resolve) => {
		grant = resolve;
	});
	function global(name: string, value: unknown) {
		const original = Object.getOwnPropertyDescriptor(globalThis, name);
		Object.defineProperty(globalThis, name, { configurable: true, value });
		t.after(() => {
			if (original) Object.defineProperty(globalThis, name, original);
			else Reflect.deleteProperty(globalThis, name);
		});
	}
	const context = Object.assign(new EventTarget(), {
		state: "suspended",
		destination: {},
		async resume() {
			calls.push("resume");
			this.state = "running";
		},
		async close() {
			calls.push("close");
			this.state = "closed";
		},
		audioWorklet: {
			async addModule(path: string) {
				assert.equal(path, dictationPlugin.route("capture.js"));
			},
		},
		createMediaStreamSource() {
			return {
				connect: () => calls.push("source connect"),
				disconnect: () => {},
			};
		},
	});
	const port = {
		onmessage: (_event: { data: unknown }) => {},
		postMessage: (message: string) => calls.push(message),
		close: () => calls.push("port close"),
	};
	const node = Object.assign(new EventTarget(), {
		port,
		connect: () => {},
		disconnect: () => {},
	});
	global("AudioContext", function AudioContext() {
		return context;
	});
	global("AudioWorkletNode", function AudioWorkletNode() {
		return node;
	});
	global("navigator", {
		mediaDevices: {
			getUserMedia() {
				calls.push("permission");
				return pending;
			},
		},
	});
	const abort = new AbortController();
	const prepareCapture = () =>
		prepare(
			abort.signal,
			(pcm) => calls.push(`audio:${pcm.byteLength}`),
			() => calls.push("error"),
		);
	return { abort, track, context, port, calls, grant: () => grant(stream), prepareCapture };
}

it("aborts preparation promptly and only stops tracks from a late grant", async (t) => {
	const fake = capture(t);
	const pending = fake.prepareCapture();
	assert.deepEqual(fake.calls, ["permission", "resume"]);
	fake.abort.abort();
	await assert.rejects(pending, { name: "AbortError" });
	assert.deepEqual(fake.calls, ["permission", "resume", "close"]);
	fake.grant();
	await Promise.resolve();
	assert.deepEqual(fake.calls, ["permission", "resume", "close", "track stop"]);
});

it("Stop releases the microphone synchronously and waits for the final packet", async (t) => {
	const fake = capture(t);
	const pending = fake.prepareCapture();
	fake.grant();
	const recording = await pending;
	recording.start();
	fake.port.onmessage({ data: new ArrayBuffer(2560) });
	const stopped = recording.stop();
	assert.equal(recording.stop(), stopped);
	assert.deepEqual(fake.calls.slice(-2), ["track stop", "stop"]);
	fake.port.onmessage({ data: new ArrayBuffer(44) });
	fake.port.onmessage({ data: "done" });
	await stopped;
	fake.port.onmessage({ data: new ArrayBuffer(44) });
	assert.deepEqual(fake.calls, [
		"permission",
		"resume",
		"start",
		"source connect",
		"audio:2560",
		"ack",
		"track stop",
		"stop",
		"audio:44",
		"ack",
		"port close",
		"close",
	]);
});

for (const reason of ["cancel", "mute", "ended", "interrupted"])
	it(`cleans up without accepting late audio after ${reason}`, async (t) => {
		const fake = capture(t);
		const pending = fake.prepareCapture();
		fake.grant();
		const recording = await pending;
		recording.start();
		if (reason === "cancel") {
			const stopped = recording.stop();
			recording.cancel();
			await assert.rejects(stopped, { name: "AbortError" });
		} else if (reason === "interrupted") {
			fake.context.state = "interrupted";
			fake.context.dispatchEvent(new Event("statechange"));
		} else {
			fake.track.dispatchEvent(new Event(reason));
		}
		fake.track.dispatchEvent(new Event("mute"));
		fake.port.onmessage({ data: new ArrayBuffer(2560) });
		assert.deepEqual(
			fake.calls.slice(-3),
			reason === "cancel" ? ["stop", "port close", "close"] : ["port close", "close", "error"],
		);
		assert.equal(fake.calls.filter((x) => x === "track stop").length, 1);
		assert(!fake.calls.includes("audio:2560"));
	});
