# codex-handoff

A Claude Code plugin. When your Claude plan usage reaches 90% (or another threshold you set), Claude stops at a safe point, writes a handoff file into the repo and, if you turn it on, sends it to [Codex](https://github.com/openai/codex) so the work keeps going.

## How it works

1. **The status line sees usage.** Claude Code gives plan usage (`rate_limits.five_hour` and `rate_limits.seven_day`) only to the status line, not to hooks. `/codex-handoff:setup` installs a small status line probe that saves those numbers and then runs your existing status line, so what you see stays the same.
2. **A hook asks for the handoff.** After each tool call, on each prompt and when Claude is about to stop, a hook checks the saved usage. The first time either window reaches the threshold, it tells Claude to finish the current step and write `HANDOFF.md` with the goal, what's done, what's half done, the next steps, how to test, and open questions.
3. **The handoff goes to Codex (optional).** When Claude finishes the turn in which it wrote or updated that file, and **Send the handoff to Codex** is on, the hook starts Codex on it in the background:
   - with the [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) if it's installed (`codex-companion.mjs task --background --write`; check it with `/codex:status`)
   - otherwise with the `codex` CLI (`codex exec --sandbox workspace-write`), logging to `~/.claude/codex-handoff/`
   
   Codex is told to read the handoff, carry on, and keep the file up to date so Claude can pick the work back up later.

It asks once per session, and a resumed session doesn't ask again. Subagents are left alone. You see a one-line message when the handoff goes out.

## Install

```text
/plugin marketplace add rallat/claude-codex-handoff
/plugin install codex-handoff@codex-handoff
/codex-handoff:setup
```

Requires Node.js 18.18 or later and a Claude Pro or Max plan; other plans don't get usage numbers. To have Codex take over, also install the Codex plugin:

```text
/plugin marketplace add openai/codex-plugin-cc
/plugin install codex@openai-codex
/codex:setup
```

## Settings

Change these with `/plugin configure codex-handoff`:

| Option | Default | What it does |
|---|---|---|
| `enabled` | on | Turns the whole plugin on or off |
| `send_to_codex` | **off** | Starts Codex on the handoff, with write access to the repo |
| `threshold` | 90 | Usage % that triggers it (the higher of the 5-hour and weekly windows) |
| `handoff_path` | `HANDOFF.md` | Where the handoff is written, relative to the project root |

## Uninstall

Run `/codex-handoff:setup` and ask it to uninstall. That puts your previous status line back. Then run `/plugin uninstall codex-handoff`.

## Limits

- The hook runs between tool calls. If you hit the hard limit in the middle of one long reply, there's no handoff.
- Claude and Codex share the working tree. Claude is told to stop after the handoff, but if you keep working in the same session, you'll both be editing the same files.
- **Codex runs unattended with write access to the repo.** It follows a file Claude wrote after reading whatever was in the session, so a prompt injection Claude picked up can travel along. That's why sending is off by default; turn it on only where you'd let Codex run on its own.
- The `codex` CLI fallback doesn't work on Windows; use the Codex plugin there.
- Only your user-level status line is wrapped. A project-level `statusLine` overrides it and hides usage from the plugin.

## Development

```sh
npm test
claude plugin validate .
claude --plugin-dir .
```

MIT licensed.
