import { sessionStatsPlugin } from "./plugin.ts";

export const messages = sessionStatsPlugin.messages({
	en: {
		rate: (last: number) => `${last} tok/s`,
		average: (rate: number) => `${rate} avg`,
		detail: (last: number, average: number, count: number) =>
			`Latest response: ${last} output tokens per second. ${count > 1 ? `${average} weighted average over ${count} recent responses. ` : ""}Includes initial wait, excludes tool execution.`,
	},
	de: {
		rate: (last: number) => `${last} Tok/s`,
		average: (rate: number) => `Ø ${rate}`,
		detail: (last: number, average: number, count: number) =>
			`Letzte Antwort: ${last} Ausgabetokens pro Sekunde. ${count > 1 ? `Gewichteter Durchschnitt der letzten ${count} Antworten: ${average}. ` : ""}Einschließlich anfänglicher Wartezeit, ohne Werkzeuglaufzeit.`,
	},
});
