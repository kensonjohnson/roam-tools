import type { Composer } from "@earendil-works/elanor-react";

// Roam has no provisional-text slot. Show a read-only sibling in the native scroll area,
// never writing partials into the contenteditable, draft store, or undo history.
export function inlinePreview(controls: HTMLElement, actions: ReturnType<typeof Composer.useActions>) {
	const panel = controls.closest("[data-composer-below]")?.previousElementSibling;
	const group = panel?.matches("[data-composer]") ? panel.querySelector<HTMLElement>("[data-composer-field]") : null;
	const field = group?.querySelector<HTMLElement>("[data-message][contenteditable=true]");
	// If the host layout changes, the ordinary below-composer preview still works.
	if (!group || !field || field.inert) return;
	const draft = actions.getValue();
	const focused = document.activeElement === field;
	// Keyboard activation and the phone's More menu can move focus before the tap.
	if (draft.length && !focused) actions.focus({ at: "caret" });
	const selection = document.getSelection();
	const caret = selection?.rangeCount ? selection.getRangeAt(0) : null;
	const range = document.createRange();
	range.selectNodeContents(field);
	const original = range.toString();
	let before = original;
	let after = "";
	if (caret && field.contains(caret.commonAncestorContainer)) {
		range.setEnd(caret.startContainer, caret.startOffset);
		before = range.toString();
		range.selectNodeContents(field);
		range.setStart(caret.endContainer, caret.endOffset);
		after = range.toString();
	}
	actions.blur();
	const mirror = document.createElement("div");
	mirror.className = field.className;
	mirror.setAttribute("data-dictation-preview", "");
	mirror.textContent = original || "\u200b";
	const words = document.createElement("span");
	const tail = document.createElement("span");
	const left = before && !/\s$/u.test(before) ? " " : "";
	const right = after && !/^[\s.,!?:;]/u.test(after) ? " " : "";
	words.style.opacity = "0.72";
	const display = field.style.display;
	field.inert = true;
	field.style.display = "none";
	field.after(mirror);
	const paused = Array.from(
		group.querySelectorAll<HTMLElement>(
			"button:not([inert],[data-dictation-mic],[data-composer-stop],[data-composer-more])",
		),
		(button) => {
			const opacity = button.style.opacity;
			button.inert = true;
			button.style.opacity = "0.4";
			return () => {
				button.inert = false;
				button.style.opacity = opacity;
			};
		},
	);
	function block(event: Event) {
		event.preventDefault();
		event.stopPropagation();
	}
	// Send may replace the agent Stop button while dictation is active.
	function preventSend(event: MouseEvent) {
		if (event.target instanceof Element && event.target.closest("[data-composer-send]")) block(event);
	}
	group.addEventListener("click", preventSend, true);
	group.addEventListener("drop", block, true);
	group.addEventListener("contextmenu", block, true);
	return {
		changed: () => actions.getValue() !== draft,
		show(text: string) {
			if (!words.parentNode) mirror.replaceChildren(before + left, words, tail, right + after);
			words.textContent = text;
			tail.scrollIntoView({ block: "nearest" });
		},
		close() {
			group.removeEventListener("click", preventSend, true);
			group.removeEventListener("drop", block, true);
			group.removeEventListener("contextmenu", block, true);
			for (const restore of paused) restore();
			mirror.remove();
			field.inert = false;
			field.style.display = display;
			if (
				focused &&
				field.isConnected &&
				document.activeElement === document.body &&
				!document.hidden &&
				matchMedia("(pointer: fine)").matches
			)
				actions.focus({ at: "caret" });
		},
	};
}
