import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CodeIcon,
	ErrorLine,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { modes, Ponytail } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Ponytail, {
		views: [],
		configuration: true,
		hiddenLine: messages.message("hidden"),
		title: messages.message("title"),
		icon: CodeIcon,
		settings: { component: Settings, read: ["mode"] },
	});
});
export function Settings({ held, readOnly }: ThingSettingsProps<typeof Ponytail, ["mode"]>) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const edit = held.can.edit;
	const mode = held.data.mode;
	return (
		<Stack gap="small">
			<Text>{t("note")}</Text>
			<label>
				{t("mode")}{" "}
				<select
					aria-label={t("mode")}
					value={mode}
					disabled={readOnly || !edit || action.pending}
					onChange={(event) => {
						const next = modes.find((value) => value === event.currentTarget.value);
						if (edit && next) void action.run((ctx) => edit.setMode(next, ctx));
					}}
				>
					{modes.map((value) => (
						<option key={value} value={value}>
							{t(value)}
						</option>
					))}
				</select>
			</label>
			<Text>{t(`${mode}Hint` as const)}</Text>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
