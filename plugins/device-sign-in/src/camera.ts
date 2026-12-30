import decodeQR from "qr/decode.js";

// The caller aborts on every exit, including while permission or playback is pending.
export async function scan(
	video: HTMLVideoElement,
	signal: AbortSignal,
	found: (value: string) => void,
	failed: (message: string) => void,
) {
	const canvas = document.createElement("canvas");
	const size = 512;
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx || !navigator.mediaDevices?.getUserMedia)
		return failed("Camera unavailable. Paste your device link instead.");
	let stream: MediaStream | undefined;
	let tick: number | undefined;
	const timeout = window.setTimeout(() => failed("Scan timed out. Try again or paste your device link."), 60000);
	signal.addEventListener(
		"abort",
		() => {
			clearTimeout(timeout);
			clearTimeout(tick);
			for (const track of stream?.getTracks() ?? []) track.stop();
			video.srcObject = null;
			canvas.width = 0;
		},
		{ once: true },
	);
	const interrupted = () => {
		if (!signal.aborted) failed("Camera interrupted. Try again or paste your device link.");
	};
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: { facingMode: { ideal: "environment" } },
		});
		if (signal.aborted) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}
		stream.getVideoTracks()[0]?.addEventListener("ended", interrupted, { signal });
		video.srcObject = stream;
		await video.play();
	} catch {
		if (!signal.aborted) failed("Could not open the camera. Allow camera access or paste your device link.");
		return;
	}
	const frame = () => {
		if (signal.aborted) return;
		const w = video.videoWidth,
			h = video.videoHeight;
		const side = Math.min(w, h);
		if (side && video.readyState >= 2) {
			let value: string | undefined;
			try {
				// Match the preview's centered square, not a stretched camera frame.
				ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
				const pixels = ctx.getImageData(0, 0, size, size);
				try {
					value = decodeQR(pixels);
				} catch {
					// No readable QR code in this frame.
				}
			} catch {
				return interrupted();
			}
			if (value) return found(value);
		}
		tick = window.setTimeout(frame, 200);
	};
	frame();
}
