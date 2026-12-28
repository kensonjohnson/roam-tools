import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { Components, type ConversationView, componentOf, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	ComposerFooterView,
	type ComposerFooterViewProps,
	composerPart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import styles from "./footer.module.css";
import { messages } from "./messages.ts";
import { responseRates } from "./rates.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(ComposerFooterView, FooterRows, { replaces: true })]);
	composerPart(self, { slot: "footer", part: "kenson.stats.rate", component: Footer });
	self.contribute(Translations, messages.translations);
});

// Roam places footer contributions before this slot. Move only the controls above them,
// retaining native pickers, location controls, figure popovers and narrow-screen behavior.
function FooterRows(props: ComposerFooterViewProps) {
	const { BuiltIn } = props;
	return (
		<>
			<div className={styles.controls}>
				<BuiltIn {...props} figures={null} />
			</div>
			<BuiltIn {...props} pickers={null} location={null} />
		</>
	);
}

function Footer({ where: { session, conversation } }: ComposerButtonProps) {
	const params = session && conversation ? { session, conversation } : undefined;
	const hold = useHeld(AgentConversation, params, ["view"]);
	const view = hold.kind === "ready" ? (hold.held.data.view as ConversationView | null) : null;
	const entries = view?.entries;
	const rates = useMemo(() => entries && responseRates(entries), [entries]);
	return rates ? <RateLabel {...rates} /> : null;
}

export function RateLabel({ last, average, count }: NonNullable<ReturnType<typeof responseRates>>) {
	const { t } = useMessages(messages);
	const latest = Math.round(last);
	const mean = Math.round(average);
	return (
		<span title={t("detail", latest, mean, count)} className={styles.rate}>
			{t("rate", latest)}
			{count > 1 && <span className={styles.average}> · {t("average", mean)}</span>}
		</span>
	);
}
