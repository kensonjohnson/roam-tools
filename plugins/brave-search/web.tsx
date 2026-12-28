import { Button, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	SearchIcon,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ConnectionKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, ConnectionKind, {
		views: [],
		configuration: true,
		hiddenLine: messages.message("hidden"),
		title: messages.message("kindTitle"),
		icon: SearchIcon,
		settings: { component: Settings, read: ["configured"] },
	});
	self.contribute(Translations, messages.translations);
});

export function Settings({ held, thing, readOnly }: ThingSettingsProps<typeof ConnectionKind, ["configured"]>) {
	const { t } = useMessages(messages);
	const { configured } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	return (
		<Stack gap="small">
			<Text>{t("note")}</Text>
			<Text>{configured ? t("present") : t("absent")}</Text>
			{edit && (
				<KeyEditor
					key={thing}
					configured={configured}
					pending={action.pending}
					save={async (value) => {
						await action.run((ctx) => edit.setKey({ value }, ctx));
					}}
				/>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

function KeyEditor({
	configured,
	pending,
	save,
}: {
	configured: boolean;
	pending: boolean;
	save: (value: Uint8Array) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState("");
	async function submit(key: string) {
		const value = new TextEncoder().encode(key);
		setDraft("");
		try {
			await save(value);
		} finally {
			value.fill(0);
		}
	}
	return (
		<Stack gap="small">
			<Input
				aria-label={t("key")}
				placeholder={t("key")}
				type="password"
				autoComplete="off"
				maxLength={512}
				value={draft}
				disabled={pending}
				onChange={(e) => setDraft(e.currentTarget.value)}
			/>
			<Button disabled={pending || !draft.trim()} onClick={() => submit(draft.trim())}>
				{configured ? t("replace") : t("save")}
			</Button>
			{configured && (
				<Button disabled={pending} onClick={() => submit("")}>
					{t("clear")}
				</Button>
			)}
		</Stack>
	);
}
