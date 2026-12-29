import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	ForumIcon,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { useMemo } from "react";
import { Connection, flow } from "./contract.ts";
import { createAppUrl } from "./manifest.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, Connection, {
		views: [],
		configuration: true,
		title: messages.message("title"),
		hiddenLine: messages.message("hidden"),
		icon: ForumIcon,
		settings: { component: Settings, read: ["team"] },
	});
	self.contribute(Translations, messages.translations);
});
export function Settings({ held, thing, readOnly }: ThingSettingsProps<typeof Connection, ["team"]>) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const manage = readOnly ? undefined : held.can.manage;
	const { team } = held.data;
	const forThing = useMemo(
		() =>
			manage && {
				thing,
				...(team ? { target: "reconnect" } : {}),
				start: (_method: string, ctx: Context) => manage.startSignIn({}, ctx),
			},
		[manage, thing, team],
	);
	return (
		<Stack gap="small">
			<Text>{t("note")}</Text>
			<Text>{team ? t("connected", team) : t("absent")}</Text>
			{manage && forThing && (
				<>
					{!team && <Text>{t("hint")}</Text>}
					<SignInForm
						name="Slack"
						flow={flow}
						label={team ? t("reconnect") : t("signIn")}
						forThing={forThing}
						onDone={(attempt) => void action.run((ctx) => manage.signIn({ attempt }, ctx))}
					/>
					{team ? (
						<Button
							disabled={action.pending}
							onClick={() => void action.run((ctx) => manage.disconnect({}, ctx))}
						>
							{t("disconnect")}
						</Button>
					) : (
						<a href={createAppUrl()} target="_blank" rel="noopener noreferrer">
							{t("create")}
						</a>
					)}
				</>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
