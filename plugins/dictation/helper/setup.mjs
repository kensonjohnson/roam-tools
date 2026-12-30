import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import manifest from "./model-files.json" with { type: "json" };

const files = /** @type {[string, number, string][]} */ (manifest);

const revision = "bd13ddde81d3134719c520845346b3252daf3175";
const origin = "https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml";
const packageDir = import.meta.dirname;

/** @param {string} command
 * @param {string[]} args
 * @param {import("node:child_process").SpawnSyncOptions} [options]
 */
function run(command, args, options = {}) {
	const result = spawnSync(command, args, { stdio: "inherit", ...options, encoding: "utf8" });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? result.status})`);
	return result.stdout;
}

/** @param {string} directory */
async function verifyModel(directory) {
	const entries = await readdir(directory, { recursive: true, withFileTypes: true });
	const expected = new Set(files.map(([name]) => name));
	for (const entry of entries) {
		if (entry.isDirectory()) continue;
		const name = relative(directory, join(entry.parentPath, entry.name));
		if (!entry.isFile() || !expected.delete(name)) throw new Error(`Unexpected model entry: ${name}`);
	}
	for (const [name, size, sha256] of files) {
		const path = join(directory, name);
		if (expected.has(name) || (await lstat(path)).size !== size) {
			throw new Error(`Missing or wrong-sized model file: ${name}`);
		}
		const hash = createHash("sha256");
		for await (const chunk of createReadStream(path)) hash.update(chunk);
		if (hash.digest("hex") !== sha256) throw new Error(`Model checksum mismatch: ${name}`);
	}
}

/** @param {string} directory
 * @param {string | undefined} cache
 */
async function stageModel(directory, cache) {
	for (const [name, size] of files) {
		const path = join(directory, name);
		await mkdir(dirname(path), { recursive: true });
		if (cache) {
			await copyFile(join(cache, name), path);
		} else {
			run("/usr/bin/curl", [
				"-q",
				"--fail",
				"--silent",
				"--show-error",
				"--location",
				"--proto",
				"=https",
				"--proto-redir",
				"=https",
				"--connect-timeout",
				"20",
				"--max-time",
				"900",
				"--max-filesize",
				String(size),
				"--output",
				path,
				`${origin}/resolve/${revision}/coreml/${name}`,
			]);
		}
	}
	await verifyModel(directory);
}

async function setup() {
	const args = process.argv.slice(2);
	if (args.length !== 0 && (args.length !== 2 || args[0] !== "--model-cache" || !args[1])) {
		throw new Error("Usage: node plugins/dictation/helper/setup.mjs [--model-cache DIRECTORY]");
	}
	if (process.platform !== "darwin" || process.arch !== "arm64") {
		throw new Error("Dictation setup requires macOS and native arm64 Node.js on Apple silicon.");
	}
	const cache = args[1] ? resolve(args[1]) : undefined;
	const install = join(homedir(), "Library/Application Support/roam-tools/dictation");
	await mkdir(install, { recursive: true, mode: 0o700 });
	const model = join(install, "model");
	const existing = await lstat(model).catch((error) => {
		if (error.code !== "ENOENT") throw error;
	});
	if (existing && !existing.isDirectory()) throw new Error("The installed model path is not a directory.");
	const stage = await mkdtemp(join(install, ".setup-"));
	try {
		const modelDir = existing ? model : join(stage, "model");
		console.log("Verifying pinned Nemotron model (about 621 MB)...");
		if (existing) await verifyModel(modelDir);
		else await stageModel(modelDir, cache);

		console.log("Building the Swift recognizer...");
		const build = [
			"build",
			"--package-path",
			packageDir,
			"--scratch-path",
			join(stage, "build"),
			"--disable-dependency-cache",
			"--only-use-versions-from-resolved-file",
			"-c",
			"release",
		];
		run("/usr/bin/swift", [...build, "--product", "recognizer"]);
		const bin = run("/usr/bin/swift", [...build, "--show-bin-path"], {
			stdio: ["ignore", "pipe", "inherit"],
			encoding: "utf8",
		}).trim();
		const recognizer = join(stage, "recognizer");
		await copyFile(join(bin, "recognizer"), recognizer);
		await chmod(recognizer, 0o700);

		// Validate that the binary can load the model and finalize, without capturing audio.
		const smoke = run(recognizer, [modelDir], {
			stdio: ["pipe", "pipe", "inherit"],
			input: Buffer.alloc(4),
			timeout: 120_000,
			killSignal: "SIGKILL",
		});
		const lines = smoke.trimEnd().split("\n");
		if (lines.length !== 2 || JSON.parse(lines[0]).ready !== true || JSON.parse(lines[1]).text !== "") {
			throw new Error("Recognizer failed the setup smoke test.");
		}

		if (!existing) await rename(modelDir, model);
		await rename(recognizer, join(install, "recognizer"));
		console.log(`Dictation recognizer and model installed in ${install}`);
	} finally {
		await rm(stage, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
	try {
		await setup();
	} catch (error) {
		console.error(`Dictation setup: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	}
}
