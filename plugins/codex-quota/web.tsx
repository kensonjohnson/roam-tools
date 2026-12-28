import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { Codex, Quota, type Weekly } from "./contract.ts";
import { color, countdown } from "./display.ts";
import styles from "./footer.module.css";
import { quotaPlugin } from "./plugin.ts";

const messages = quotaPlugin.messages({
	en: {
		reset: (when: string) => `resets ${when}`,
		detail: (name: string) => `${name}: weekly Codex quota remaining`,
		unavailable: "Weekly Codex quota unavailable",
	},
	de: {
		reset: (when: string) => `Reset in ${when}`,
		detail: (name: string) => `${name}: verbleibendes Codex-Wochenkontingent`,
		unavailable: "Codex-Wochenkontingent nicht verfügbar",
	},
});
export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: "kenson.quota.weekly", component: Footer });
	self.contribute(Translations, messages.translations);
});
function Footer({ where: { session, workspace } }: ComposerButtonProps) {
	const providers = useThings(workspace, { kind: Codex });
	const row =
		session && providers.kind === "ready"
			? providers.rows.findLast((r) => !r.hidden && r.ticks.includes("manage"))
			: undefined;
	const hold = useHeld(Quota, row ? { workspace: row.from ?? workspace, thing: row.thing } : undefined, ["weekly"]);
	if (!row || hold.kind !== "ready") return null;
	return <QuotaLabel weekly={hold.held.data.weekly} name={row.name} />;
}
export function QuotaLabel({ weekly, name }: { weekly: Weekly | null; name: string }) {
	const { t } = useMessages(messages);
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60000);
		return () => clearInterval(timer);
	}, []);
	const value = weekly?.resetAt && weekly.resetAt <= now ? null : weekly;
	const reset = value?.resetAt ? ` · ${t("reset", countdown(value.resetAt, now))}` : "";
	const tone = value ? color(value, now) : "secondary";
	return (
		<span
			title={value ? `${t("detail", name)}${reset}` : t("unavailable")}
			className={styles.quota}
			style={{ color: `var(--semantic-color-text-${tone})` }}
		>
			{value ? `Codex ${value.remaining}%` : "Codex —"}
			{reset && <span className={styles.reset}>{reset}</span>}
		</span>
	);
}
