import { Button, IconButton } from "@earendil-works/elanor-react";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	ErrorLine,
	RefreshIcon,
	useAction,
	useHeld,
	useMe,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useState } from "react";
import { type Change, Dashboard, type Report } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./pane.module.css";

const read = [] as const;
export function Pane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const me = useMe();
	const location = useConversationLocation(session, conversation);
	const devices = useThings(session, { kind: ThisDevice });
	if (me?.kind !== "person" || !me.owner) return <p>{t("owners")}</p>;
	if (location.kind === "loading" || devices.kind === "loading") return <p>{t("loading")}</p>;
	const chosen = location.kind === "ready" ? location.chosen : null;
	const folder =
		chosen && devices.kind === "ready" && devices.rows.some((r) => String(r.thing) === chosen.machine)
			? chosen.folder
			: null;
	return <Live key={folder} folder={folder} />;
}

function Live({ folder }: { folder: string | null }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Dashboard, {}, read);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const action = useAction(held);
	const [report, setReport] = useState<Report>();
	const [notice, setNotice] = useState<"failed" | "submitted" | "invalid">();
	const load = async (change?: Change) => {
		if (!api || action.pending) return;
		const result = await action.run(async (ctx) => {
			if (change) setNotice(await api.manage(change, ctx));
			return api.report({ folder }, ctx);
		});
		if (result.kind === "done") setReport(result.value);
	};
	const refresh = useEffectEvent(() => {
		if (!document.hidden) void load();
	});
	useEffect(() => {
		if (!api) return;
		refresh();
		const timer = setInterval(refresh, 60000);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [api]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (!api && hold.kind !== "loading") return <p>{t("owners")}</p>;
	return (
		<div className={styles.pane} data-gortex-pane="">
			<header>
				<strong>{t("device")}</strong>
				<IconButton
					aria-label={t("refresh")}
					disabled={action.pending}
					onClick={() => {
						setNotice(undefined);
						void load();
					}}
				>
					<RefreshIcon />
				</IconButton>
			</header>
			<ErrorLine text={action.error} />
			{notice && <output>{t(notice)}</output>}
			{report && api ? (
				<View folder={folder} report={report} pending={action.pending} change={load} />
			) : (
				!action.error && t("loading")
			)}
		</div>
	);
}
const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 });
const tabs = ["overview", "repositories", "usage"] as const;
type Repository = NonNullable<Report["repos"]>[number];
function freshness(r: Repository) {
	return !r.indexed ? "indexing" : r.stale ? "stale" : "current";
}
function uptime(s: number) {
	return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h ${Math.floor(s / 60) % 60}m`;
}

type Actions = { pending: boolean; change: (c: Change) => void };
function Controls({ path, track, pending, change }: { path: string; track?: boolean } & Actions) {
	const { t } = useMessages(messages);
	const [action, ask] = useState<Change["action"]>();
	const button = (value: Change["action"]) => (
		<Button disabled={pending} onClick={() => ask(value)}>
			{t(value)}
		</Button>
	);
	if (!action)
		return (
			<div className={styles.actions}>
				{track ? (
					button("track")
				) : (
					<>
						{button("reindex")}
						{button("untrack")}
					</>
				)}
			</div>
		);
	return (
		<div className={styles.confirm}>
			<p>{t(`${action}Note` as const)}</p>
			<code>{path}</code>
			<div className={styles.actions}>
				<Button onClick={() => ask(undefined)}>{t("cancel")}</Button>
				<Button
					disabled={pending}
					onClick={() => {
						ask(undefined);
						change({ action, path });
					}}
				>
					{t("confirm")} {t(action)}
				</Button>
			</div>
		</div>
	);
}

export function View({
	folder,
	report,
	pending,
	change,
}: {
	folder: string | null;
	report: Report;
} & Actions) {
	const { t } = useMessages(messages);
	const [tab, setTab] = useState<(typeof tabs)[number]>("overview");
	const [period, setPeriod] = useState("Last 7 days");
	const { daemon, installed, repos, periods } = report;
	const current = repos?.find((r) => r.path === report.current);
	const bucket = periods?.find((p) => p.label === period) ?? periods?.[0];
	const saved = bucket?.tokens_saved ?? 0;
	const total = saved + (bucket?.tokens_returned ?? 0);

	return (
		<>
			<nav>
				{tabs.map((name) => (
					<button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>
						{t(name)}
					</button>
				))}
			</nav>
			{tab !== "usage" && (
				<section>
					<h3>{t("folder")}</h3>
					{folder ? (
						<>
							<strong>{current?.name ?? folder.split(/[\\/]/).pop()}</strong>
							<p>{folder}</p>
						</>
					) : (
						<p>{t("elsewhere")}</p>
					)}
					{!repos ? (
						<p>{t("repoError")}</p>
					) : current ? (
						<span>{t(freshness(current))}</span>
					) : (
						folder && <p>{t("notTracked")}</p>
					)}
					{folder && report.trackable && (
						<Controls key={tab} path={folder} track pending={pending} change={change} />
					)}
				</section>
			)}
			{tab === "repositories" && repos && (
				<>
					<p>{t(repos.length ? "base" : "noRepos")}</p>
					{repos.map((r) => (
						<Repo key={r.path} r={r} pending={pending} change={change} />
					))}
				</>
			)}
			{tab !== "repositories" && (
				<section>
					{bucket ? (
						<>
							<header>
								<strong>{t("scope")}</strong>
								<select
									aria-label={t("period")}
									value={bucket.label}
									onChange={(e) => setPeriod(e.target.value)}
								>
									{periods?.map((b) => (
										<option key={b.label}>{b.label}</option>
									))}
								</select>
							</header>
							<header>
								<b title={number.format(saved)}>{compact.format(saved)}</b>
								{total > 0 && <span>{((saved / total) * 100).toFixed(1)}%</span>}
							</header>
							{t("saved")}
							<progress aria-label={t("saved")} value={saved} max={total || 1} />
							<dl>
								<dt>{t("returned")}</dt>
								<dd>{number.format(bucket.tokens_returned)}</dd>
								<dt>{t("calls")}</dt>
								<dd>{number.format(bucket.calls_counted)}</dd>
							</dl>
							{tab === "usage" && <ToolUsage bucket={bucket} />}
						</>
					) : (
						t("noUsage")
					)}
				</section>
			)}
			{tab === "overview" && (
				<section>
					<header>
						<strong>{t("daemon")}</strong>
						{daemon && <span>{t(daemon.ready ? "ready" : "warming")}</span>}
					</header>
					{!daemon && <p>{t("daemonError")}</p>}
					<dl>
						<dt>{t("installed")}</dt>
						<dd>{installed ?? "?"}</dd>
						{daemon && (
							<>
								<dt>{t("running")}</dt>
								<dd>{daemon.version}</dd>
								<dt>{t("uptime")}</dt>
								<dd>{uptime(daemon.uptime)}</dd>
								<dt>{t("memory")}</dt>
								<dd>{(daemon.rss / 2 ** 30).toFixed(2)} GiB</dd>
								<dt>{t("connections")}</dt>
								<dd>{daemon.sessions}</dd>
							</>
						)}
					</dl>
					{daemon?.stale && <p>{t("outdated")}</p>}
				</section>
			)}
		</>
	);
}

function Repo({ r, pending, change }: { r: Repository } & Actions) {
	const { t } = useMessages(messages);
	return (
		<details>
			<summary>
				{r.name}
				<span>{t(freshness(r))}</span>
			</summary>
			<p>{r.path}</p>
			<dl>
				{r.graph && (
					<>
						<dt>{t("files")}</dt>
						<dd>{number.format(r.graph.files)}</dd>
						<dt>{t("nodes")}</dt>
						<dd>{number.format(r.graph.nodes)}</dd>
						<dt>{t("edges")}</dt>
						<dd>{number.format(r.graph.edges)}</dd>
					</>
				)}
				{r.last && (
					<>
						<dt>{t("last")}</dt>
						<dd>{new Date(r.last).toLocaleString()}</dd>
					</>
				)}
				{r.saved !== null && (
					<>
						<dt>{t("savedAll")}</dt>
						<dd>{number.format(r.saved)}</dd>
					</>
				)}
			</dl>
			<Controls path={r.path} pending={pending} change={change} />
		</details>
	);
}

function ToolUsage({ bucket }: { bucket: NonNullable<Report["periods"]>[number] }) {
	const { t } = useMessages(messages);
	return (
		<>
			<h3>{t("tools")}</h3>
			{!bucket.calls_counted && <p>{t("empty")}</p>}
			{bucket.per_tool
				.toSorted((a, b) => b.tokens_saved - a.tokens_saved)
				.map((tool) => (
					<div key={tool.tool}>
						<header>
							<code>{tool.tool}</code>
							<span>{t("toolStats", number.format(tool.calls_counted), compact.format(tool.tokens_saved))}</span>
						</header>
						<progress aria-label={tool.tool} value={tool.tokens_saved} max={bucket.tokens_saved || 1} />
					</div>
				))}
			<p>{t("estimate")}</p>
		</>
	);
}
