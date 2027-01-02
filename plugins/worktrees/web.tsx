import { Button, CopyButton, IconButton, Input } from "@earendil-works/elanor-react";
import {
	type Context,
	checkValue,
	defineFacet,
	Translations,
	WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	CallSplitIcon,
	ChatBubbleIcon,
	type Command,
	command,
	ErrorLine,
	MakeElsewhere,
	pageHold,
	plugin,
	Recommended,
	RefreshIcon,
	SheetFrame,
	useAction,
	useCommand,
	useHeld,
	useLinks,
	useMessages,
	usePageView,
	useWorkspace,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { type ModalRouteProps, modalRouteView, openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import {
	type Creation,
	type Listing,
	type Options,
	type Related,
	type Review,
	SessionInWorktree,
	Worktrees,
} from "./contract.ts";
import { defaultRoot, destination } from "./destination.ts";
import { worktrees } from "./plugin.ts";
import styles from "./worktrees.module.css";

const messages = worktrees.messages({
	en: {
		shortcut: "Session in worktree",
		projectOnly: "To start a session in a worktree, open New… on a project.",
		manage: "Manage worktrees…",
		remove: "Remove",
		reviewTitle: "Remove worktree?",
		confirmRemove: "Remove worktree",
		cancel: "Cancel",
		removeKeeps: "This deletes the folder but keeps the branch and session history.",
		detachedBlocked: "Switch to a branch before removing this worktree.",
		lockedBlocked: "Unlock this worktree in Git first.",
		workBlocked: "Wait for the session to finish before removing this worktree.",
		locationBlocked: "Verify the session folders before removing this worktree.",
		filesBlocked: "Save or move your local changes first.",
		workerCheck: "Checking these sessions may resume pending work.",
		archiveAfter: "Archive listed sessions",
		archiveScope: "This includes whole sessions where only a subagent uses this folder.",
		checkingRemoval: "Checking and removing…",
		removed: "Worktree removed.",
		notArchived: (count: number) =>
			count === 1 ? "1 session wasn't archived." : `${count} sessions weren't archived.`,
		tracked: "Tracked changes",
		untracked: "Untracked files",
		ignored: "Ignored files or folders",
		noChanges: "No local changes",
		contained: "Commit included in the main checkout",
		notContained: "Commit not in the main checkout",
		unknownIntegration: "Couldn’t verify commit ancestry",
		title: "Manage worktrees",
		refresh: "Refresh",
		loading: "Loading worktrees…",
		create: "Create session",
		name: "Session name",
		choice: "Choose a worktree",
		copy: "Copy path",
		copied: "Copied",
		copyFailed: "Select the path above to copy it manually.",
		visible: "Sessions",
		noSessionData: "Session details are unavailable. Refresh to try again.",
		subagent: "Subagent only",
		busy: "Busy",
		missingLocation: "Folder missing",
		conflict: "Folder changed",
		unknownLocation: "Cannot verify folder",
		unmatched: "Other session folders to check",
		recovery: "Verify the folder and branch before resuming work.",
		changed: "The session or checkout changed. Refresh and check its location before opening it.",
		openSession: "Open session",
		newWorktree: "New worktree",
		branch: "New branch",
		base: "Based on",
		root: "Worktree root",
		rootHint: "Use ~/ followed by a folder under your home on this machine.",
		preview: "Destination",
		invalid: "Check the branch name and worktree root.",
		back: "Back to worktrees",
		createBoth: "Create worktree and session",
		noBase: "No branches with commits are available. Make a commit before creating a worktree.",
		kept: "The worktree was created. Check for an existing session before retrying.",
		again: "Retry session only",
		unknown: "Creation could not be confirmed. Refresh worktrees and check the branch before trying again.",
		refreshList: "Refresh worktrees",
		main: "Primary",
		locked: "Locked",
		clean: "Clean",
		dirty: "Modified",
		unavailable: "Unavailable",
		detached: "Detached HEAD",
		access: "You need access to this project, its machine and permission to create sessions.",
		missing: "Choose a project folder in Session defaults first.",
		empty: "No worktrees found.",
		retry: "If creation was interrupted, check the project for your session before trying again.",
	},
});
const modal = plugin("kenson.worktrees").modalRoute("manage");
const manage: Command = { id: worktrees.id("manage"), title: messages.message("manage"), icon: CallSplitIcon };
const open = (workspace: WorkspaceId) => openModalRoute(modal, [workspace]);

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	workspacePage(self, SessionInWorktree, { title: messages.message("shortcut"), icon: CallSplitIcon });
	self.contribute(Recommended, [{ place: Project, kinds: [SessionInWorktree] }]);
	self.contribute(MakeElsewhere, [{ kind: SessionInWorktree.name, open }]);
	self.contribute(CodingRailActions, [
		{
			...manage,
			order: 21,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
			run: async (row) => open(row.workspace),
		},
	]);
	command(self, manage);
	pageHold(self, ProjectCommand);
	modalRouteView(self, {
		id: modal,
		component: Manager,
		route: {
			parse: (parts) =>
				parts.length === 1 && checkValue(WorkspaceId, parts[0]) === undefined
					? { value: parts[0] as WorkspaceId, inner: [] }
					: undefined,
			format: (workspace) => [workspace],
		},
	});
});

