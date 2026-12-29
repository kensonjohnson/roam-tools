import { Button } from "@earendil-works/elanor-react";
import { checkValue, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, InputRow, pageHold, SwitchRow, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	preferenceView,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect, useState } from "react";
import bold from "./fonts/FiraCodeNerdFontMono-Bold.woff2?url";
import regular from "./fonts/FiraCodeNerdFontMono-Regular.woff2?url";
import lines from "./fonts/RoamBoxLines.woff2?url";
import { messages } from "./messages.ts";
import { FontFamily, FontSize, Ligatures, MAX_SIZE, MIN_SIZE } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, TerminalStyle);
	const group = messages.message("group");
	preferenceView(self, {
		group,
		preference: FontFamily,
		title: messages.message("family"),
		description: messages.message("hint"),
		component: FamilyRow,
	});
	preferenceView(self, { group, preference: FontSize, title: messages.message("size"), component: SizeRow });
	preferenceView(self, {
		group,
		preference: Ligatures,
		title: messages.message("ligatures"),
		component: LigaturesRow,
	});
});

/** Roam disallows inline style tags. Keep the override on the element it measures, not individual rows. */
function TerminalStyle() {
	const [family] = usePreference(FontFamily);
	const [size] = usePreference(FontSize);
	const [ligatures] = usePreference(Ligatures);
	useLayoutEffect(() => {
		const sheet = new CSSStyleSheet();
		const boxes = family === FontFamily.default ? '"Roam Box Lines", ' : "";
		// WebKit can hide user-installed fonts. Use a distinct fallback name so local fonts still win.
		sheet.replaceSync(`
		@font-face {
			font-family: "Roam FiraCode Nerd Font Mono";
			src: url("${regular}") format("woff2");
			font-display: swap;
		}
		@font-face {
			font-family: "Roam FiraCode Nerd Font Mono";
			src: url("${bold}") format("woff2");
			font-weight: 700;
			font-display: swap;
		}
		@font-face {
			font-family: "Roam Box Lines";
			src: url("${lines}") format("woff2");
			unicode-range: U+2500-257F;
			font-weight: 400 700;
			font-display: swap;
		}
		[data-terminal] [data-terminal-screen] {
			font-family: ${boxes}"${CSS.escape(family)}", "Roam FiraCode Nerd Font Mono", monospace;
			-webkit-font-smoothing: antialiased;
			font-size: ${size}px;
			line-height: 1.25;
			font-variant-ligatures: ${ligatures ? "common-ligatures contextual" : "none"};
			/* Trigger Roam's ResizeObserver when the font loads or changes. */
			padding-inline-end: 0.125ch;
		}
		[data-terminal]:focus-within [data-terminal-screen] > [data-style="bar"] {
			inline-size: 1px;
		}`);
		document.adoptedStyleSheets.push(sheet);
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
		};
	}, [family, size, ligatures]);
	return null;
}

function FamilyRow(named: PreferenceControlProps) {
	const [family, set] = usePreference(FontFamily);
	const [draft, setDraft] = useState<string>();
	const { t } = useMessages(messages);
	const action = useAction();
	const next = draft?.trim() || FontFamily.default;
	const invalid = checkValue(FontFamily.schema, next) !== undefined;
	const save = async () => {
		if (draft === undefined || invalid || action.pending) return;
		const result = await action.run((ctx) => set(next, ctx));
		if (result.kind === "done") setDraft((current) => (current === draft ? undefined : current));
	};
	return (
		<>
			<InputRow
				{...named}
				value={draft ?? family}
				onChange={setDraft}
				onSubmit={save}
				end={
					draft !== undefined && (
						<Button disabled={invalid || action.pending} onClick={save}>
							{t("save")}
						</Button>
					)
				}
			/>
			{(invalid || action.error) && (
				<li>
					<ErrorLine text={invalid ? t("invalid") : action.error} />
				</li>
			)}
		</>
	);
}

const sizes = Array.from({ length: MAX_SIZE - MIN_SIZE + 1 }, (_, i) => ({
	value: MIN_SIZE + i,
	label: `${MIN_SIZE + i}px`,
}));

function SizeRow(named: PreferenceControlProps) {
	const [size, set] = usePreference(FontSize);
	return <PreferenceChoice {...named} value={size} options={sizes} onPick={set} />;
}

function LigaturesRow(named: PreferenceControlProps) {
	const [checked, set] = usePreference(Ligatures);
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
