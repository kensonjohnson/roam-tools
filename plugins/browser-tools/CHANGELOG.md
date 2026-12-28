# Browser Tools changes

## Unreleased

- Add opt-in headless downloads and temporary artifacts with bounded reads, cancellation and explicit no-overwrite saves to session uploads. Keep v1 and v2 callers working.
- Add opt-in, per-tab console and HTTP diagnostics for headless sessions. Erase capture before manual handoff. Existing v1 callers keep their original commands and permissions.
- Wait for both context closure and browser disconnect before releasing a profile, within the original timeout.

## [0.1.0]

- Initial headless browser controls and manual handoff.
