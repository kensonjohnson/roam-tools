import type { Composer } from "@earendil-works/elanor-react";
import { normal, startOf } from "./motions.ts";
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

type Value = ReturnType<Actions["getValue"]>;
function upload(item: Value[number]) {
	return typeof item !== "string" && "kind" in item && item.kind === "upload";
}

// Roam replaces the upload with a new chip id. The host treats this as a
// new draft and selects its end. Only restore across that exact substitution.
function landed(before: Value, after: Value) {
	let changed = false;
	return (
		before.length === after.length &&
		before.every((item, i) => {
			const next = after[i];
			if (typeof item === "string" || typeof next === "string" || !next) return item === next;
			if (item.id === next.id) return true;
			if (!upload(item) || !("kind" in next) || next.kind !== "mention") return false;
			changed = true;
			return true;
		}) &&
		changed
	);
}

export function attach(
	field: HTMLElement,
	actions: Actions,
	show: (mode: string) => void,
	locate: (position: string) => void,
) {
	const vim = new Vim();
	const nativeBlock = CSS.supports("(caret-shape: block) and (caret-animation: manual)");
	let saved: { value: Value; caret: number } | undefined;
	// Older engines can paint a translucent block without selecting or
	// inserting anything into the editable field.
	function clearBlock() {
		field.removeAttribute("data-vim-block");
		field.style.removeProperty("--vim-block");
	}
	function block() {
		clearBlock();
		if (vim.mode !== "NORMAL" || document.activeElement !== field) return;
		const sel = document.getSelection();
		if (!sel?.isCollapsed || !sel.rangeCount || !field.contains(sel.focusNode)) return;
		const rect = sel.getRangeAt(0).getBoundingClientRect();
		if (!rect.height) return;
		const box = field.getBoundingClientRect();
		field.setAttribute("data-vim-block", "");
		field.style.setProperty("--vim-block", `translate(${rect.left - box.left}px,${rect.top - box.top}px)`);
	}
	function track() {
		if (document.activeElement !== field || field.inert || field.hasAttribute("data-composing")) {
			saved = undefined;
			return;
		}
		const selection = document.getSelection();
		if (!selection) return;
		const node = selection.focusNode;
		// Plain typing only needs the current line. Don't build a motion map for
		// every character of a long draft on each keystroke.
		if (vim.mode === "INSERT" && node instanceof Text && node === field.firstChild && !node.nextSibling) {
			saved = undefined;
			const lines = node.data.slice(0, selection.focusOffset).split("\n");
			const line = lines.at(-1) ?? "";
			let column = 1;
			for (const part of graphemes.segment(line)) if (part.segment !== "\u200b") column++;
			locate(`${lines.length}:${column}`);
			return;
		}
		const current = snapshot(field, actions);
		if (!current) return;
		const value = actions.getValue();
		const { chars } = current;
		let caret = current.caret;
		if (saved && selection.isCollapsed && caret === chars.length && landed(saved.value, value)) {
			caret = saved.caret;
			current.select(caret);
		}
		saved = selection.isCollapsed && value.some(upload) ? { value, caret } : undefined;
		caret = vim.visualCursor ?? (vim.mode === "NORMAL" ? normal(chars, caret) : caret);
		const start = startOf(chars, caret);
		let line = 1;
		for (let i = 0; i < start; i++) if (chars[i] === "\n") line++;
		locate(`${line}:${caret - start + 1}`);
		if (!nativeBlock) block();
	}

	// Hold the first j briefly so an escape never enters the draft or undo history.
	let jTimer: number | undefined;
	let leaderTimer: number | undefined;
	function flushJ() {
		if (jTimer === undefined) return;
		window.clearTimeout(jTimer);
		jTimer = undefined;
		actions.insert("j");
	}
	function display() {
		window.clearTimeout(leaderTimer);
		if (vim.pending === "Space")
			leaderTimer = window.setTimeout(() => {
				vim.pending = "";
				display();
			}, 1000);

		show(vim.pending ? `${vim.mode} · ${vim.pending}` : vim.mode);
		if (!nativeBlock) block();
	}
	function reset() {
		flushJ();
		saved = undefined;
		vim.reset();
		display();
	}
	function edited() {
		if (vim.mode !== "INSERT") reset();
	}
	function down(event: KeyboardEvent) {
		const bypass =
			event.defaultPrevented ||
			event.isComposing ||
			event.keyCode === 229 ||
			field.inert ||
			field.matches("[data-composing],[data-popup-open]") ||
			event.metaKey ||
			event.altKey;
		const plain = !bypass && !event.ctrlKey && !event.shiftKey && !event.repeat;
		const escapePair = plain && jTimer !== undefined && (event.key === "j" || event.key === "k");
		if (escapePair) {
			window.clearTimeout(jTimer);
			jTimer = undefined;
		} else flushJ();
		if (vim.pending === "Space" && !plain) {
			vim.pending = "";
			display();
		}
		if (bypass) return;
		if (plain && vim.mode === "INSERT" && event.key === "j" && !escapePair) {
			event.preventDefault();
			event.stopPropagation();
			jTimer = window.setTimeout(flushJ, 300);
			return;
		}
		const redo = event.ctrlKey && event.key === "r" && vim.mode !== "INSERT";
		const insertEnter = vim.mode === "INSERT" && event.key === "Enter";
		if (event.ctrlKey && !redo && !insertEnter) return;
		const key = escapePair ? "Escape" : redo ? "Ctrl+r" : event.key;
		if (event.shiftKey && key === "Enter") return;
		if (
			key === "Escape" &&
			!escapePair &&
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
		if (key === " " && !plain && !vim.pending) return;
		if (insertEnter) {
			if (event.repeat) return;
			if (event.ctrlKey) actions.submit();
			else actions.insert("\n");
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
	const resize = nativeBlock ? undefined : new ResizeObserver(block);
	resize?.observe(field);
	const observer = new MutationObserver(track);
	observer.observe(field, { childList: true });
	document.addEventListener("selectionchange", track);
	field.addEventListener("focus", track);
	track();
	field.addEventListener("keydown", down, true);
	document.addEventListener("pointerdown", flushJ, true);
	field.addEventListener("beforeinput", flushJ, true);
	field.addEventListener("compositionstart", flushJ, true);
	window.addEventListener("pagehide", flushJ);
	field.addEventListener("blur", reset);
	field.addEventListener("input", edited);
	field.addEventListener("pointerdown", reset);
	return () => {
		window.clearTimeout(leaderTimer);
		flushJ();
		document.removeEventListener("pointerdown", flushJ, true);
		field.removeEventListener("beforeinput", flushJ, true);
		field.removeEventListener("compositionstart", flushJ, true);
		window.removeEventListener("pagehide", flushJ);
		observer.disconnect();
		resize?.disconnect();
		if (!nativeBlock) clearBlock();
		document.removeEventListener("selectionchange", track);
		field.removeEventListener("focus", track);
		field.removeEventListener("keydown", down, true);
		field.removeEventListener("blur", reset);
		field.removeEventListener("input", edited);
		field.removeEventListener("pointerdown", reset);
	};
}
