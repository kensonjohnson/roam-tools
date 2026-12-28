# Session Stats

Adds output speed to the session composer footer without replacing Roam's context, cache or cost figures. Enable **Session Stats** (`kenson.stats`) in Plugins. No account or settings required.

Session Stats uses Roam’s `ComposerFooterView` slot to put the native model, thinking and location controls on the first row. Speed, optional Codex quota and the native context, cache and cost figures share the second row. The native controls and popovers still work. Disable Session Stats to restore the original layout. Use only one plugin that replaces `ComposerFooterView` at a time.

`82 tok/s · 60 avg` means the latest measured model response produced 82 output tokens per second. The average divides total output tokens by total model request time for up to 10 recent measured responses in the current conversation's live window. Hover for the sample size. Phones, narrow panes and single samples show only the latest rate.

- This is request throughput, not pure generation speed. It includes the wait for the first token. A model response requesting a tool counts, but running the tool does not.
- Failed, cancelled, deferred and unmeasured responses are ignored. With no valid sample the indicator stays hidden. The window can shift as older entries drop out; this is not a lifetime average.
- The page reads the current conversation view with your existing Read permission. It does not fetch older pages, store stats, send data to other services or access provider credentials.
