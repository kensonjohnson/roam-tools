import assert from "node:assert/strict";
import fs, { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { readFile as slackFile } from "../files.ts";

it("returns metadata only, streams a private no-overwrite copy and cleans up on denial, redirects and errors", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "roam-slack-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const path = join(root, "saved.txt");
	const source = "https://files.slack.com/files-pri/fixture/private";
	const file = { id: "F01", name: "../ignore", size: 5, url_private_download: source, is_external: false };
	let response = () => new Response("hello");
	const requests: string[] = [];
	t.mock.method(globalThis, "fetch", async (url: URL | string, options: RequestInit) => {
		if (new Headers(options.headers).get("Authorization") !== "Bearer fixture-key") throw Error();
		if (String(url) === "https://slack.com/api/files.info?file=F01") return Response.json({ ok: true, file });
		requests.push(String(url));
		if (String(url) !== source || options.redirect !== "manual") throw Error();
		return response();
	});
	const download = (check = async () => true, outputPath = path) =>
		slackFile({ kind: "download", fileId: "F01", outputPath }, "T01", "fixture-key", undefined, check);
	const info = await slackFile({ kind: "file", fileId: "F01" }, "T01", "fixture-key");
	assert.ok(info.kind === "file");
	assert.equal(info.file.name, file.name);
	assert.doesNotMatch(JSON.stringify(info), /private|fixture-key/);
	await assert.rejects(
		download(async () => false),
		/access_denied/,
	);
	file.is_external = true;
	await assert.rejects(download(), /external_file/);
	file.is_external = false;
	for (const url of [
		"https://files.slack.com.example.org/file",
		"https://evil@files.slack.com/file",
		"http://files.slack.com/file",
	]) {
		file.url_private_download = url;
		await assert.rejects(download(), /untrusted_url/);
	}
	assert.deepEqual(requests, []);
	file.url_private_download = source;
	const result = await download();
	assert.ok(result.kind === "download");
	assert.equal(result.bytes, 5);
	assert.equal((await stat(path)).mode & 0o777, 0o600);
	response = () => new Response("other");
	await assert.rejects(download(), /file_exists/);
	assert.equal(await readFile(path, "utf8"), "hello");
	const target = join(root, "denied");
	let granted = true;
	await assert.rejects(
		download(async () => {
			const before = granted;
			granted = false;
			return before;
		}, target),
		/access_denied/,
	);
	response = () => new Response(null, { status: 302, headers: { location: "https://example.org/" } });
	await assert.rejects(download(undefined, target), /untrusted_url/);
	response = () => new Response("oops");
	await assert.rejects(download(undefined, target), /bad_response/);
	assert.deepEqual(await readdir(root), ["saved.txt"]);
	assert.ok(requests.every((url) => url === source));
});

it("reports staging cleanup failures without hiding a successful save or the original error", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "roam-slack-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const outputPath = join(root, "saved.txt");
	const file = { id: "F01", url_private_download: "https://files.slack.com/private" };
	t.mock.method(globalThis, "fetch", async (url: URL | string) =>
		String(url) === file.url_private_download ? new Response("hello") : Response.json({ ok: true, file }),
	);
	t.mock.method(fs, "unlink", async () => {
		throw Error("private filesystem details");
	});
	const save = () =>
		slackFile({ kind: "download", fileId: file.id, outputPath }, "T01", "fixture-key", undefined, async () => true);
	const result = await save();
	assert.ok(result.kind === "download" && result.cleanupWarning);
	assert.equal(await readFile(outputPath, "utf8"), "hello");
	assert.doesNotMatch(JSON.stringify(result), /private filesystem details|fixture-key|\.part/);
	await assert.rejects(save(), { failure: { kind: "error", code: "file_exists", cleanupWarning: true } });
});
