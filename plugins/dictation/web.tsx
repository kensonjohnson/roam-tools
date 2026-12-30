import { Button, Composer, IconButton } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	PageConnection,
	StopCircleIcon,
	SwitchRow,
	useAction,
	useHeld,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, preferenceView, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prepare } from "./capture.ts";
import { Dictation, maxSeconds } from "./contract.ts";
import { inlinePreview } from "./inline.ts";
import { AutoStop, dictationPlugin } from "./plugin.ts";
import { type Problem, record, type Status } from "./recording.ts";

const messages = dictationPlugin.messages({
	en: {
		group: "Dictation",
		auto: "Stop after a pause",
		hint: "Finish dictation after about 2½ seconds without speech. Nothing is sent automatically.",
		manual: "Recording · manual stop",
		dictate: "Dictate in English",
		stop: "Stop dictation",
		cancel: "Cancel",
		dismiss: "Dismiss",
		preparing: "Preparing microphone…",
		recording: "Recording",
		finishing: "Finishing…",
		busy: "Another recording is in progress.",
		setup: "Run Dictation setup on the Mac hosting Pi, then try again.",
		microphone: "Microphone unavailable. Check permission and try again.",
		interrupted: "Dictation interrupted. Your draft is unchanged.",
		empty: "No speech detected.",
		slow: "Connection too slow for live dictation. Recording discarded.",
	},
});
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceView(self, {
		preference: AutoStop,
		group: messages.message("group"),
		title: messages.message("auto"),
		description: messages.message("hint"),
		component: AutoStopRow,
	});
	composerPart(self, { slot: "controls", part: dictationPlugin.id("mic"), component: Microphone });
	composerPart(self, { slot: "below", part: dictationPlugin.id("preview"), component: Panel });
});

