import { Composer } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SwitchRow, useAction } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, preferenceView, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { attach } from "./editor.ts";
import { VimEnabled, vimPlugin } from "./plugin.ts";
import styles from "./status.module.css";

const messages = vimPlugin.messages({
	en: {
		group: "Message composer",
		title: "Vim motions",
		hint: "In Insert mode, Enter adds a line and Ctrl+Enter sends. Press Esc, jj or jk for Normal mode, where Enter or Space then w sends. Press i to start typing again.",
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
	composerPart(self, { slot: "controls", part: vimPlugin.id("mode"), component: Mode });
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
	const [position, locate] = useState("1:1");
	useLayoutEffect(() => {
		const field = marker.current
			?.closest("[data-composer-field]")
			?.querySelector<HTMLElement>("[data-message][contenteditable=true]");
		if (field) return attach(field, actions, show, locate);
	}, [actions]);
	const state = mode.split(" ")[0];
	return (
		<>
			<small ref={marker} className={styles.mode} data-vim-mode={state} aria-live="polite">
				{mode}
			</small>
			{mode && (
				<small className={styles.position} data-vim-position={state} title="Line:column">
					{position}
				</small>
			)}
		</>
	);
}
