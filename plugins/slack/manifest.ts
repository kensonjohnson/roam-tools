export const redirectUrl = "http://localhost:34119/slack/callback";
export const scopes = ["search:read.public", "channels:history"];
export function createAppUrl() {
	const manifest = {
		display_information: {
			name: "Roam Channel Reader",
			description: "Search and read public channel messages and threads",
		},
		settings: { token_rotation_enabled: true },
		oauth_config: { redirect_urls: [redirectUrl], scopes: { user: scopes }, pkce_enabled: true },
	};
	const url = new URL("https://api.slack.com/apps");
	url.searchParams.set("new_app", "1");
	url.searchParams.set("manifest_json", JSON.stringify(manifest));
	return url.href;
}
