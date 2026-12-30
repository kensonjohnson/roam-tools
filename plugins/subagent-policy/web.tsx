import { Text } from "@earendil-works/elanor-react";
import { defineFacet, type IdOf, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CodeIcon,
	ErrorLine,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeldEach,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type Change, Policy, tasks } from "./contract.ts";
import { messages } from "./messages.ts";
import { candidates, effective, resolve } from "./policy.ts";
import styles from "./settings.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Policy, {
		views: [],
		configuration: true,
		hiddenLine: messages.message("hidden"),
		title: messages.message("title"),
		icon: CodeIcon,
		settings: { component: Settings, read: ["overrides"] },
	});
});

const codex = builtInKindOf("openai-codex")!;
function useModels(workspace: WorkspaceId) {
	const place = useWorkspace(workspace, ["info"]);
	const info = place.kind === "ready" ? place.held.data.info : undefined;
	const models = useSessionModels(
		info?.present ? workspace : undefined,
		info?.present && info.kind === SessionWorkspace.name ? "own" : "new",
	);
	const providers = useThings(workspace, { kind: codex });
	const params =
		providers.kind === "ready"
			? providers.rows
					.filter((row) => !row.hidden)
					.map((row) => ({ workspace, thing: row.thing as IdOf<typeof codex> }))
			: [];
	const accounts = useHeldEach(codex.contract, params, ["info"]);
	const signedIn = new Set(
		params
			.filter((_, i) => {
				const hold = accounts[i];
				return hold?.kind === "ready" && hold.held.data.info.status === "signedIn";
			})
			.map(({ thing }) => thing),
	);
	if (
		place.kind === "loading" ||
		models.kind === "loading" ||
		providers.kind === "loading" ||
		accounts.some((h) => h.kind === "loading")
	)
		return;
	return candidates(models.kind === "ready" ? models.rows.filter((row) => signedIn.has(row.provider)) : []);
}

const label = (value: string) => (value === "xhigh" ? "XHigh" : value.charAt(0).toUpperCase() + value.slice(1));

export function Settings({ workspace, thing, held, readOnly }: ThingSettingsProps<typeof Policy, ["overrides"]>) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const edit = held.can.edit;
	const models = useModels(workspace);
	const list = useThings(workspace, { kind: Policy });
	const visible = list.kind === "ready" ? list.rows.filter((row) => !row.hidden) : [];
	const at = visible.findIndex((row) => row.thing === thing);
	const parents = useHeldEach(
		Policy.contract,
		visible.slice(0, Math.max(0, at)).map((row) => ({ workspace, thing: row.thing as IdOf<typeof Policy> })),
		["overrides"],
	);
	if (list.kind === "loading" || parents.some((p) => p.kind === "loading")) return <Text>{t("loading")}</Text>;
	const layers = parents.flatMap((p) => (p.kind === "ready" ? [p.held.data.overrides] : []));
	if (at < 0 || layers.length !== parents.length) return <Text>{t("unavailable")}</Text>;
	const inherited = effective(layers);
	const local = held.data.overrides;
	const values = effective([...layers, local]);
	const families = [...new Set(models?.map((m) => m.family))].sort();
	const disabled = readOnly || !edit || action.pending;
	function save(change: Change) {
		if (edit && !disabled) void action.run((ctx) => edit.set(change, ctx));
	}
	const reset = (value: string) => t(layers.length ? "inherit" : "defaultValue", label(value));
	return (
		<div className={styles.policy}>
			<p>{t("note")}</p>
			{models === undefined ? <Text>{t("loading")}</Text> : !models.length ? <Text>{t("noModels")}</Text> : null}
			<div className={styles.heading} aria-hidden="true">
				<span>{t("task")}</span>
				<span>{t("family")}</span>
				<span>{t("thinking")}</span>
			</div>
			{tasks.map((task) => {
				const current = values[task];
				const choice = models && resolve(models, current);
				const options = families.includes(current.family) ? families : [current.family, ...families];
				const levels = THINKING_LEVELS.filter(
					(level) =>
						level === current.thinking ||
						!models?.length ||
						models.some((m) => m.family === current.family && m.thinkingLevels.includes(level)),
				);
				return (
					<fieldset className={styles.task} aria-label={t(task)} key={task}>
						<div className={styles.name}>
							<strong>{t(task)}</strong>
							{models?.length ? (
								<small data-fallback={!choice || choice.family !== current.family || undefined}>
									{choice ? (
										choice.family === current.family ? (
											<code>{choice.model}</code>
										) : (
											t("fallback", choice.model)
										)
									) : (
										t("missing")
									)}
								</small>
							) : null}
						</div>
						<label>
							<span>{t("family")}</span>
							<select
								aria-label={`${t(task)}: ${t("family")}`}
								disabled={disabled}
								value={local[task]?.family ?? ""}
								onChange={(event) => save({ task, family: event.currentTarget.value || null })}
							>
								<option value="">{reset(inherited[task].family)}</option>
								{options.map((family) => (
									<option key={family} value={family}>
										{label(family)}
									</option>
								))}
							</select>
						</label>
						<label>
							<span>{t("thinking")}</span>
							<select
								aria-label={`${t(task)}: ${t("thinking")}`}
								disabled={disabled}
								value={local[task]?.thinking ?? ""}
								onChange={(event) =>
									save({
										task,
										thinking: THINKING_LEVELS.find((level) => level === event.currentTarget.value) ?? null,
									})
								}
							>
								<option value="">{reset(inherited[task].thinking)}</option>
								{levels.map((level) => (
									<option key={level} value={level}>
										{label(level)}
									</option>
								))}
							</select>
						</label>
					</fieldset>
				);
			})}
			<ErrorLine text={action.error} />
		</div>
	);
}
