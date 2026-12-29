import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

// A linked worktree has a .git file. Outside Git use the project folder we started in.
const cwd = process.cwd();
let root = cwd;
while (!existsSync(join(root, ".git"))) {
	const parent = dirname(root);
	if (parent === root) {
		root = cwd;
		break;
	}
	root = parent;
}
const hash = createHash("sha256").update(root).digest("hex").slice(0, 12);
const xdg = process.env.XDG_STATE_HOME;
const state = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "state");
console.log(join(state, "roam-tools", "projects", `${basename(root)}-${hash}`));
