import { endOf, type Find, motion, normal, object, type Span, startOf } from "./motions.ts";

export type Result =
	| { cursor: number; selection?: Span; edit?: Span & { text: string } }
	| "undo"
	| "redo"
	| "send"
	| undefined;
function replace(start: number, end: number, text: string, cursor = start): Result {
	return { cursor, edit: { start, end, text } };
}
function lines(s: string[], a: number, b: number) {
	return { start: startOf(s, Math.min(a, b)), end: endOf(s, Math.max(a, b)) };
}
function selected(s: string[], anchor: number, cursor: number, line: boolean) {
	if (line) return lines(s, anchor, cursor);
	return { start: Math.min(anchor, cursor), end: Math.min(s.length, Math.max(anchor, cursor) + 1) };
}

export class Vim {
	mode: "INSERT" | "NORMAL" | "VISUAL" | "V-LINE" = "INSERT";
	pending = "";
	private anchor = 0;
	private head = 0;
	private column: number | undefined;
	get visualCursor() {
		return this.mode === "VISUAL" || this.mode === "V-LINE" ? this.head : undefined;
	}
	private find?: Find;
	private register?: { text: string; line: boolean; size: number };

	reset() {
		this.mode = "INSERT";
		this.pending = "";
	}

	private operate(s: string[], op: string, { start, end }: Span, line = false): Result {
		// Chips represent live mentions or attachments, not text to put in a register.
		const chip = s.indexOf("\ufffc", start);
		if (chip !== -1 && chip < end) return;
		if (start === end && !line && op !== "c") return;
		this.mode = op === "c" ? "INSERT" : "NORMAL";
		this.register = { text: s.slice(start, end).join(""), line, size: end - start };
		if (op === "y") return { cursor: start };
		if (line && op === "d") {
			if (end < s.length) end++;
			else if (start > 0) return replace(start - 1, end, "", startOf(s, start - 1));
		}
		return replace(start, end, "");
	}

