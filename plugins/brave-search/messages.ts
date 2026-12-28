import { bravePlugin } from "./plugin.ts";
export const messages = bravePlugin.messages({
	en: {
		kindTitle: "Brave Search",
		hidden: "Disabled here: agents here and below cannot use this connection to search or read articles.",
		invalidKey: "Enter a Brave API key without spaces or line breaks.",
		tickRead: "See key status",
		tickUse: "Search and read public articles",
		tickEdit: "Manage API key",
		note: "Participants can read public articles. Adding a key lets them send queries to Brave and use your search quota.",
		present: "A Brave API key is saved.",
		absent: "No Brave API key saved.",
		key: "Brave API key",
		save: "Save key",
		replace: "Replace key",
		clear: "Remove key",
	},
	de: {
		kindTitle: "Brave Search",
		hidden:
			"Hier deaktiviert: Agenten hier und darunter können über diese Verbindung weder suchen noch Artikel lesen.",
		invalidKey: "Gib einen Brave-API-Schlüssel ohne Leerzeichen oder Zeilenumbrüche ein.",
		tickRead: "Schlüsselstatus sehen",
		tickUse: "Suchen und öffentliche Artikel lesen",
		tickEdit: "API-Schlüssel verwalten",
		note: "Teilnehmende können öffentliche Artikel lesen. Mit einem Schlüssel können sie Anfragen an Brave senden und dein Suchkontingent nutzen.",
		present: "Ein Brave-API-Schlüssel ist gespeichert.",
		absent: "Kein Brave-API-Schlüssel gespeichert.",
		key: "Brave-API-Schlüssel",
		save: "Schlüssel speichern",
		replace: "Schlüssel ersetzen",
		clear: "Schlüssel entfernen",
	},
});
