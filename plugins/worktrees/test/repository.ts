import { execFileSync } from "node:child_process";
import { devNull } from "node:os";
import { join } from "node:path";
export function git(cwd: string, ...args: string[]) {
	execFileSync("git", args, {
		cwd,
		env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" },
		stdio: "pipe",
	});
}

export function repository(parent: string, name: string) {
	git(parent, "-c", "init.templateDir=", "init", "--quiet", "--initial-branch=main", name);
	const folder = join(parent, name);
	git(
		folder,
		"-c",
		"user.name=Fixture",
		"-c",
		"user.email=fixture@example.test",
		"commit",
		"--quiet",
		"--allow-empty",
		"-m",
		"Fixture",
	);
	return folder;
}
