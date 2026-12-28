import { pluginFile } from "@earendil-works/chord/plugins";
import { defineFacet, invalid, type Reference, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { readPage } from "./article.ts";
import { ConnectionKind, type SearchResult } from "./contract.ts";
import { messages } from "./messages.ts";
import { bravePlugin } from "./plugin.ts";
import { enrich, search } from "./search.ts";

// Only an opaque vault reference is stored here. The only state sent over the wire is a boolean.
const Token = bravePlugin.thingValue(ConnectionKind, "token", { version: 1, schema: str(), empty: "" });
export default defineFacet((host) => {
	thingServer(host, ConnectionKind, {
		values: [Token],
		implement: ({ thing, self }) => {
			const stored = Token.at(self, thing);
			return {
				configured: () => self.derive([stored.value], ([token]) => token !== ""),
				setKey: async ({ value }, ctx) => {
					let secrets: Reference<typeof Secrets>;
					let next = "";
					try {
						secrets = await ctx.get(Secrets, {});
						if (value.length) {
							if (value.some((byte) => byte < 33 || byte > 126))
								throw invalid("args", "Invalid Brave API key format.", {
									message: messages.message("invalidKey"),
								});
							next = await secrets.put({ thing, value }, ctx);
						}
					} finally {
						value.fill(0);
					}
					// Swap in a transaction so concurrent edits retire only the token they displaced.
					let old = "";
					await stored.update((current) => {
						old = current;
						return next;
					}, ctx);
					if (old) await secrets.remove({ thing, token: old }, ctx);
					return null;
				},
				readPage: ({ url }, ctx) => readPage(url, pluginFile("extract.mjs"), ctx.abortSignal),
				search: async (input, ctx): Promise<SearchResult> => {
					const token = stored.value.value;
					if (!token) return { kind: "error", code: "missing_key" };
					let result: SearchResult;
					try {
						result = await withSecret(
							await ctx.get(Secrets, {}),
							{ thing, token },
							(bytes) => search(input, bytes, ctx.abortSignal),
							ctx,
						);
					} catch {
						return { kind: "error", code: "key_unavailable" };
					}
					// The secret lease ends before the first result page request.
					return input.fetch_content
						? enrich(result, (url) => readPage(url, pluginFile("extract.mjs"), ctx.abortSignal))
						: result;
				},
			};
		},
	});
});
