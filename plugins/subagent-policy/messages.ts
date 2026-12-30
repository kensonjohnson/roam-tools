import { policy } from "./plugin.ts";
export const messages = policy.messages({
	en: {
		title: "Subagent Policy",
		hidden: "No model recommendations for subagents here.",
		use: "Use subagent recommendations",
		edit: "Change subagent recommendations",
		note: "Suggest OpenAI Codex models when an agent delegates. These choices do not change the main model or decide when to delegate.",
		research: "Research & exploration",
		implementation: "Implementation & testing",
		review: "Code review",
		architecture: "Architecture & design",
		debugging: "Complex debugging",
		family: "Model family",
		thinking: "Thinking",
		inherit: (value: string) => `Inherit (${value})`,
		defaultValue: (value: string) => `Default (${value})`,
		missing: "No compatible model. This recommendation is omitted.",
		noModels: "No eligible OpenAI Codex models here.",
		loading: "Loading policy…",
		unavailable: "Could not load the inherited policy.",
		fallback: (model: string) => `Fallback: ${model}`,
	},
});
