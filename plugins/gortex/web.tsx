import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	SearchIcon,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Guidance, modes } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Guidance, {
		views: [],
		configuration: true,
		hiddenLine: messages.message("hidden"),
		title: messages.message("title"),
		icon: SearchIcon,
		settings: { component: Settings, read: ["mode"] },
	});
});
export function Settings({ held, readOnly }: ThingSettingsProps<typeof Guidance, ["mode"]>) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const edit = held.can.edit;
	return (
		<Stack gap="small">
			<Text>{t("note")}</Text>
			<label>
				{t("mode")}{" "}
				<select
					aria-label={t("mode")}
					value={held.data.mode}
					disabled={!edit || readOnly || action.pending}
					onChange={(event) => {
						const mode = modes.find((value) => value === event.currentTarget.value);
						if (edit && mode) void action.run((ctx) => edit.setMode(mode, ctx));
					}}
				>
					{modes.map((mode) => (
						<option key={mode} value={mode}>
							{t(mode)}
						</option>
					))}
				</select>
			</label>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
