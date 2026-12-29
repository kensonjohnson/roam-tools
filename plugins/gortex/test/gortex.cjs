#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] === "mcp") {
	require("node:readline")
		.createInterface({ input: process.stdin })
		.on("line", (line) => {
			const { id, method, params } = JSON.parse(line);
			if (id === undefined) return;
			if (method === "tools/call" && params.arguments.path === "unreachable") {
				console.log(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "connection failed" } }));
				return;
			}
			const result =
				method === "initialize"
					? {
							protocolVersion: params.protocolVersion,
							capabilities: { tools: {} },
							serverInfo: { name: "fixture", version: "1" },
						}
					: method === "tools/list"
						? {
								tools: [
									{
										name: "read",
										description: "Fixture",
										inputSchema: { type: "object", properties: { path: { type: "string" } } },
									},
								],
							}
						: { content: [{ type: "text", text: "graph result" }] };
			console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
		});
} else {
	const event = JSON.parse(fs.readFileSync(0, "utf8"));
	if (
		event.cwd !== process.cwd() ||
		!event.session_id ||
		process.argv[2] !== "hook" ||
		process.argv[3] !== "--agent=pi"
	)
		process.exit(1);
	fs.appendFileSync("events", `${event.event}:${event.tool_name ?? ""}\n`);
	if (event.event === "session_start") console.log(JSON.stringify({ orientation: "fixture briefing" }));
	else if (event.is_gortex_tool) console.log(JSON.stringify({ additional_context: "graph guidance" }));
	else if (event.tool_name === "Read" && event.tool_input.file_path === "demo.txt")
		console.log(
			JSON.stringify(
				process.argv.includes("--mode=deny")
					? { block: true, reason: "consult the fixture" }
					: { additional_context: "read guidance" },
			),
		);
}
