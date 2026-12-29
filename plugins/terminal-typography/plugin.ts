import { bool, int, plugin, str } from "@earendil-works/pi-roam/v1";

export const typography = plugin("kenson.typography");

export const FontFamily = typography.preference<string>("family", {
	version: 1,
	schema: str({ min: 1, max: 100, pattern: '^[^"\\\\,;{}\\x00-\\x1f]+$' }),
	default: "FiraCode Nerd Font Mono",
});

export const MIN_SIZE = 10;
export const MAX_SIZE = 32;
export const FontSize = typography.preference<number>("size", {
	version: 1,
	schema: int({ min: MIN_SIZE, max: MAX_SIZE }),
	default: 16,
});

export const Ligatures = typography.preference<boolean>("ligatures", {
	version: 1,
	schema: bool(),
	default: true,
});
