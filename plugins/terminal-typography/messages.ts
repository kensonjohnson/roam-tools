import { typography } from "./plugin.ts";

export const messages = typography.messages({
	en: {
		group: "Terminal typography",
		family: "Font family",
		hint: "Use a monospace font installed on this device. Clear to reset.",
		invalid: "Enter one font family name, up to 100 characters, without CSS or double quotes.",
		save: "Save",
		size: "Font size",
		ligatures: "Programming ligatures",
	},
	de: {
		group: "Terminalschrift",
		family: "Schriftfamilie",
		hint: "Eine auf diesem Gerät installierte Festbreitenschrift verwenden. Zum Zurücksetzen leeren.",
		invalid: "Gib einen Schriftnamen mit bis zu 100 Zeichen ohne CSS oder doppelte Anführungszeichen ein.",
		save: "Speichern",
		size: "Schriftgröße",
		ligatures: "Programmierligaturen",
	},
});
