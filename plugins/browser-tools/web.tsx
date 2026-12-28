import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, idOf, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	PublicIcon,
	plugin,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { BrowserKind, type Decision, type Status } from "./contract.ts";
import { messages } from "./messages.ts";

const pane = plugin("kenson.browser").sidePart<undefined>("handoff");

export default defineFacet((_host, self) => {
	thingPage(self, BrowserKind, {
		title: messages.message("title"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		hiddenLine: messages.message("hidden"),
		settings: { component: Settings, read: ["status"] },
	});
	composerPart(self, { slot: "below", part: "kenson.browser.handoff", component: Handoff });
	self.contribute(SessionParts, [
		sidePart({
			token: pane,
			title: messages.message("title"),
			icon: PublicIcon,
			component: ({ session }) => (
				<div
					data-browser-pane=""
					style={{ overflow: "auto", height: "100%", padding: "var(--semantic-dimension-space-padding-large)" }}
				>
					<SessionControls session={session} />
				</div>
			),
		}),
	]);
	self.contribute(Translations, messages.translations);
});
type Props = Pick<ThingSettingsProps<typeof BrowserKind, ["status"]>, "held" | "readOnly">;
// A configuration inherited from a project is read-only in Settings. Its live handoff
// belongs to the session, so open the Thing there as the person, not at its home.
function Handoff({ where: { session } }: ComposerButtonProps) {
	return session ? <SessionControls session={session} compact /> : null;
}
function SessionControls({ session, compact = false }: { session: SessionId; compact?: boolean }) {
	const { t } = useMessages(messages);
	const list = useThings(session, { kind: BrowserKind });
	const row = list.kind === "ready" ? list.rows.findLast((item) => !item.hidden) : undefined;
	const hold = useThing(BrowserKind, session, row && idOf(BrowserKind, row), ["status"]);
	if (list.kind === "loading" || (row && hold.kind === "loading")) return null;
	if (!compact && list.kind === "failed") return <ErrorLine text={list.error} />;
	if (!compact && hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (!row || hold.kind !== "ready") return compact ? null : <Text>{t("hidden")}</Text>;
	if (compact && !hold.held.can.manage) return null;
	return <Settings held={hold.held} readOnly={false} compact={compact} />;
}
function Settings({ held, readOnly, compact }: Props & { compact?: boolean }) {
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [failed, setFailed] = useState(false);
	const manage = readOnly ? undefined : held.can.manage;
	const { phase } = held.data.status;
	if (compact && phase !== "manual" && phase !== "pending" && phase !== "failed") return null;
	return (
		<Stack gap="small">
			{!compact && <Text>{t("note")}</Text>}
			{!readOnly && !manage && (phase === "pending" || phase === "manual") && <Text>{t("admin")}</Text>}
			<Controls
				status={held.data.status}
				pending={action.pending}
				decide={
					manage
						? (decision) => {
								setFailed(false);
								void action.run(async (ctx) => {
									const result = await manage.decide(decision, ctx);
									setFailed(result.kind === "error");
								});
							}
						: undefined
				}
			/>
			<ErrorLine text={failed ? t("error") : action.error} />
		</Stack>
	);
}
export function Controls({
	status,
	pending,
	decide,
}: {
	status: Status;
	pending: boolean;
	decide: ((decision: Decision) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const { phase, id, profile } = status;
	const button = (action: Decision["action"]) => (
		<Button data-browser-action={action} disabled={pending} onClick={() => decide?.({ action, id })}>
			{phase === "failed" ? t("dismiss") : t(action)}
		</Button>
	);
	return (
		<Stack gap="small">
			<Text>{t(phase)}</Text>
			{profile && <Text>{t("profile", profile)}</Text>}
			{decide && phase === "pending" && (
				<>
					{button("open")}
					{button("deny")}
				</>
			)}
			{decide && phase === "manual" && button("resume")}
			{decide &&
				(phase === "manual" || phase === "headless" || phase === "pending" || phase === "failed") &&
				button("stop")}
		</Stack>
	);
}
