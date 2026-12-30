import type { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { type Overrides, type Task, tasks } from "./contract.ts";

type Choice = { family: string; thinking: ThinkingLevel };
export type Settings = Record<Task, Choice>;
export const defaults: Settings = {
	research: { family: "luna", thinking: "medium" },
	implementation: { family: "sol", thinking: "high" },
	review: { family: "sol", thinking: "high" },
	architecture: { family: "astra", thinking: "high" },
	debugging: { family: "astra", thinking: "high" },
};
const descriptions: Record<Task, string> = {
	research: "research, exploration and simple repetitive work",
	implementation: "implementation, testing and routine debugging",
	review: "code review",
	architecture: "architecture and design",
	debugging: "complex debugging",
};

// Roam gives the visible settings farthest first. An absent field always follows its parent.
export function effective(layers: readonly Overrides[]): Settings {
	const result = { ...defaults };
	for (const layer of layers)
		for (const task of tasks) {
			const row = layer[task];
			if (row) result[task] = { ...result[task], ...row };
		}
	return result;
}

type Catalog = { provider: string; models: readonly Pick<ModelInfo, "model" | "thinkingLevels">[] };
export function candidates(catalogs: readonly Catalog[]) {
	return catalogs
		.flatMap(({ provider, models }) =>
			models.flatMap(({ model, thinkingLevels }) => {
				const match = /^gpt-(\d+)(?:\.(\d+))?-([a-z][a-z0-9-]{0,39})$/.exec(model);
				if (!match) return [];
				return [
					{
						provider,
						model,
						thinkingLevels,
						family: match[3]!,
						major: Number(match[1]),
						minor: Number(match[2] ?? 0),
					},
				];
			}),
		)
		.sort(
			(a, b) =>
				b.major - a.major ||
				b.minor - a.minor ||
				a.provider.localeCompare(b.provider) ||
				a.model.localeCompare(b.model),
		);
}
export function resolve(choices: ReturnType<typeof candidates>, { family, thinking }: Choice) {
	const available = choices.filter((c) => c.thinkingLevels.includes(thinking));
	// Keep the original Codex-only fallback order, never silently lower thinking.
	const fallback = family === "sol" ? ["astra", "luna"] : ["sol", "astra", "luna"];
	for (const name of [family, ...fallback]) {
		const choice = available.find((c) => c.family === name);
		if (choice) return choice;
	}
}

export function selection(catalogs: readonly Catalog[], settings: Settings = defaults) {
	const choices = candidates(catalogs);
	const lines: string[] = [];
	for (const task of tasks) {
		const choice = resolve(choices, settings[task]);
		if (!choice) continue;
		lines.push(
			`- ${descriptions[task]}: ${JSON.stringify({ provider: choice.provider, model: choice.model, thinking: settings[task].thinking })}`,
		);
	}
	if (!lines.length) return undefined;
	return [
		"When spawning subagents, pass an explicit model object. Prefer these available OpenAI Codex choices:",
		...lines,
		"Respect explicit user choices. For unlisted tasks or unavailable models, check pi__providers__model_provider__models. Do not change the main agent's model.",
	].join("\n");
}
