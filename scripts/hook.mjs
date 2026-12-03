#!/usr/bin/env node
// One entry point for SessionStart, UserPromptSubmit, PostToolUse and Stop.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { options, stateDir, safeId, readJson, usagePercent, decide, sendToCodex } from './lib.mjs';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
const event = input.hook_event_name;
const dir = stateDir();

if (event === 'SessionStart') {
  // Keep the installed status line copy in step with plugin updates.
  const copy = join(dir, 'statusline.mjs');
  if (existsSync(copy)) copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs'), copy);
  process.exit(0);
}

const opt = options();
if (!opt.enabled || input.agent_id) process.exit(0); // subagents don't hand off

const sid = safeId(input.session_id);
const project = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const handoff = resolve(project, opt.handoffPath);
const stateFile = join(dir, 'sessions', `${sid}.json`);
const state = readJson(stateFile) || {};

const result = decide({
  event,
  toolName: input.tool_name,
  filePath: input.tool_input?.file_path,
  stopHookActive: input.stop_hook_active,
  state,
  usage: usagePercent(readJson(join(dir, 'usage', `${sid}.json`))),
  opt,
  handoff,
});

if (JSON.stringify(result.state) !== JSON.stringify(state)) {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(result.state));
}

let context = result.context;
if (result.handoffWritten) {
  context = result.send
    ? `${sendToCodex(project, handoff)} Stop working on the task now and tell the user.`
    : `Handoff written to ${handoff} (sending to Codex is off). Stop working on the task now and tell the user.`;
}

if (result.block) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason: result.block }));
} else if (context) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: context } }));
}
