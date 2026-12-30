import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";

// A real subprocess and Chord link, no model or microphone. Never use the installed helper.
export async function fixture(t: TestContext) {
	const previous = process.env.HOME;
	const home = await mkdtemp(join(tmpdir(), "dictation-"));
	t.after(async () => {
		if (previous === undefined) delete process.env.HOME;
		else process.env.HOME = previous;
		await rm(home, { recursive: true, force: true });
	});
	process.env.HOME = home;
	assert.equal(homedir(), home);
	const dir = join(home, "Library", "Application Support", "roam-tools", "dictation");
	await mkdir(dir, { recursive: true });
	const binary = join(dir, "recognizer");
	await writeFile(
		binary,
		`#!${process.execPath}
 const fs=require("node:fs");
 const vad=!!process.env.ROAM_DICTATION_VAD&&!fs.existsSync(__filename+".legacy");
 console.log(JSON.stringify(vad?{ready:true,vad}:{ready:true}));
 let buf=Buffer.alloc(0);
 process.stdin.on("data",chunk=>{
 buf=Buffer.concat([buf,chunk]);
 while(buf.length>=4){
 const n=buf.readUInt32LE();
 if(n>5120)process.exit(2);
 if(buf.length<4+n)return;
 const response={text:n?"Partial words":"Final words"};
 if(n&&vad)Object.assign(response,{vad,endpoint:fs.existsSync(__filename+".end")});
 console.log(JSON.stringify(response));
 if(!n)process.exit(0);
 buf=buf.subarray(4+n);
 }
 });`,
		{ mode: 0o700 },
	);
	const server = await testServer(
		{ plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER] },
		context,
	);
	t.after(() => server.close(context));
	return { server, binary };
}
