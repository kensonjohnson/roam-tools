# Vim Motions

Edit desktop message drafts with Vim keys. In Insert mode, press **Enter** for a new line or **Ctrl+Enter** to send. In Normal mode, press **Enter** or **Space** followed by **w** to send. The badge beside **+** shows the mode and any unfinished command. Insert is gray with a thin caret, Normal is blue with a block cursor, and Visual is purple.

The matching badge beside the microphone (or Send) shows `line:column`, starting at `1:1`. A wrapped line is still one line. An emoji or a file link counts as one character. When an upload becomes a link, the plugin preserves the caret so you can keep typing after the link or wherever you moved it.

## Setup

Install the plugin as described in the [repository README](../../README.md). In **Your settings → Preferences → Message composer**, turn on **Vim motions**. The switch is off by default and follows your account. It only changes composers on devices with a fine primary pointer, such as a mouse or trackpad. Phones keep their usual controls.

## Keys

| Action | Keys |
| --- | --- |
| Leave Insert mode | `Esc`, `jj`, `jk` |
| Cancel a pending command | `Esc` |
| Send in Insert mode | `Ctrl+Enter` |
| Send in Normal mode | `Enter` or `Space` then `w` |
| Insert before or after the cursor, at the first nonblank or at the end of a line | `i`, `a`, `I`, `A` |
| Open a line below or above | `o`, `O` |
| Move by character, logical line or word | `h j k l`, `w b e` |
| Go to line start, first nonblank, line end, first or last line | `0`, `^`, `$`, `gg`, `G` |
| Find a character on this line, repeat or reverse | `f F t T`, `;`, `,` |
| Select characters or lines | `v`, `V` |
| Delete, change or yank a motion or selection | `d`, `c`, `y` |
| Delete from the cursor through the end of the line | `D` (like `d$`) |
| Delete, change or yank a line | `dd`, `cc`, `yy` |
| Delete or replace a character, paste after or before | `x`, `r`, `p`, `P` |
| Undo or redo a native edit | `u`, `Ctrl+r` |

Try `3w`, `2dd`, `d3w`, `ciw`, `daw`, `ci"` or `di(`. Inner and around objects cover words, quotes, backticks and paired brackets. There is no command line.

Type `jj` or `jk` within 300 ms to escape. A lone `j` appears after that delay or as soon as you type another key. To type either pair literally, pause after the first `j`. In Normal mode, Space is the leader. The badge shows **Space** for one second while it waits for `w`. Press Esc to cancel.

**Enter** does not send in Visual mode or during a pending command. Suggestion lists and input methods get their own keys first. With an empty draft and a running agent, **Esc** keeps Roam's Stop action. Clicking the field or leaving it returns to Insert mode. In Insert mode, `Ctrl+Enter` always uses the normal Send action, even on platforms where Roam uses that shortcut to switch recipients. Other modified Enter shortcuts still go to Roam.

## Limits and privacy

Vim edits use the composer's native draft and undo history. A change followed by typing can take more than one undo step. Motions use actual lines, not soft wraps. Commands that would cut or copy mention or attachment chips do nothing. Edit those with the native controls in Insert mode.

The plugin keeps one text register in memory per mounted composer. It never reads or writes the system clipboard, stores drafts separately or exposes agent tools. Only the preference is saved by the plugin. The caret adapter relies on the composer markup in Pi Roam 1.12. If the field cannot be found, the mode label stays absent and native keys still apply.
