// Positions count graphemes, not UTF-16 units. Ranges exclude their end.
export type Span = { start: number; end: number };
export type Find = { key: string; char: string };
export function startOf(s: string[], p: number) {
	return p === 0 ? 0 : s.lastIndexOf("\n", p - 1) + 1;
}
export function endOf(s: string[], p: number) {
	const end = s.indexOf("\n", p);
	return end < 0 ? s.length : end;
}
export function normal(s: string[], p: number) {
	return p > 0 && (p === s.length || s[p] === "\n") && s[p - 1] !== "\n" ? p - 1 : p;
}
function first(s: string[], p: number) {
	let i = startOf(s, p);
	while (s[i] === " " || s[i] === "\t") i++;
	return i;
}
function kind(c: string | undefined) {
	if (c === undefined) return "end";
	return /\s/u.test(c) ? "space" : /[\p{L}\p{N}_]/u.test(c) ? "word" : "punctuation";
}
function word(s: string[], p: number, key: string) {
	if (key === "b") {
		while (p > 0 && kind(s[p - 1]) === "space") p--;
		if (p > 0) p--;
		while (p > 0 && kind(s[p - 1]) === kind(s[p])) p--;
	} else if (key === "w") {
		const type = kind(s[p]);
		while (p < s.length && kind(s[p]) === type) p++;
		while (kind(s[p]) === "space") p++;
	} else {
		if (p + 1 < s.length) p++;
		while (p + 1 < s.length && kind(s[p]) === "space") p++;
		while (p + 1 < s.length && kind(s[p + 1]) === kind(s[p])) p++;
	}
	return p;
}
export function motion(s: string[], p: number, key: string, count: number, find?: Find, column?: number) {
	const n = count || 1;
	switch (key) {
		case "h":
			return Math.max(startOf(s, p), p - n);
		case "l":
			return Math.min(endOf(s, p), p + n);
		case "0":
			return startOf(s, p);
		case "^":
			return first(s, p);
		case "$":
			return normal(s, endOf(s, p));
		case "gg":
		case "G": {
			if (!count && key === "G") return first(s, s.length);
			let i = 0;
			for (let j = 1; j < n && i < s.length; j++) i = Math.min(s.length, endOf(s, i) + 1);
			return first(s, i);
		}
		case "j":
		case "k": {
			const col = column ?? p - startOf(s, p);
			for (let i = 0; i < n; i++) {
				if (key === "j") {
					const end = endOf(s, p);
					if (end === s.length) break;
					p = Math.min(end + 1 + col, endOf(s, end + 1));
				} else {
					const start = startOf(s, p);
					if (!start) break;
					p = Math.min(start - 1, startOf(s, start - 1) + col);
				}
			}
			return normal(s, p);
		}
		case "w":
		case "b":
		case "e":
			for (let i = 0; i < n; i++) {
				const next = word(s, p, key);
				if (next === p) break;
				p = next;
			}
			return p;
		case "f":
		case "t":
		case "F":
		case "T": {
			if (!find) return;
			const dir = key === "f" || key === "t" ? 1 : -1;
			const till = key === "t" || key === "T";
			for (let i = 0; i < n; i++) {
				do {
					p += dir;
					if (s[p] === undefined || s[p] === "\n") return;
				} while (s[p] !== find.char);
			}
			return till ? p - dir : p;
		}
	}
}

export function object(s: string[], p: number, key: string, around: boolean): Span | undefined {
	if (key === "w") {
		if (s[p] === undefined || s[p] === "\n") return;
		let start = p,
			end = p + 1;
		while (start > 0 && s[start - 1] !== "\n" && kind(s[start - 1]) === kind(s[p])) start--;
		while (end < s.length && s[end] !== "\n" && kind(s[end]) === kind(s[p])) end++;
		if (around) {
			const last = end;
			while (s[end] === " " || s[end] === "\t") end++;
			if (last === end) while (s[start - 1] === " " || s[start - 1] === "\t") start--;
		}
		return { start, end };
	}
	const quotes = ['"', "'", "\x60"];
	const pair = ["()", "[]", "{}", "<>"].find((pair) => pair.includes(key));
	if (!pair && !quotes.includes(key)) return;
	const stack: number[] = [];
	const quote = !pair;
	const limit = quote ? endOf(s, p) : s.length;
	for (let i = quote ? startOf(s, p) : 0; i < limit; i++) {
		if (quote && s[i] === "\\") {
			i++;
			continue;
		}
		if (s[i] === (pair?.[0] ?? key) && (!quote || !stack.length)) stack.push(i);
		else if (s[i] === (pair?.[1] ?? key)) {
			const start = stack.pop();
			if (start !== undefined && start <= p && p <= i)
				return around ? { start, end: i + 1 } : { start: start + 1, end: i };
		}
	}
}
