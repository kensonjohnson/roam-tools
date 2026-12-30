// Served as a separate same-origin AudioWorklet module. It never outputs live audio to the speakers.
export const worklet = `
const rateOut = 16000;
const frameSamples = 1280;
const processor = "roam-dictation";
const maxPending = 4;

// Fractional-delay low-pass FIR: keep frequencies above the output Nyquist out of
// the decimated signal. About 1.5 ms of lookahead, including at 44.1 and 48 kHz.
function kernel(half, phase) {
	const weights = new Float32Array(2 * half + 1);
	const cutoff = Math.min(6800, sampleRate * 0.425) / sampleRate;
	let sum = 0;
	for (let i = 0; i < weights.length; i++) {
		const t = i - half - phase;
		const a = Math.PI * t / half;
		const window = Math.abs(t) <= half ? 0.42 + 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a) : 0;
		weights[i] = window * (t === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * t) / (Math.PI * t));
		sum += weights[i];
	}
	return weights.map(w => w / sum);
}

registerProcessor(processor, class extends AudioWorkletProcessor {
	constructor() {
		super();
		this.half = Math.ceil(sampleRate * 0.0015);
		this.weights = sampleRate === rateOut ? [] : Array.from({ length: 33 }, (_, i) => kernel(this.half, i / 32));
		this.ring = new Float32Array(2 * this.half + 1);
		this.received = this.produced = this.used = this.pending = 0;
		this.frame = new DataView(new ArrayBuffer(2 * frameSamples));
		this.active = this.done = false;
		this.port.onmessage = ({ data }) => {
			if (this.done) return;
			if (data === "start") this.active = true;
			if (data === "ack" && this.pending) this.pending--;
			if (data === "stop") {
				this.resample(true);
				if (this.used && !this.done) this.send();
				if (!this.done) this.port.postMessage("done");
				this.done = true;
			}
		};
	}

	send() {
		// This queue is distinct from the RPC queue on the page. Fail visibly if
		// the page cannot drain it; silently missing words would be worse.
		if (this.pending >= maxPending) {
			this.done = true;
			this.port.postMessage("overflow");
			return;
		}
		const packet = this.used === frameSamples ? this.frame.buffer : this.frame.buffer.slice(0, this.used * 2);
		this.port.postMessage(packet, [packet]);
		this.pending++;
		this.used = 0;
		this.frame = new DataView(new ArrayBuffer(2 * frameSamples));
	}

	emit(value) {
		const x = Math.max(-1, Math.min(1, value));
		this.frame.setInt16(this.used++ * 2, Math.round(x * (x < 0 ? 32768 : 32767)), true);
		if (this.used === frameSamples) this.send();
	}

	resample(flush) {
		if (!this.weights.length) return;
		const { half, ring, received } = this;
		while (!this.done) {
			const pos = this.produced * sampleRate / rateOut;
			const center = Math.floor(pos);
			if (pos >= received || (!flush && center + half >= received)) break;
			const w = this.weights[Math.round((pos - center) * 32)];
			let value = 0;
			// Outside the available input at stream edges, the filter sees silence.
			for (let i = Math.max(0, half - center); i < Math.min(w.length, received + half - center); i++) {
				value += w[i] * ring[(center - half + i) % ring.length];
			}
			this.produced++;
			this.emit(value);
		}
	}

	process([channels]) {
		if (!this.active || this.done || !channels?.length) return !this.done;
		for (let i = 0; i < channels[0].length && !this.done; i++) {
			let value = 0;
			for (const channel of channels) value += channel[i];
			value /= channels.length;
			if (!this.weights.length) this.emit(value);
			else {
				this.ring[this.received++ % this.ring.length] = value;
				this.resample(false);
			}
		}
		return !this.done;
	}
});
`;