	// The caller handles ordinary Insert typing, popup keys and modified shortcuts.
	key(s: string[], caret: number, key: string): Result {
		const visual = this.mode === "VISUAL" || this.mode === "V-LINE";
		const line = this.mode === "V-LINE";
		const p = visual ? this.head : normal(s, caret);
		const column = this.column;
		this.column = undefined;
		const pending = this.pending;
		this.pending = "";
		if (key === "Escape") {
			const insert = this.mode === "INSERT";
			this.mode = "NORMAL";
			return { cursor: insert && caret > 0 && s[caret - 1] !== "\n" ? caret - 1 : p };
		}
		if (this.mode === "INSERT") return;
		if (!visual && !pending && key === " ") {
			this.pending = "Space";
			return;
		}
		if (!visual && ((!pending && key === "Enter") || (pending === "Space" && key === "w"))) {
			this.reset();
			return "send";
		}
		if (key === "Enter" || pending === "Space") return;
		if (key === "u" || key === "Ctrl+r") {
			if (!pending && !visual) return key === "u" ? "undo" : "redo";
		}
		const raw = pending + key;
		// Both sides of an operator can carry a count: 2d3w.
		const match = /^([1-9]\d*)?([dcy])?([1-9]\d*)?(.*)$/u.exec(raw);
		if (!match) return;
		const [, a, op, b, command] = match;
		const count = a || b ? Math.min(999, (Number(a) || 1) * (Number(b) || 1)) : 0;
		const n = count || 1;
		if (visual && op && !command) return this.operate(s, op, selected(s, this.anchor, p, line), line);
		if (
			!command ||
			command === "g" ||
			/^[fFtT]$/.test(command) ||
			command === "r" ||
			((op || visual) && (command === "i" || command === "a"))
		) {
			if (raw.length < 14) this.pending = raw;
			return;
		}
		if ((op && command === op) || (!op && !visual && command === "D")) {
			const last = n === 1 ? p : (motion(s, p, "j", n - 1) ?? p);
			if (command === "D") return this.operate(s, "d", { start: p, end: endOf(s, last) });
			return this.operate(s, op, lines(s, p, last), true);
		}
		if ((op || visual) && /^[ia].$/u.test(command)) {
			const range = object(s, p, command.slice(1), command.startsWith("a"));
			if (!range) return;
			if (op) return this.operate(s, op, range);
			this.anchor = range.start;
			this.head = Math.max(range.start, range.end - 1);
			this.mode = "VISUAL";
			return { cursor: this.head, selection: range };
		}
		if (!op && (command === "v" || command === "V")) {
			const next = command === "v" ? "VISUAL" : "V-LINE";
			if (this.mode === next) {
				this.mode = "NORMAL";
				return { cursor: p };
			}
			if (!visual) this.anchor = p;
			this.head = p;
			this.mode = next;
			return this.highlight(s);
		}
		if (!op && !visual) {
			switch (command) {
				case "i":
				case "a":
				case "I":
				case "A": {
					this.mode = "INSERT";
					return {
						cursor:
							command === "I"
								? (motion(s, p, "^", 1) ?? p)
								: command === "A"
									? endOf(s, p)
									: command === "a"
										? Math.min(p + 1, endOf(s, p))
										: p,
					};
				}
				case "o":
				case "O": {
					const at = command === "o" ? endOf(s, p) : startOf(s, p);
					this.mode = "INSERT";
					return replace(at, at, "\n", at + Number(command === "o"));
				}
				case "x":
					return this.operate(s, "d", { start: p, end: Math.min(p + n, endOf(s, p)) });
				case "p":
				case "P": {
					const reg = this.register;
					if (!reg || reg.text.length * n > 1_000_000) return;
					const before = command === "P";
					if (reg.line) {
						const at = before ? startOf(s, p) : endOf(s, p);
						const body = Array(n).fill(reg.text).join("\n");
						return replace(at, at, before ? `${body}\n` : `\n${body}`, at + Number(!before));
					}
					const at = before ? p : Math.min(endOf(s, p), p + 1);
					return replace(at, at, reg.text.repeat(n), at + n * reg.size - 1);
				}
			}
			if (/^r.$/u.test(command) && p + n <= endOf(s, p) && !s.slice(p, p + n).includes("\ufffc"))
				return replace(p, p + n, command.slice(1).repeat(n), p + n - 1);
		}
		if (visual && command === "x") return this.operate(s, "d", selected(s, this.anchor, p, line), line);

		let move = command;
		let from = p;
		if (/^[fFtT].$/u.test(command)) {
			move = command.charAt(0);
			this.find = { key: move, char: command.slice(1) };
		} else if (command === ";" || command === ",") {
			if (!this.find) return;
			const k = this.find.key;
			move = command === ";" ? k : k === k.toLowerCase() ? k.toUpperCase() : k.toLowerCase();
			if (move === "t" || move === "T") from += move === "t" ? 1 : -1;
		}
		if (!op && (move === "j" || move === "k")) this.column = column ?? p - startOf(s, p);
		const to = motion(s, from, move, count, this.find, this.column);
		if (to === undefined) return;
		if (op) {
			if ((move === "j" || move === "k") && p === to) return;
			if (["j", "k", "gg", "G"].includes(move)) return this.operate(s, op, lines(s, p, to), true);
			let end = Math.max(p, to);
			if (["e", "$", "f", "F", "t", "T"].includes(move) && s[end] !== "\n") end = Math.min(s.length, end + 1);
			if (move === "w" && to > p) {
				// cw keeps trailing spaces. dw ending at the next line's first word
				// should leave that line and its indentation intact.
				const lineStart = startOf(s, to);
				if (op === "c" && s[p]?.trim()) {
					while (end > p && !s[end - 1]?.trim()) end--;
				} else if (lineStart > p && !s.slice(lineStart, to).join("").trim()) end = lineStart - 1;
			}
			return this.operate(s, op, { start: Math.min(p, to), end });
		}
		this.head = normal(s, to);
		return visual ? this.highlight(s) : { cursor: this.head };
	}

	private highlight(s: string[]) {
		const selection = selected(s, this.anchor, this.head, this.mode === "V-LINE");
		if (this.mode === "V-LINE" && selection.end < s.length) selection.end++;
		return { cursor: this.head, selection };
	}
}