function ProjectCommand() {
	const page = usePageView();
	const project =
		page.kind === "app" || page.kind === "target"
			? page.path.findLast((row) => row.kind === Project.name)?.workspace
			: undefined;
	useCommand(manage, project ? () => open(project) : undefined);
	return null;
}

function Manager({ route, close }: ModalRouteProps<WorkspaceId>) {
	const { t } = useMessages(messages);
	return (
		<SheetFrame title={t("title")} onClose={close}>
			<ProjectWorktrees key={route.value} workspace={route.value} />
		</SheetFrame>
	);
}

function ProjectWorktrees({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Worktrees, { workspace }, []);
	const project = useWorkspace(workspace, ["info"]);
	const nearest = useNearestDefaults(workspace);
	const models = useSessionModels(workspace, "new");
	const links = useLinks();
	if (hold.kind === "loading" || project.kind === "loading" || nearest.kind === "loading" || models.kind === "loading")
		return <output>{t("loading")}</output>;
	const info = project.kind === "ready" ? project.held.data.info : undefined;
	if (info?.present && info.kind !== Project.name) return <ErrorLine text={t("projectOnly")} />;
	const make = project.kind === "ready" && info?.present ? project.held.can.make : undefined;
	if (
		hold.kind !== "ready" ||
		!make ||
		nearest.kind !== "ready" ||
		nearest.home !== workspace ||
		models.kind !== "ready"
	)
		return <ErrorLine text={t("access")} />;
	const defaults = nearest.defaults;
	const model = defaults?.model ?? firstOffered(models.rows);
	if (defaults?.location?.kind !== "folder") return <ErrorLine text={t("missing")} />;
	const api = hold.held.plain;
	return (
		<Chooser
			load={(ctx) => api.list({}, ctx)}
			creation={api}
			review={api.review}
			remove={api.remove}
			openSession={(workspace) => links.open({ kind: "workspace", workspace })}
			start={async ({ machine, folder }, checkout, name, ctx) => {
				const location = await api.verify({ machine, folder, checkout }, ctx);
				if (ctx.abortSignal?.aborted) return;
				const created = await make.makeWorkspace(
					{
						kind: SessionWorkspace.name,
						name,
						input: {
							location: { kind: "folder", location },
							model,
							...(defaults.shared ? {} : { shared: false }),
						},
					},
					ctx,
				);
				if (!ctx.abortSignal?.aborted) links.open({ kind: "workspace", workspace: created.workspace });
			}}
		/>
	);
}

type Checkout = Listing["checkouts"][number];
type CreationApi = {
	options: (project: Pick<Listing, "machine" | "folder">, ctx: Context) => Promise<Options>;
	create: (input: Creation, ctx: Context) => Promise<Checkout>;
};
type RemoveApi = (
	input: Pick<Listing, "machine" | "folder"> & { checkout: Checkout; sessions: Related[]; archive: boolean },
	ctx: Context,
) => Promise<{ notArchived: number }>;

