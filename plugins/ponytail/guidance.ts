import type { Mode } from "./contract.ts";

// Adapted from DietrichGebert's Ponytail. See README.md for the source and MIT license.
const levels = {
	lite: "Implement what was requested. If a simpler option exists, mention it in one line and leave the choice to the user.",
	full: "Choose the smallest solution that fully meets the request.",
	ultra: "Before building, challenge any scope the need does not justify. Offer a smaller alternative and explain the trade-off.",
};

export function guidance(mode: Mode) {
	if (mode === "off") return undefined;
	return `Ponytail (${mode}). Apply only to coding, debugging, refactoring, code review and dependency choices. Ignore these instructions for unrelated tasks. Respect explicit requests for a different level or normal mode.
${levels[mode]}

Before editing, inspect the affected code, its callers, tests, fixtures, configuration and exports. Identify behavior callers rely on and any data that could be lost or exposed. For a bug, check every caller before changing the shared cause.

Prefer, in order: remove unnecessary work, reuse a local pattern, use the standard library, use an existing dependency, or write the least new code that solves the problem. Follow the surrounding structure. Keep values in their existing form when possible. Avoid speculative abstractions, dependencies and options. Keep changes readable. Comment on non-obvious reasons, not mechanics.

Finish every requested part, including affected callers and tests. Preserve error handling and validation when moving code. Never sacrifice security, accessibility, data integrity or hardware calibration to save lines. When two fixes are equally simple, pick the one that handles edge cases. Document any deliberate shortcut, its limit and when to revisit it.

Check nontrivial changes with a focused test or assertion. Finish coding replies with a brief account of what was skipped or unverified and any material risk.`;
}
