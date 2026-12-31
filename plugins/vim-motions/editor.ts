import type { Composer } from "@earendil-works/elanor-react";
import { normal } from "./motions.ts";
import { Vim } from "./vim.ts";

type Actions = ReturnType<typeof Composer.useActions>;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// The public insert API takes UTF-16 offsets with one unit per chip. Only caret
// movement needs the DOM. Never write text nodes or enter a chip's label.
function snapshot(field: HTMLElement, actions: Actions) {
	const selection = document.getSelection();
	if (!selection || !field.contains(selection.focusNode)) return;
	const chars: string[] = [];
	const offsets: number[] = [];
	const points: [Node, number][] = [];
	let caret = 0;
	let units = 0;
	function point(node: Node, index: number, char: string) {
		points.push([node, index]);
		offsets.push(units);
		chars.push(char);
		units += char.length;
	}
	for (const [i, node] of Array.from(field.childNodes).entries()) {
		if (node instanceof Text) {
			for (const { segment, index } of graphemes.segment(node.data)) {
				if (segment === "\u200b") continue;
				point(node, index, segment);
				if (node === selection.focusNode && index < selection.focusOffset) caret = chars.length;
			}
		} else if (node instanceof HTMLElement && node.hasAttribute("data-chip-id")) point(field, i, "\ufffc");
		else if (!(node instanceof HTMLBRElement && node.hasAttribute("data-sentinel"))) return;
		if (selection.focusNode === field && i < selection.focusOffset) caret = chars.length;
	}
	const end = field.lastChild instanceof HTMLBRElement ? field.childNodes.length - 1 : field.childNodes.length;
	points.push([field, end]);
	offsets.push(units);
	const text = actions
		.getValue()
		.map((item) => (typeof item === "string" ? item : "\ufffc"))
		.join("");
	if (chars.join("") !== text) return;
	return {
		chars,
		offsets,
		caret,
		select(start: number, end = start, backward = false) {
			const a = points[start],
				b = points[end];
			if (!a || !b) return;
			if (backward) selection.setBaseAndExtent(b[0], b[1], a[0], a[1]);
			else selection.setBaseAndExtent(a[0], a[1], b[0], b[1]);
			// A programmatic jump doesn't scroll the composer's viewport.
			const range = selection.getRangeAt(0).cloneRange();
			range.collapse(backward);
			const rect = range.getBoundingClientRect();
			if (!rect.height) return;
			for (let el = field.parentElement; el; el = el.parentElement) {
				if (el.scrollHeight <= el.clientHeight || getComputedStyle(el).overflowY === "visible") continue;
				const view = el.getBoundingClientRect();
				if (rect.top < view.top) el.scrollTop += rect.top - view.top;
				else if (rect.bottom > view.bottom) el.scrollTop += rect.bottom - view.bottom;
				break;
			}
		},
	};
}

export function attach(field: HTMLElement, actions: Actions, show: (mode: string) => void) {
	const vim = new Vim();
	function display() {
		show(vim.pending ? `${vim.mode} · ${vim.pending}` : vim.mode);
	}
	function reset() {
		vim.reset();
		display();
	}
	function edited() {
		if (vim.mode !== "INSERT") reset();
	}
	function down(event: KeyboardEvent) {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			event.keyCode === 229 ||
			field.inert ||
			field.matches("[data-composing],[data-popup-open]") ||
			event.metaKey ||
			event.altKey
		)
			return;
		const redo = event.ctrlKey && event.key === "r" && vim.mode !== "INSERT";
		if (event.ctrlKey && !redo) return;
		const key = redo ? "Ctrl+r" : event.key;
		if (event.shiftKey && key === "Enter") return;
		if (
			key === "Escape" &&
			!actions.getValue().length &&
			!vim.pending &&
			field.closest("[data-composer]")?.querySelector("[data-composer-stop]")
		) {
			reset();
			return;
		}
		if (vim.mode === "INSERT" && key !== "Escape" && key !== "Enter") return;
		if (!redo && key !== "Escape" && key !== "Enter" && Array.from(key).length !== 1) {
			if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Delete", "Backspace"].includes(key)) {
				if (vim.mode !== "NORMAL") reset();
				else {
					vim.pending = "";
					display();
				}
			}
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		if (key === "Enter" && vim.mode === "INSERT") {
			if (!event.repeat) actions.insert("\n");
			return;
		}
		const before = snapshot(field, actions);
		if (!before) {
			reset();
			return;
		}
		const result = vim.key(before.chars, before.caret, key);
		display();
		if (!result) return;
		if (result === "send") {
			if (!event.repeat) actions.submit();
			return;
		}
		if (result === "undo" || result === "redo") {
			actions[result]();
			return;
		}
		const { cursor, edit, selection } = result;
		if (selection) {
			before.select(selection.start, selection.end, cursor === selection.start);
			return;
		}
		if (edit) {
			const start = before.offsets[edit.start],
				end = before.offsets[edit.end];
			if (start === undefined || end === undefined) return;
			actions.insert(edit.text, { at: { start, end } });
		}
		const after = edit ? snapshot(field, actions) : before;
		if (after) after.select(vim.mode === "INSERT" ? cursor : normal(after.chars, cursor));
	}
	display();
	field.addEventListener("keydown", down, true);
	field.addEventListener("blur", reset);
	field.addEventListener("input", edited);
	field.addEventListener("pointerdown", reset);
	return () => {
		field.removeEventListener("keydown", down, true);
		field.removeEventListener("blur", reset);
		field.removeEventListener("input", edited);
		field.removeEventListener("pointerdown", reset);
	};
}
