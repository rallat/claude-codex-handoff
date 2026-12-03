---
name: setup
description: Install or remove the codex-handoff status line probe, which lets the plugin see plan usage. Use when the user runs /codex-handoff:setup or asks to set up, check or uninstall codex-handoff.
disable-model-invocation: true
---

Claude Code gives plan usage only to the status line, not to hooks, so this plugin needs a small status line probe. The probe saves the usage numbers and then runs the user's existing status line, so what they see doesn't change.

1. Tell the user this changes `statusLine` in their user settings (`~/.claude/settings.json`) and that `--uninstall` puts the old one back.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/install-statusline.mjs"`, adding `--uninstall` if the user asked to remove it. Report its output.
3. Say that usage numbers appear only on Pro and Max plans, after the first reply in a session.
4. Show the current options and how to change them: `/plugin configure codex-handoff` (on/off, send to Codex on/off, threshold, handoff file). Sending to Codex is off by default. Turning it on uses the Codex plugin (`/plugin marketplace add openai/codex-plugin-cc`, then `/plugin install codex@openai-codex`) if installed, else the `codex` CLI.
