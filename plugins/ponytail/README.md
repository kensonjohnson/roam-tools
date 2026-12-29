# Ponytail

As a human Admin, add **Ponytail** in Global Settings for all projects, or add it to just one project or session. The closest visible setting wins. Use **Override here** to change an inherited level or **Disable here** to hide it. Installing the plugin alone adds nothing to prompts.

- **Lite:** do what was requested and briefly point out a simpler alternative.
- **Full** (default): choose the smallest complete, tested solution.
- **Ultra:** also challenge unnecessary scope before starting.
- **Off:** omit this plugin's prompt section.

For example, set Full globally and Ultra for a project where new dependencies need extra scrutiny. Agents with Use get one stable prompt section. It tells them to apply the rules to coding tasks only, without guessing intent from folders or commands. It doesn't inspect messages, intercept tools or change access. Model providers receive the prompt text, and cache behavior depends on the provider.

The rules live in `plugins/ponytail/guidance.ts`. This is an independent Roam adaptation, not a runtime import from Pi CLI. If you have a separate Ponytail skill installed, remove the duplicate base skill from discovery after switching, or it may still apply even with this plugin Off. Standalone review, audit and debt prompts are independent.

## Attribution

Adapted from [Ponytail](https://github.com/DietrichGebert/ponytail/blob/4b36f09c2754e7663f93afe1ee8b79b684e59356/skills/ponytail/SKILL.md).

MIT License

Copyright (c) 2026 DietrichGebert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
