import { gortex } from "./plugin.ts";
export const messages = gortex.messages({
	en: {
		title: "Gortex",
		hidden: "Gortex briefing and read guidance are disabled here. MCP tools are configured separately.",
		use: "Use Gortex guidance",
		edit: "Change read guidance",
		note: "Requires the gortex MCP server in mcp.json. Runs gortex hook where agents work. Gortex sees paths, search terms and shell commands. Hiding this setting does not disable MCP.",
		mode: "Read guidance",
		deny: "Deny reads when Gortex requests it",
		enrich: "Enrich tool results",
		nudge: "Nudge toward graph tools",
		"consult-unlock": "Allow reads after consulting Gortex",
		brief: "Briefing only",
	},
});
