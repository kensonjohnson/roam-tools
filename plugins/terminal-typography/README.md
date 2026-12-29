# Terminal Typography

Choose a font for the built-in **Terminals** pane without changing Roam's colors, the transcript, or your shell configuration.

1. [Install the collection](../../README.md#install-locally) and enable **Terminal Typography** (`kenson.typography`). It requires Roam's Preferences and Terminals plugins.
2. Open **Your settings → Preferences → Terminal typography**. Changes apply to open terminals too.

| Setting | Default | How to change it |
| --- | --- | --- |
| Font family | FiraCode Nerd Font Mono | Enter one installed family name, not a filename or CSS list. Press Enter or Save. Clear and save to reset. |
| Font size | 16px | Choose 10–32 CSS pixels. |
| Programming ligatures | On | Toggle substitutions such as `=>` in fonts that support them. |

The default works without a local font installation. Roam tries your selected font on the device displaying the terminal first. If the browser hides installed fonts (as some Mac web views do), or a glyph is missing, the browser can load the [bundled regular and bold FiraCode Nerd Font Mono](fonts/README.md) from your Pi. No third-party font service is involved.

With the default family, a small companion font draws thinner box lines (U+2500–U+257F). Other font choices keep their own lines. A focused bar cursor is one CSS pixel wide; block, underline and unfocused cursors keep Roam's styling.

For Neovim, use a **Mono** Nerd Font so icons occupy a single cell. Ligatures cannot span separate text runs, for example when syntax highlighting changes halfway through an operator.

Roam stores these preferences per person and syncs them across browsers. The plugin does not enumerate installed fonts, read terminal output, run commands, or add agent tools. It uses Roam's page and preference APIs plus the terminal's current `[data-terminal] [data-terminal-screen]` markup, which is not a public styling API and could change. Disable the plugin to restore Roam's typography.
