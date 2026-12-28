import type { Weekly } from "./contract.ts";

const WEEK = 7 * 86400;
function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function parseWeekly(body: unknown, now = Date.now()): Weekly | null {
	if (!record(body)) return null;
	const extra = Array.isArray(body.additional_rate_limits) ? body.additional_rate_limits : [];
	for (const group of [body, ...extra]) {
		if (!record(group) || !record(group.rate_limit)) continue;
		for (const window of [group.rate_limit.primary_window, group.rate_limit.secondary_window]) {
			if (!record(window) || window.limit_window_seconds !== WEEK) continue;
			const { used_percent: used, reset_at: at, reset_after_seconds: after } = window;
			if (typeof used !== "number" || !Number.isFinite(used)) continue;
			const reset =
				typeof at === "number" && at > 0
					? at * 1000
					: typeof after === "number" && after >= 0
						? now + after * 1000
						: NaN;
			return {
				remaining: Math.min(100, Math.max(0, Math.round(100 - used))),
				resetAt: Number.isSafeInteger(reset) && reset > 0 && reset <= 8.64e15 ? reset : null,
			};
		}
	}
	return null;
}

// The account header comes from the same OAuth token as the Codex model request.
// This claim is not used to grant permissions; Roam checks those separately.
export async function fetchWeekly(token: string, signal: AbortSignal, request = fetch): Promise<Weekly | null> {
	try {
		const parts = token.split(".");
		if (parts.length !== 3 || !parts[1]) return null;
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
		const account = payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
		if (typeof account !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(account)) return null;
		signal.throwIfAborted();
		const response = await request("https://chatgpt.com/backend-api/wham/usage", {
			redirect: "error",
			signal,
			headers: {
				Authorization: `Bearer ${token}`,
				"ChatGPT-Account-Id": account,
				originator: "pi",
				"User-Agent": "pi quota footer",
			},
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			return null;
		}
		const chunks: Uint8Array[] = [];
		let size = 0;
		for await (const chunk of response.body) {
			size += chunk.byteLength;
			if (size > 128 * 1024) return null;
			chunks.push(chunk);
		}
		return parseWeekly(JSON.parse(Buffer.concat(chunks).toString()));
	} catch {
		return null;
	}
}
