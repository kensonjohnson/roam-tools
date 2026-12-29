import { ponytail } from "./plugin.ts";
export const messages = ponytail.messages({
	en: {
		title: "Ponytail",
		use: "Use Ponytail guidance",
		edit: "Change Ponytail guidance",
		hidden: "Ponytail adds no coding guidance here.",
		mode: "Coding guidance",
		off: "Off",
		lite: "Lite",
		full: "Full",
		ultra: "Ultra",
		offHint: "Omit the Ponytail prompt section. Separately installed skills still work.",
		liteHint: "Deliver what was requested and mention a simpler option if one exists.",
		fullHint: "Choose the smallest complete solution and test it.",
		ultraHint: "Also question unnecessary scope before implementing.",
		note: "Applies to coding tasks only. It does not intercept tool calls.",
	},
});
