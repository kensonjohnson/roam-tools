# Nerd Fonts

This is an archived font from the Nerd Fonts release v3.5.1.

For more information see:
* https://github.com/ryanoasis/nerd-fonts/
* https://github.com/ryanoasis/nerd-fonts/releases/latest/

# Fira Code

**Fira Code** is a free monospaced font with programming ligatures.

For more information have a look at the upstream website: https://github.com/tonsky/FiraCode

Version: 6.2

## Icon sets

| Icon set name          | upstream                                              | version         | license     |
|------------------------|-------------------------------------------------------|-----------------|-------------|
| Codicons               | https://github.com/microsoft/vscode-codicons          | 0.0.45          | CC BY 4.0   |
| Devicons               | https://github.com/devicons/devicon                   | 2.17.0          | MIT         |
| extraglyphs            | https://github.com/source-foundry/Hack                | -               | MIT         |
| Font Awesome           | https://github.com/FortAwesome/Font-Awesome           | 6.5.1           | CC BY 4.0   |
| Font Awesome Extension | https://github.com/AndreLZGava/font-awesome-extension | 0.0.3           | MIT         |
| Font Logos             | https://github.com/lukas-w/font-logos                 | 1.3.0           | unlicensed  |
| MaterialDesign         | https://github.com/Templarian/MaterialDesign-Font     | Oct 6, 2022     | Apache 2.0  |
| Octicons               | https://github.com/primer/octicons                    | 18.3.0          | MIT         |
| Seti and original      | https://github.com/jesseweed/seti-ui                  | 0.8.1           | MIT         |
| Pomicons               | https://github.com/gabrielelana/pomicons              | 1.001           | OFL 1.1 RFN |
| Powerline Extra        | https://github.com/ryanoasis/powerline-extra-symbols  | 1.200           | MIT         |
| Powerline Symbols      | https://github.com/powerline/powerline                | 1.000 (ca 2013) | MIT         |
| Power Symbols IEC      | https://github.com/jloughry/Unicode                   | Feb 2015        | MIT         |
| Weather Icons          | https://github.com/erikflowers/weather-icons          | 2.0.10 (1.100)  | OFL 1.1     |

## Bundled web fonts

The regular and bold **FiraCode Nerd Font Mono** faces are distributed under the [SIL Open Font License 1.1](OFL.txt), not the repository's MIT license. See also [Nerd Fonts licensing](NERD-FONTS-LICENSE.md). The icon credits above are from the upstream archive.

Source: [FiraCode.zip from Nerd Fonts v3.5.1](https://github.com/ryanoasis/nerd-fonts/releases/download/v3.5.1/FiraCode.zip), SHA-256 `239395baf60c89b2eaf4862b6b09db0ef95605cd3e8eef51c00345822a81a665`.

Converted to WOFF2 without subsetting, using fonttools 4.69.1 and brotli 1.2.1:

```sh
python -m fontTools.ttLib.woff2 compress FiraCodeNerdFontMono-Regular.ttf
python -m fontTools.ttLib.woff2 compress FiraCodeNerdFontMono-Bold.ttf
```

**Roam Box Lines** is a modified subset of the regular face, also licensed under the [SIL Open Font License 1.1](OFL.txt). It retains only U+2500–U+257F, with thinner, centered lines and the original cell advances. To regenerate it with the same tools, run `python plugins/terminal-typography/fonts/build-lines.py` from the repository root. Python is not needed at runtime.
