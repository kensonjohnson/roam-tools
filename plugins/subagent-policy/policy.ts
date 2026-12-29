import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";

const roles = [
	["exploration, research and simple repetitive work", "medium", ["luna", "sol", "astra"]],
	["implementation, tests, routine debugging and reviews", "high", ["sol", "astra", "luna"]],
	["architecture, difficult debugging and critical reviews", "high", ["astra", "sol", "luna"]],
] as const;

type Catalog = { provider: string; models: readonly Pick<ModelInfo, "model" | "thinkingLevels">[] };
export function selection(catalogs: readonly Catalog[]) {
	const choices = catalogs
		.flatMap(({ provider, models }) =>
			models.flatMap(({ model, thinkingLevels }) => {
				const match = /^gpt-(\d+)(?:\.(\d+))?-(luna|sol|astra)$/.exec(model);
				if (!match) return [];
				return [
					{
						provider,
						model,
						thinkingLevels,
						family: match[3],
						major: Number(match[1]),
						minor: Number(match[2] ?? 0),
					},
				];
			}),
		)
		.sort((a, b) => b.major - a.major || b.minor - a.minor || a.provider.localeCompare(b.provider));
	const lines: string[] = [];
	for (const [task, thinking, order] of roles) {
		for (const family of order) {
			const choice = choices.find((c) => c.family === family && c.thinkingLevels.includes(thinking));
			if (!choice) continue;
			lines.push(`- ${task}: ${JSON.stringify({ provider: choice.provider, model: choice.model, thinking })}`);
			break;
		}
	}
	if (!lines.length) return undefined;
	return [
		"When spawning subagents, pass an explicit model object. Prefer these available OpenAI Codex choices:",
		...lines,
		"Respect explicit user choices. Prefer the least expensive capable model and escalate when needed. For unlisted tasks or unavailable models, check pi__providers__model_provider__models. Do not change the main agent’s model.",
	].join("\n");
}
