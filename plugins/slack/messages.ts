import { slackPlugin } from "./plugin.ts";
export const messages = slackPlugin.messages({
	en: {
		title: "Slack Reader",
		hidden: "Agents here and below cannot read Slack through this connection.",
		read: "See connection status",
		use: "Read Slack conversations and files",
		manage: "Manage Slack sign-in",
		note: "Participant agents here and below can read the signed-in user’s public and private channels, DMs and files. Results may reach model providers and session participants. Only connect in a trusted place.",
		create: "Create a read-only Slack app",
		hint: "Already have a Slack app from Pi CLI? Sign in with its Client ID from Basic Information. No client secret needed.",
		connected: (team: string) => `Connected to Slack workspace ${team}.`,
		absent: "Not connected.",
		signIn: "Sign in to Slack",
		reconnect: "Reconnect Slack",
		disconnect: "Disconnect",
		conflict:
			"Connection changed or belongs to another Slack workspace. Use a separate connection for each workspace.",
	},
	de: {
		title: "Slack Reader",
		hidden: "Agenten hier und darunter können Slack über diese Verbindung nicht lesen.",
		read: "Verbindungsstatus sehen",
		use: "Slack-Unterhaltungen und Dateien lesen",
		manage: "Slack-Anmeldung verwalten",
		note: "Agenten mit Teilnehmerrechten hier und darunter können als angemeldete Person öffentliche und private Kanäle, Direktnachrichten und Dateien lesen. Ergebnisse können Modellanbieter und Sitzungsteilnehmer erreichen. Nur an einem vertrauenswürdigen Ort verbinden.",
		create: "Slack-App mit Lesezugriff erstellen",
		hint: "Slack-App aus Pi CLI vorhanden? Mit der Client-ID aus Basic Information anmelden. Kein Client Secret erforderlich.",
		connected: (team: string) => `Mit Slack-Workspace ${team} verbunden.`,
		absent: "Nicht verbunden.",
		signIn: "Bei Slack anmelden",
		reconnect: "Slack erneut verbinden",
		disconnect: "Trennen",
		conflict:
			"Verbindung geändert oder einem anderen Slack-Workspace zugeordnet. Für jeden Workspace eine eigene Verbindung verwenden.",
	},
});
