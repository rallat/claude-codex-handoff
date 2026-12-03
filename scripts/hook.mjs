#!/usr/bin/env node
// One entry point for SessionStart, UserPromptSubmit, PostToolUse and Stop.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync, renameSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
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
let handoff = resolve(project, opt.handoffPath);
const rel = relative(project, handoff);
if (!rel || rel.startsWith('..') || isAbsolute(rel)) handoff = resolve(project, 'HANDOFF.md'); // stay inside the repo
const stateFile = join(dir, 'sessions', `${sid}.json`);
const state = readJson(stateFile) || {};
let handoffMtime = 0;
try { handoffMtime = statSync(handoff).mtimeMs; } catch {}

const result = decide({
  event,
  stopHookActive: input.stop_hook_active,
  state,
  usage: usagePercent(readJson(join(dir, 'usage', `${sid}.json`))),
  opt,
  handoff,
  handoffMtime,
});

if (JSON.stringify(result.state) !== JSON.stringify(state)) {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(`${stateFile}.tmp`, JSON.stringify(result.state));
  renameSync(`${stateFile}.tmp`, stateFile);
}

if (result.handoffWritten) {
  const msg = result.send ? sendToCodex(project, handoff) : `codex-handoff: handoff written to ${handoff} (sending to Codex is off).`;
  process.stdout.write(JSON.stringify({ systemMessage: msg }));
} else if (result.block) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason: result.block }));
} else if (result.context) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: result.context } }));
}
