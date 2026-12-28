import { browserPlugin } from "./plugin.ts";
export const messages = browserPlugin.messages({
	en: {
		title: "Browser Tools",
		hidden: "No browser automation here.",
		read: "See browser status",
		use: "Drive headless Chromium on This device",
		manage: "Approve a window and return control",
		note: "Use in trusted sessions only. Agents can browse sites and local services on This device. Named profiles keep login data for this session.",
		admin: "Only a human Admin can respond to this request.",
		idle: "No active browser. Handoff requests expire after 15 minutes. Ask the agent for a new request if needed.",
		headless: "Running headlessly.",
		pending:
			"Browser Tools: approval requested (expires after 15 minutes). Opening a window restarts Chromium on This device with a blank tab. Unsaved state will be lost. Navigate to the site yourself.",
		manual:
			"Automation is paused. Returning control restarts Chromium headlessly, closes all tabs and lets the agents use your signed-in profile. Finish sensitive work first. Stopping instead, or 15 minutes of inactivity, locks a saved profile for manual recovery.",
		busy: "Browser operation in progress.",
		failed:
			"Browser closure could not be verified. Dismiss this notice and check for a running process before recovering the profile.",
		open: "Approve and open window",
		resume: "Close window and return control",
		deny: "Decline and stay headless",
		stop: "Stop browser",
		dismiss: "Dismiss notice",
		error: "Browser operation failed. Check access, Chromium installation and profile availability.",
		profile: (value: string) => `Profile: ${value}`,
	},
	de: {
		title: "Browserwerkzeuge",
		hidden: "Keine Browserautomatisierung hier.",
		read: "Browserstatus ansehen",
		use: "Chromium auf diesem Gerät im Hintergrund steuern",
		manage: "Fenster genehmigen und Steuerung zurückgeben",
		note: "Nur in vertrauenswürdigen Sitzungen verwenden. Agenten können Webseiten und lokale Dienste auf diesem Gerät aufrufen. Benannte Profile behalten Anmeldedaten für diese Sitzung.",
		admin: "Nur eine Person mit Adminrechten kann diese Anfrage beantworten.",
		idle: "Kein aktiver Browser. Anfragen verfallen nach 15 Minuten. Bitte den Agenten bei Bedarf um eine neue Anfrage.",
		headless: "Läuft im Hintergrund.",
		pending:
			"Browserwerkzeuge: Freigabe angefordert (verfällt nach 15 Minuten). Das Öffnen eines Fensters startet Chromium auf diesem Gerät mit einem leeren Tab neu. Ungespeicherte Änderungen gehen verloren. Bitte selbst zur Website navigieren.",
		manual:
			"Automatisierung pausiert. Die Rückgabe startet Chromium im Hintergrund neu, schließt alle Tabs und gibt den Agenten Zugriff auf dein angemeldetes Profil. Schließe vertrauliche Arbeiten vorher ab. Stoppen oder 15 Minuten Inaktivität sperren gespeicherte Profile bis zur manuellen Wiederherstellung.",
		busy: "Browser ist beschäftigt.",
		failed:
			"Das Schließen konnte nicht bestätigt werden. Prüfe vor der Wiederherstellung, ob der Browser noch läuft.",
		open: "Genehmigen und Fenster öffnen",
		resume: "Fenster schließen und Steuerung zurückgeben",
		deny: "Ablehnen und im Hintergrund bleiben",
		stop: "Browser stoppen",
		dismiss: "Hinweis schließen",
		error: "Browseraktion fehlgeschlagen. Prüfe Zugriff, Chromium-Installation und Profil.",
		profile: (value: string) => `Profil: ${value}`,
	},
});
