type Message = {
	readonly role: string;
	readonly stopReason?: string;
	readonly durationMs?: number;
	readonly usage?: { readonly output: number };
};

function positive(value: number | undefined): value is number {
	return value !== undefined && Number.isFinite(value) && value > 0;
}

// Walk the current view newest first. Tool execution and time between requests never enter the denominator.
export function responseRates(entries: readonly { readonly model?: readonly Message[] }[]) {
	let last = 0;
	let tokens = 0;
	let elapsed = 0;
	let count = 0;
	entriesLoop: for (let i = entries.length - 1; i >= 0; i--) {
		const messages = entries[i]?.model;
		if (!messages) continue;
		for (let j = messages.length - 1; j >= 0; j--) {
			const message = messages[j];
			if (message?.role !== "assistant") continue;
			const { stopReason, durationMs, usage } = message;
			if (stopReason !== "stop" && stopReason !== "toolUse" && stopReason !== "length") continue;
			const output = usage?.output;
			if (!positive(output) || !positive(durationMs)) continue;
			if (count === 0) last = (output * 1000) / durationMs;
			tokens += output;
			elapsed += durationMs;
			if (++count === 10) break entriesLoop;
		}
	}
	return count === 0 ? undefined : { last, average: (tokens * 1000) / elapsed, count };
}