function AutoStopRow(named: PreferenceControlProps) {
	const [checked, set] = usePreference(AutoStop);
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

// Keep the recording in the below slot: the phone's More menu unmounts its buttons on tap.
// Each mounted composer has its own actions, even in two panes showing the same conversation.
type Slot = { button?: ReactNode; show?: (button: ReactNode) => void };
const slots = new WeakMap<object, Slot>();
function useSlot() {
	const actions = Composer.useActions();
	let slot = slots.get(actions);
	if (!slot) {
		slot = {};
		slots.set(actions, slot);
	}
	return slot;
}
function Microphone() {
	const slot = useSlot();
	const [button, show] = useState<ReactNode>();
	useLayoutEffect(() => {
		slot.show = show;
		show(slot.button);
		return () => {
			delete slot.show;
		};
	}, [slot]);
	return button;
}
function Panel(props: ComposerButtonProps) {
	return <Recording key={JSON.stringify(props.where)} {...props} />;
}
function Recording({ insert }: ComposerButtonProps) {
	const slot = useSlot();
	const actions = Composer.useActions();
	const { disabled, readOnly } = Composer.useStatus();
	const { t } = useMessages(messages);
	const [autoStop] = usePreference(AutoStop);
	const [composer] = useState(() => crypto.randomUUID());
	const hold = useHeld(Dictation, { composer }, []);
	const service = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction(service);
	const connected = useRegistry(PageConnection) === "connected";
	const [status, setStatus] = useState<Status>();
	const [error, setError] = useState<Problem>();
	const active = useRef<ReturnType<typeof record> | undefined>(undefined);
	const controls = useRef<HTMLDivElement>(null);
	const preview = useRef<ReturnType<typeof inlinePreview>>(undefined);
	const [fallback, setFallback] = useState(false);
	const running = !!status;
	useLayoutEffect(() => {
		if (!running || !controls.current) return;
		const view = inlinePreview(controls.current, actions);
		preview.current = view;
		setFallback(!view);
		return () => {
			view?.close();
			preview.current = undefined;
		};
	}, [running, actions]);
	useLayoutEffect(() => {
		if (status?.text) preview.current?.show(status.text);
	}, [status?.text]);
	const cancel = useCallback(() => {
		const current = active.current;
		active.current = undefined;
		current?.cancel();
		setStatus(undefined);
	}, []);
	useLayoutEffect(() => {
		function interrupt() {
			if (!active.current) return;
			cancel();
			setError("interrupted");
		}
		function visibility() {
			if (document.hidden) interrupt();
		}
		window.addEventListener("pagehide", interrupt);
		document.addEventListener("visibilitychange", visibility);
		return () => {
			window.removeEventListener("pagehide", interrupt);
			document.removeEventListener("visibilitychange", visibility);
			active.current?.cancel();
			active.current = undefined;
		};
	}, [cancel]);
	const enabled = connected && service && !disabled && !readOnly;
	useLayoutEffect(() => {
		if (!enabled && active.current) {
			cancel();
			setError("interrupted");
		}
	}, [enabled, cancel]);
	function start() {
		if (active.current || !service || !enabled || document.hidden) return;
		setError(undefined);
		void overlap(async (ctx) => {
			const current = record(service, ctx, prepare, setStatus, autoStop);
			active.current = current;
			const { final, problem } = await current.done;
			if (active.current !== current) return;
			active.current = undefined;
			setStatus(undefined);
			setError(problem);
			if (final && !document.hidden) {
				if (preview.current?.changed()) setError("interrupted");
				else insert(final);
			}
		});
	}
	const recording = status?.phase === "recording";
	const label = recording ? t("stop") : t("dictate");
	useLayoutEffect(() => {
		slot.button = service ? (
			<IconButton
				data-dictation-mic=""
				type="button"
				hierarchy="tertiary"
				aria-label={label}
				title={label}
				disabled={!enabled || (!!status && !recording)}
				onClick={recording ? () => active.current?.stop() : start}
			>
				{recording ? (
					<StopCircleIcon />
				) : (
					<svg
						aria-hidden="true"
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
					>
						<rect x="9" y="2" width="6" height="13" rx="3" />
						<path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6" />
					</svg>
				)}
			</IconButton>
		) : null;
		slot.show?.(slot.button);
		return () => {
			delete slot.button;
			slot.show?.(null);
		};
	});
	if (!error && !status) return null;
	return (
		<div ref={controls} style={{ minWidth: 0, width: "100%" }}>
			<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
				{error ? (
					<>
						<span role="alert">{t(error)}</span>
						<Button hierarchy="tertiary" onClick={() => setError(undefined)}>
							{t("dismiss")}
						</Button>
					</>
				) : (
					status && (
						<>
							{recording && (
								<span
									aria-hidden="true"
									style={{ width: 9, height: 9, borderRadius: "50%", background: "#e45151" }}
								/>
							)}
							<output>{t(recording && status.manual ? "manual" : status.phase)}</output>
							{status.since > 0 && <Timer since={status.since} />}
							{recording && (
								<Button density="compact" onClick={() => active.current?.stop()}>
									{t("stop")}
								</Button>
							)}
							<Button density="compact" hierarchy="tertiary" onClick={cancel}>
								{t("cancel")}
							</Button>
						</>
					)
				)}
			</div>
			{status?.text && fallback && <Preview text={status.text} />}
		</div>
	);
}
function Timer({ since }: { since: number }) {
	const [seconds, set] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => set(Math.floor((Date.now() - since) / 1000)), 500);
		return () => clearInterval(timer);
	}, [since]);
	return (
		<span style={{ fontVariantNumeric: "tabular-nums" }}>
			{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} / {maxSeconds / 60}:00
		</span>
	);
}
function Preview({ text }: { text: string }) {
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (box.current) box.current.scrollTop = box.current.scrollHeight;
	});
	return (
		<div ref={box} style={{ maxHeight: "5em", overflow: "auto", overflowWrap: "anywhere" }}>
			{text}
		</div>
	);
}
