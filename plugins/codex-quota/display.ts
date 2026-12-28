import type { Weekly } from "./contract.ts";

export function color({ remaining, resetAt }: Weekly, now: number) {
	if (!resetAt || resetAt <= now) return remaining < 20 ? "negative" : remaining <= 50 ? "warning" : "positive";
	const target = Math.min(100, (14 * (resetAt - now)) / 86400000);
	return remaining >= target ? "positive" : remaining >= target / 2 ? "warning" : "negative";
}

export function countdown(resetAt: number, now: number) {
	const minutes = Math.max(1, Math.floor((resetAt - now) / 60000));
	const hours = Math.floor(minutes / 60);
	if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
	if (hours) return `${hours}h ${minutes % 60}m`;
	return `${minutes}m`;
}