export function Chooser({
	review,
	remove,
	openSession,
	creation,
	load,
	start,
}: {
	creation: CreationApi;
	review: (input: Pick<Listing, "machine" | "folder"> & { checkout: Checkout }, ctx: Context) => Promise<Review>;
	remove: RemoveApi;
	openSession: (workspace: WorkspaceId) => void;
	load: (ctx: Context) => Promise<Listing>;
	start: (listing: Listing, checkout: Checkout, name: string, ctx: Context) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [data, setData] = useState<Listing>();
	const [report, setReport] = useState<Pick<Listing, "machine" | "folder"> & { row: Checkout; facts: Review }>();
	const [removed, setRemoved] = useState<number>();
	const [options, setOptions] = useState<Options>();
	const [selection, setSelection] = useState<Checkout>();
	const [name, setName] = useState("");
	const [submitted, setSubmitted] = useState(false);
	const input = useId();
	const screen = useRef<AbortController | null>(null);
	async function refresh(notArchived?: number) {
		const controller = screen.current;
		if (!controller || controller.signal.aborted || action.pending) return;
		setRemoved(notArchived);
		setReport(undefined);
		setOptions(undefined);
		setSelection(undefined);
		setData(undefined);
		setSubmitted(false);
		const result = await action.run((ctx) => load(withAbortSignal(controller.signal, ctx)));
		if (result.kind === "done") setData(result.value);
	}
	async function begin() {
		const controller = screen.current;
		if (!controller || !data) return;
		setSubmitted(false);
		const { machine, folder } = data;
		const result = await action.run((ctx) =>
			creation.options({ machine, folder }, withAbortSignal(controller.signal, ctx)),
		);
		if (result.kind === "done") setOptions(result.value);
	}
	async function inspect(row: Checkout) {
		const controller = screen.current;
		if (!data || !controller || action.pending || row.main) return;
		const { machine, folder } = data;
		setRemoved(undefined);
		setSelection(undefined);
		setSubmitted(false);
		setData(undefined);
		const result = await action.run((ctx) =>
			review({ machine, folder, checkout: row }, withAbortSignal(controller.signal, ctx)),
		);
		if (result.kind === "done") setReport({ machine, folder, row, facts: result.value });
	}
	async function visit(session: Related, row: Checkout) {
		const controller = screen.current;
		if (!data || !controller || action.pending) return;
		setSubmitted(false);
		setSelection(undefined);
		setData(undefined);
		await action.run(async (ctx) => {
			const latest = await load(withAbortSignal(controller.signal, ctx));
			if (controller.signal.aborted) return;
			const same = latest.checkouts.some(
				(item) =>
					item.folder === row.folder &&
					item.branch === row.branch &&
					item.head === row.head &&
					item.status !== "unavailable",
			);
			const visible = latest.sessions.some(
				(item) =>
					item.workspace === session.workspace &&
					item.root === row.folder &&
					item.folder === session.folder &&
					item.main === session.main &&
					item.issue === "none",
			);
			if (latest.machine !== data.machine || latest.folder !== data.folder || !same || !visible) {
				throw new Error(t("changed"));
			}
			openSession(session.workspace);
		});
	}
	const initial = useEffectEvent(refresh);
	useEffect(() => {
		const controller = new AbortController();
		screen.current = controller;
		queueMicrotask(() => {
			if (!controller.signal.aborted) void initial();
		});
		return () => controller.abort();
	}, []);
	if (report && screen.current) {
		const { machine, folder, row, facts } = report;
		const { signal } = screen.current;
		return (
			<Cleanup
				row={row}
				facts={facts}
				back={() => refresh()}
				remove={(archive, ctx) =>
					remove(
						{ machine, folder, checkout: row, sessions: facts.sessions, archive },
						withAbortSignal(signal, ctx),
					)
				}
				onRemoved={refresh}
			/>
		);
	}
	if (data && options && screen.current)
		return (
			<NewWorktree
				listing={data}
				options={options}
				create={creation.create}
				start={start}
				signal={screen.current.signal}
				back={() => refresh()}
			/>
		);
	return (
		<form
			className={styles.form}
			onSubmit={(event) => {
				event.preventDefault();
				const controller = screen.current;
				if (!data || !selection || !name.trim() || !controller || action.pending) return;
				setSubmitted(true);
				void action.run((ctx) => start(data, selection, name.trim(), withAbortSignal(controller.signal, ctx)));
			}}
		>
			<div className={styles.header}>
				<strong>{t("choice")}</strong>
				<Button
					type="button"
					density="compact"
					hierarchy="secondary"
					iconStart={<AddIcon />}
					disabled={!data || action.pending}
					onClick={begin}
				>
					{t("newWorktree")}
				</Button>
				<IconButton
					type="button"
					aria-label={t("refresh")}
					title={t("refresh")}
					disabled={action.pending}
					onClick={() => refresh()}
				>
					<RefreshIcon size={18} />
				</IconButton>
			</div>
			{removed !== undefined && (
				<output>
					{t("removed")} {removed > 0 && t("notArchived", removed)}
				</output>
			)}
			{!data && !action.error && <output>{t("loading")}</output>}
			{data?.checkouts.length === 0 && <p>{t("empty")}</p>}
			{data?.sessionsUnavailable && <small>{t("noSessionData")}</small>}
			{data?.sessions.some((s) => !s.root) && (
				<section>
					<strong>{t("unmatched")}</strong>
					<SessionRows rows={data.sessions.filter((s) => !s.root)} />
				</section>
			)}
			{data?.checkouts.map((row) => {
				const title = row.branch || `${t("detached")} ${row.head.slice(0, 8)}`;
				return (
					<section key={row.folder} className={styles.checkout}>
						<div className={styles.header}>
							<label className={styles.row}>
								<input
									type="radio"
									name="checkout"
									value={row.folder}
									checked={selection === row}
									disabled={action.pending || row.status === "unavailable"}
									onChange={() => {
										setSelection(row);
										setName(title.slice(0, 200));
									}}
								/>
								<strong>
									<bdi>{title}</bdi>
								</strong>
								<small>
									{[row.main && t("main"), row.locked && t("locked"), t(row.status)]
										.filter(Boolean)
										.join(" · ")}
								</small>
							</label>
							{!row.main && (
								<Button
									type="button"
									hierarchy="tertiary"
									density="compact"
									disabled={action.pending || row.status === "unavailable"}
									aria-label={`${t("remove")}: ${title}`}
									onClick={() => inspect(row)}
								>
									{t("remove")}
								</Button>
							)}
						</div>
						<div className={styles.path}>
							<bdi>{row.folder}</bdi>
							<CopyButton
								type="button"
								value={row.folder}
								title={t("copy")}
								aria-label={`${t("copy")}: ${row.folder}`}
								copiedLabel={t("copied")}
								errorLabel={t("copyFailed")}
							/>
						</div>
						{row.status === "unavailable" && <small>{t("recovery")}</small>}
						<SessionRows
							rows={data.sessions.filter((s) => s.root === row.folder)}
							onOpen={action.pending ? undefined : (s) => void visit(s, row)}
						/>
					</section>
				);
			})}
			{selection && (
				<label htmlFor={input} className={styles.name}>
					{t("name")}
					<Input
						id={input}
						maxLength={200}
						disabled={action.pending}
						value={name}
						onChange={(event) => setName(event.currentTarget.value)}
					/>
				</label>
			)}
			{action.error && (
				<div role="alert">
					<ErrorLine text={action.error} />
					{submitted && <p>{t("retry")}</p>}
				</div>
			)}
			<Button type="submit" disabled={!selection || !name.trim() || action.pending}>
				{t("create")}
			</Button>
		</form>
	);
}

function NewWorktree({
	listing,
	options,
	create,
	start,
	signal,
	back,
}: {
	listing: Listing;
	options: Options;
	create: CreationApi["create"];
	start: (listing: Listing, checkout: Checkout, name: string, ctx: Context) => Promise<void>;
	signal: AbortSignal;
	back: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const id = useId();
	const branchInput = useRef<HTMLInputElement>(null);
	useEffect(() => {
		branchInput.current?.focus();
	}, []);
	const [branch, setBranch] = useState("");
	const [root, setRoot] = useState(defaultRoot);
	const [name, setName] = useState<string>();
	const [ref, setRef] = useState(options.bases[0]?.ref);
	const [created, setCreated] = useState<Checkout>();
	const base = options.bases.find((row) => row.ref === ref);
	const target = destination(options.home, options.repository, root, branch);
	const sessionName = (name ?? branch).trim();
	const failed = action.error !== undefined;
	const blocked = action.pending || failed;
	const { machine, folder } = listing;
	return (
		<form
			className={styles.form}
			onSubmit={(event) => {
				event.preventDefault();
				if (!target || !sessionName || !base || action.pending || signal.aborted || (failed && !created)) return;
				void action.run(async (context) => {
					const ctx = withAbortSignal(signal, context);
					// Once Git succeeds a retry may only verify this checkout and start a session.
					const checkout =
						created ??
						(await create(
							{ machine, folder, repository: options.repository, base, branch, root, destination: target },
							ctx,
						));
					setCreated(checkout);
					if (!signal.aborted) await start(listing, checkout, sessionName, ctx);
				});
			}}
		>
			<div className={styles.header}>
				<strong>{t("newWorktree")}</strong>
				<Button type="button" hierarchy="tertiary" density="compact" disabled={action.pending} onClick={back}>
					{failed ? t("refreshList") : t("back")}
				</Button>
			</div>
			{!base ? (
				<p>{t("noBase")}</p>
			) : (
				<>
					<label htmlFor={id} className={styles.name}>
						{t("branch")}
						<Input
							id={id}
							ref={branchInput}
							required
							disabled={blocked || !!created}
							value={branch}
							onChange={(e) => setBranch(e.currentTarget.value)}
							maxLength={200}
							placeholder="feature/search"
						/>
					</label>
					<label className={styles.name}>
						{t("base")}
						<select
							disabled={blocked || !!created}
							value={base.ref}
							onChange={(e) => setRef(e.currentTarget.value)}
						>
							{options.bases.map((row) => (
								<option key={row.ref} value={row.ref}>
									{row.ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\//, "remote: ")} ·{" "}
									{row.head.slice(0, 8)}
								</option>
							))}
						</select>
					</label>
					<label htmlFor={`${id}-name`} className={styles.name}>
						{t("name")}
						<Input
							id={`${id}-name`}
							required
							disabled={action.pending}
							value={name ?? branch}
							onChange={(e) => setName(e.currentTarget.value)}
							maxLength={200}
						/>
					</label>
					<label htmlFor={`${id}-root`} className={styles.name}>
						{t("root")}
						<Input
							id={`${id}-root`}
							required
							disabled={blocked || !!created}
							value={root}
							onChange={(e) => setRoot(e.currentTarget.value)}
							maxLength={1024}
						/>
					</label>
					<small>{t("rootHint")}</small>
					{branch && (
						<output className={styles.preview} aria-label={t("preview")}>
							<bdi>{target ?? t("invalid")}</bdi>
						</output>
					)}
					{failed && (
						<div role="alert">
							<ErrorLine text={action.error} />
							<p>{created ? t("kept") : t("unknown")}</p>
						</div>
					)}
					<Button type="submit" disabled={!target || !sessionName || action.pending || (failed && !created)}>
						{created ? t("again") : t("createBoth")}
					</Button>
				</>
			)}
		</form>
	);
}

function SessionRows({ rows, onOpen }: { rows: Related[]; onOpen?: (session: Related) => void }) {
	const { t } = useMessages(messages);
	if (!rows.length) return null;
	return (
		<div className={styles.sessions}>
			{!onOpen && rows[0]?.root && <strong>{t("visible")}</strong>}
			{rows.map((row) => (
				<div key={row.workspace}>
					<div className={styles.session}>
						{onOpen && row.issue === "none" ? (
							<Button
								type="button"
								className={styles.open}
								iconStart={<ChatBubbleIcon size={16} />}
								hierarchy="tertiary"
								density="compact"
								aria-label={`${t("openSession")}: ${row.name}`}
								onClick={() => onOpen(row)}
							>
								<bdi>{row.name}</bdi>
							</Button>
						) : (
							<bdi>{row.name}</bdi>
						)}
						{(!row.main || row.activity === "busy") && (
							<small>
								{[!row.main && t("subagent"), row.activity === "busy" && t("busy")].filter(Boolean).join(" · ")}
							</small>
						)}
						{row.issue !== "none" && (
							<strong>
								{t(
									row.issue === "missing"
										? "missingLocation"
										: row.issue === "conflict"
											? "conflict"
											: "unknownLocation",
								)}
							</strong>
						)}
					</div>
					{row.folder !== row.root && <bdi>{row.folder}</bdi>}
				</div>
			))}
			{rows.some((s) => s.issue !== "none") && <small>{t("recovery")}</small>}
		</div>
	);
}

function Cleanup({
	row,
	facts,
	back,
	remove,
	onRemoved,
}: {
	row: Checkout;
	facts: Review;
	back: () => void;
	remove: (archive: boolean, ctx: Context) => Promise<{ notArchived: number }>;
	onRemoved: (notArchived: number) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [archive, setArchive] = useState(facts.sessions.length > 0);
	const button = useRef<HTMLButtonElement>(null);
	const failed = action.error !== undefined;
	const local = (["tracked", "untracked", "ignored"] as const).filter((key) => facts[key]);
	function removalBlocker() {
		if (row.locked) return t("lockedBlocked");
		if (!row.branch) return t("detachedBlocked");
		if (row.status !== "clean" || local.length) return t("filesBlocked");
		if (facts.sessionsUnavailable) return t("noSessionData");
		if (facts.sessions.some((s) => s.activity === "busy")) return t("workBlocked");
		if (facts.sessions.some((s) => s.issue !== "none")) return t("locationBlocked");
	}
	const blocked = removalBlocker();

	useEffect(() => {
		if (!action.pending) button.current?.focus();
	}, [action.pending]);
	async function confirm() {
		if (blocked || action.pending || failed) return;
		const result = await action.run((ctx) => remove(archive, ctx));
		if (result.kind === "done") onRemoved(result.value.notArchived);
	}
	return (
		<section className={styles.form}>
			<strong>{t("reviewTitle")}</strong>
			<div className={styles.identity}>
				<strong>
					<bdi>{row.branch || t("detached")}</bdi>
				</strong>{" "}
				· <code>{row.head.slice(0, 12)}</code>
				<div>
					<bdi>{row.folder}</bdi>
				</div>
			</div>
			<div className={styles.facts}>
				{local.length ? (
					<strong>{local.map((key) => t(key)).join(" · ")}</strong>
				) : (
					row.status === "clean" && <div>{t("noChanges")}</div>
				)}
				{row.branch && (
					<div>
						{t(
							facts.integration === "contained"
								? "contained"
								: facts.integration === "not-contained"
									? "notContained"
									: "unknownIntegration",
						)}
					</div>
				)}
			</div>
			<SessionRows rows={facts.sessions} />
			{blocked ? (
				<strong>{blocked}</strong>
			) : (
				<>
					<div>{t("removeKeeps")}</div>
					{facts.sessions.length > 0 && (
						<>
							<label className={styles.archive}>
								<input
									type="checkbox"
									checked={archive}
									disabled={action.pending || failed}
									onChange={(event) => setArchive(event.currentTarget.checked)}
								/>
								{t("archiveAfter")}
							</label>
							<small>
								{archive && facts.sessions.some((s) => !s.main) && t("archiveScope")} {t("workerCheck")}
							</small>
						</>
					)}
				</>
			)}
			{failed && (
				<div role="alert">
					<ErrorLine text={action.error} />
				</div>
			)}
			<div className={styles.actions}>
				<Button ref={button} type="button" hierarchy="secondary" disabled={action.pending} onClick={back}>
					{t(failed ? "refreshList" : "cancel")}
				</Button>
				<Button
					type="button"
					semantic="negative"
					disabled={!!blocked || action.pending || failed}
					onClick={confirm}
				>
					{t(action.pending ? "checkingRemoval" : "confirmRemove")}
				</Button>
			</div>
		</section>
	);
}
