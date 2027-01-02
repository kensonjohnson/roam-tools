import { appendedPath, lastName } from "@earendil-works/pi-roam/v1";

export const defaultRoot = "~/Developer/worktrees";

// Use identical rules on the page and the project's machine. Keep every generated name
// to one portable path component, including on case-insensitive Windows volumes.
function safePart(part: string) {
	return (
		part.length > 0 &&
		part === part.trim() &&
		!part.startsWith(".") &&
		!part.endsWith(".") &&
		!/[<>:"/\\|?*~\p{Cs}\p{Bidi_Control}\uFFFD]/u.test(part) &&
		!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) &&
		![...part].some((c) => c < " " || c === "\x7f") &&
		new TextEncoder().encode(part).length <= 255
	);
}

export function destination(home: string, repository: string, root: string, branch: string): string | undefined {
	if (
		!root.startsWith("~/") ||
		!branch ||
		branch.startsWith("-") ||
		branch === "HEAD" ||
		branch.includes("..") ||
		branch.includes("@{") ||
		/[\s^\\~:?*[]/u.test(branch)
	)
		return;
	const names = root.slice(2).split("/");
	if (
		names.length > 32 ||
		!names.every(safePart) ||
		!branch.split("/").every((part) => safePart(part) && !part.endsWith(".lock"))
	)
		return;
	const repo = lastName(repository).replace(/^\.+/, "");
	const leaf = branch.replaceAll("/", "-");
	if (!safePart(repo) || !safePart(leaf)) return;
	const folder = appendedPath(home, [...names, repo, leaf].join("/"));
	return folder && folder.length <= 4096 ? folder : undefined;
}
