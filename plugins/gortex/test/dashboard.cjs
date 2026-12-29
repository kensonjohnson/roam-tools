#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path").join(__dirname, "sample");
const args = process.argv.slice(2);
const totals = { tokens_saved: 750, tokens_returned: 250, calls_counted: 4 };
const reports = {
	"daemon status --format json": {
		version: "v1",
		ready: true,
		uptime_seconds: 100,
		runtime: { rss: 1048576 },
		sessions: 3,
		binary_stale: true,
		tracked_repos: [{ path, files: 12, nodes: 310, edges: 321 }],
		socket_path: "fixture-only",
	},
	"repos --json": [{ name: "sample", path, indexed: true, stale: false, branch: "fixture-only" }],
	"savings --json --verbose": {
		buckets: [{ label: "Today", ...totals, per_tool: [{ tool: "search_text", ...totals }] }],
		per_repo: { sample: { tokens_saved: 8000 } },
		per_client: [{ client: "fixture-only" }],
	},
};
const key = args.join(" ");
if (key === "version") console.log("gortex v2\n  build: fixture-only");
else if (key === "daemon status --format json" && fs.existsSync("offline")) console.log("{}");
else if (Object.hasOwn(reports, key)) console.log(JSON.stringify(reports[key]));
else {
	fs.appendFileSync(require("node:path").join(__dirname, "changes"), `${JSON.stringify(args)}\n`);
	console.log('{"ok":true}');
}
