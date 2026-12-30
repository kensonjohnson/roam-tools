const route = "/_pi-roam/sign-in/link/#";
// Roam 1.12 issues <person UUID>.<16 bytes of unpadded base64url>.
const token = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[A-Za-z0-9_-]{21}[AQgw]$/;

// Match the literal URL Roam issued, not aliases normalized by URL parsing.
// Only return a fixed same-origin path; never follow a supplied destination.
export function devicePath(input: string, origin: string) {
	const prefix = origin + route;
	const value = input.trim();
	if (!origin.startsWith("https://") || !value.startsWith(prefix)) return;
	const fragment = value.slice(prefix.length);
	if (token.test(fragment)) return route + fragment;
}
