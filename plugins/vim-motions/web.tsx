import { Composer } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SwitchRow, useAction } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, preferenceView, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { attach } from "./editor.ts";
import { VimEnabled, vimPlugin } from "./plugin.ts";

const messages = vimPlugin.messages({
	en: {
		group: "Message composer",
		title: "Vim motions",
		hint: "On desktop, press Esc for Normal mode and i for Insert mode. Enter sends in Normal mode and adds a line in Insert mode.",
	},
});
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceView(self, {
		preference: VimEnabled,
		group: messages.message("group"),
		title: messages.message("title"),
		description: messages.message("hint"),
		component: VimEnabledRow,
	});
	composerPart(self, { slot: "below", part: vimPlugin.id("mode"), component: Mode });
});

function VimEnabledRow(named: PreferenceControlProps) {
	const [checked, set] = usePreference(VimEnabled);
	const action = useAction();
	return (
		<>
			<SwitchRow
				{...named}
				checked={checked}
				disabled={action.pending}
				onChange={(on) => void action.run((ctx) => set(on, ctx))}
			/>
			{action.error && (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

function Mode({ where }: ComposerButtonProps) {
	const [enabled] = usePreference(VimEnabled);
	const { disabled, readOnly } = Composer.useStatus();
	return enabled && !disabled && !readOnly && matchMedia("(pointer: fine)").matches ? (
		<Indicator key={where.session} />
	) : null;
}

function Indicator() {
	const marker = useRef<HTMLElement>(null);
	const actions = Composer.useActions();
	const [mode, show] = useState("");
	useLayoutEffect(() => {
		const panel = marker.current?.closest("[data-composer-below]")?.previousElementSibling;
		const field = panel?.matches("[data-composer]")
			? panel.querySelector<HTMLElement>("[data-message][contenteditable=true]")
			: null;
		if (field) return attach(field, actions, show);
	}, [actions]);
	return (
		<small
			ref={marker}
			data-vim-mode=""
			aria-live="polite"
			style={{ fontFamily: "monospace", fontSize: "0.75rem", letterSpacing: "0.06em" }}
		>
			{mode}
		</small>
	);
}
