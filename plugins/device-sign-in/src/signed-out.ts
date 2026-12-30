import { scan } from "./camera.ts";
import { devicePath } from "./link.ts";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", style: Partial<CSSStyleDeclaration> = {}) {
	const el = document.createElement(tag);
	el.textContent = text;
	Object.assign(el.style, style);
	return el;
}
function button(label: string, action: () => void, primary = true) {
	const fill = primary ? "primary" : "secondary";
	const control = element("button", label, {
		background: `var(--semantic-color-background-fill-${fill})`,
		color: `var(--semantic-color-text-on-${fill}-fill)`,
		border: "none",
		borderRadius: "var(--semantic-dimension-radius-medium)",
		minHeight: "48px",
		font: "inherit",
		fontWeight: "600",
		cursor: "pointer",
	});
	control.type = "button";
	control.onclick = action;
	return control;
}

function mount(copy: HTMLElement) {
	const panel = element("div", "", {
		display: "grid",
		gap: "12px",
		width: "100%",
		marginTop: "8px",
		overflowWrap: "anywhere",
		font: "var(--semantic-typography-ui-primary)",
		textAlign: "start",
	});
	const status = element("div");
	status.setAttribute("role", "alert");
	status.style.color = "var(--semantic-color-text-negative)";
	const controls = element("div", "", { display: "grid", gap: "12px", minWidth: "0" });
	panel.append(status, controls);
	let camera: AbortController | undefined;
	const message = (text: string) =>
		element("p", text, { margin: "0", lineHeight: "1.45", color: "var(--semantic-color-text-secondary)" });
	function show(...nodes: HTMLElement[]) {
		camera?.abort();
		camera = undefined;
		status.textContent = "";
		status.hidden = true;
		controls.replaceChildren(...nodes);
	}
	function error(text: string) {
		status.hidden = false;
		status.textContent = text;
	}
	function home() {
		show(
			message("On a signed-in device, open Your settings → Sign-ins and security → Sign in another device."),
			button("Scan QR code", start),
			button("Paste sign-in link", paste, false),
		);
	}
	function cancel() {
		home();
		controls.querySelector("button")?.focus();
	}
	const back = () => button("Cancel", cancel, false);
	const invalid = `Use a device link you created for ${location.host}. Owner and invite links won’t work.`;
	function paste() {
		const input = element("input", "", {
			minHeight: "48px",
			padding: "0 12px",
			fontSize: "16px",
			borderRadius: "var(--semantic-dimension-radius-medium)",
			background: "var(--semantic-color-background-fill-secondary)",
			color: "inherit",
			border: "1px solid var(--semantic-color-border-primary)",
			minWidth: "0",
		});
		input.type = "password";
		input.autocomplete = "off";
		input.placeholder = "Paste your device link";
		input.setAttribute("aria-label", "Device sign-in link");
		input.enterKeyHint = "go";
		input.oninput = () => {
			status.hidden = true;
			status.textContent = "";
		};
		const submit = () => {
			const path = devicePath(input.value, location.origin);
			input.value = "";
			if (path) location.replace(path);
			else {
				error(invalid);
				input.focus();
			}
		};
		input.onkeydown = (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				submit();
			}
		};
		show(
			message("Only paste a link you created yourself. Links expire after 10 minutes."),
			input,
			button("Sign in", submit),
			back(),
		);
		input.focus();
	}
	function start() {
		const video = element("video", "", { width: "100%", height: "100%", objectFit: "cover", display: "block" });
		video.muted = true;
		video.playsInline = true;
		const preview = element("div", "", {
			width: "min(100%, 38svh)",
			aspectRatio: "1",
			margin: "auto",
			overflow: "hidden",
			borderRadius: "var(--semantic-dimension-radius-medium)",
			background: "var(--semantic-color-background-fill-secondary)",
			outline: "2px solid var(--semantic-color-background-fill-primary)",
			outlineOffset: "-10px",
		});
		preview.append(video);
		show(message("Center the device QR code in the square."), preview, back());
		camera = new AbortController();
		function failed(text: string) {
			cancel();
			error(text);
		}
		void scan(
			video,
			camera.signal,
			(raw) => {
				const path = devicePath(raw, location.origin);
				if (!path) return failed(invalid);
				show(
					message(`Device link for ${location.host}. Only sign in if you created this code yourself.`),
					button("Sign in", () => location.replace(path)),
					back(),
				);
				controls.querySelector("button")?.focus();
			},
			failed,
		);
	}

	home();
	// The built-in text describes an owner link, which is not a device link.
	for (const p of copy.querySelectorAll<HTMLElement>(":scope > p")) p.hidden = true;
	Object.assign(copy.style, {
		width: "min(22rem, 85vw)",
		maxWidth: "100%",
		margin: "clamp(0px, 14svh - 48px, 96px) auto 0",
		alignItems: "stretch",
		textAlign: "start",
	});
	copy.append(panel);
	window.addEventListener("pagehide", home);
	document.addEventListener("visibilitychange", () => {
		if (document.hidden && camera) home();
	});
}

// This classic head script runs before the signed-out React tree exists.
if (
	window.top === window &&
	location.protocol === "https:" &&
	((navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches)
) {
	const observer = new MutationObserver(() => {
		const copy = document.querySelector<HTMLElement>(".pi-roam-signed-out h1")?.parentElement;
		if (!copy) return;
		observer.disconnect();
		clearTimeout(timeout);
		mount(copy);
	});
	const timeout = setTimeout(() => observer.disconnect(), 30000);
	observer.observe(document, { childList: true, subtree: true });
}
