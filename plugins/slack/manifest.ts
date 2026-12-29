export const redirectUrl = "http://localhost:34119/slack/callback";
export const scopes = [
	"search:read.public",
	"search:read.private",
	"search:read.im",
	"search:read.mpim",
	"search:read.files",
	"channels:read",
	"channels:history",
	"groups:read",
	"groups:history",
	"im:read",
	"im:history",
	"mpim:read",
	"mpim:history",
	"files:read",
];
export function createAppUrl() {
	const manifest = {
		display_information: {
			name: "Roam Workspace Reader",
			description: "Search and read Slack conversations, threads and files",
		},
		oauth_config: { redirect_urls: [redirectUrl], scopes: { user: scopes }, pkce_enabled: true },
	};
	const url = new URL("https://api.slack.com/apps");
	url.searchParams.set("new_app", "1");
	url.searchParams.set("manifest_json", JSON.stringify(manifest));
	return url.href;
}
