import { slackPlugin } from "./plugin.ts";
export const messages = slackPlugin.messages({
	en: {
		title: "Slack Reader",
		hidden: "Agents here and below cannot read Slack through this connection.",
		read: "See connection status",
		use: "Read public Slack messages",
		manage: "Manage Slack sign-in",
		note: "Participant agents here and below can read public channels as the signed-in user. Results may reach model providers and session participants. Only connect in a trusted place.",
		create: "Create a read-only Slack app",
		hint: "Use a dedicated app. Sign in with the Client ID from Basic Information, not a secret. Choose the intended workspace in Slack.",
		connected: (team: string) => `Connected to Slack workspace ${team}.`,
		absent: "Not connected.",
		signIn: "Sign in to Slack",
		disconnect: "Disconnect",
		conflict:
			"Connection changed or belongs to another Slack workspace. Use a separate connection for each workspace.",
	},
	de: {
		title: "Slack Reader",
		hidden: "Agenten hier und darunter können Slack über diese Verbindung nicht lesen.",
		read: "Verbindungsstatus sehen",
		use: "Öffentliche Slack-Nachrichten lesen",
		manage: "Slack-Anmeldung verwalten",
		note: "Agenten mit Teilnehmerrechten hier und darunter können öffentliche Kanäle als angemeldete Person lesen. Ergebnisse können Modellanbieter und Sitzungsteilnehmer erreichen. Nur an einem vertrauenswürdigen Ort verbinden.",
		create: "Slack-App mit Lesezugriff erstellen",
		hint: "Eine eigene App verwenden. Mit der Client-ID aus Basic Information anmelden, nicht mit einem Geheimnis. In Slack den richtigen Workspace auswählen.",
		connected: (team: string) => `Mit Slack-Workspace ${team} verbunden.`,
		absent: "Nicht verbunden.",
		signIn: "Bei Slack anmelden",
		disconnect: "Trennen",
		conflict:
			"Verbindung geändert oder einem anderen Slack-Workspace zugeordnet. Für jeden Workspace eine eigene Verbindung verwenden.",
	},
});
