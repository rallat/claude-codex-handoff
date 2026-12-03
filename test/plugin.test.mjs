import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { options, usagePercent, decide } from '../scripts/lib.mjs';

const scripts = new URL('../scripts/', import.meta.url).pathname;
const opt = { enabled: true, sendToCodex: false, threshold: 90, handoffPath: 'HANDOFF.md' };
const handoff = '/repo/HANDOFF.md';
const high = { window: 'five_hour', pct: 92 };

test('options: defaults and parsing', () => {
  assert.deepEqual(options({}), opt);
  const o = options({ CLAUDE_PLUGIN_OPTION_ENABLED: 'false', CLAUDE_PLUGIN_OPTION_SEND_TO_CODEX: 'true', CLAUDE_PLUGIN_OPTION_THRESHOLD: '80' });
  assert.equal(o.enabled, false); assert.equal(o.sendToCodex, true); assert.equal(o.threshold, 80);
  assert.equal(options({ CLAUDE_PLUGIN_OPTION_THRESHOLD: '500' }).threshold, 90);
});

test('usagePercent: highest open window, ignores reset ones', () => {
  const snap = { rate_limits: { five_hour: { used_percentage: 50, resets_at: 2000 }, seven_day: { used_percentage: 95, resets_at: 500 } } };
  assert.deepEqual(usagePercent(snap, 1000), { window: 'five_hour', pct: 50 });
  assert.equal(usagePercent({}, 1000), null);
});

test('decide: asks once, then waits for the handoff', () => {
  const below = decide({ event: 'PostToolUse', state: {}, usage: { window: 'five_hour', pct: 89 }, opt, handoff });
  assert.equal(below.context, undefined);
  const first = decide({ event: 'PostToolUse', state: {}, usage: high, opt, handoff, now: 100 });
  assert.match(first.context, /HANDOFF\.md/);
  assert.equal(first.state.requestedAt, 100);
  assert.equal(decide({ event: 'PostToolUse', state: first.state, usage: high, opt, handoff }).context, undefined);
});

test('decide: Stop blocks once, never when stop_hook_active', () => {
  const s = decide({ event: 'Stop', state: {}, usage: high, opt, handoff, now: 100 });
  assert.ok(s.block);
  assert.equal(decide({ event: 'Stop', state: s.state, usage: high, opt, handoff }).block, undefined);
  assert.equal(decide({ event: 'Stop', stopHookActive: true, state: {}, usage: high, opt, handoff }).block, undefined);
});

test('decide: sends at the end of the turn once the handoff changed, only when on', () => {
  const w = { event: 'Stop', state: { requestedAt: 100 }, usage: high, handoff };
  assert.equal(decide({ ...w, opt, handoffMtime: 50 }).handoffWritten, undefined); // old file, not rewritten
  assert.equal(decide({ ...w, opt, handoffMtime: 150, event: 'PostToolUse' }).handoffWritten, undefined); // mid-turn
  const done = decide({ ...w, opt, handoffMtime: 150 });
  assert.deepEqual(done, { state: { requestedAt: 100, done: true }, send: false, handoffWritten: true });
  assert.equal(decide({ ...w, opt: { ...opt, sendToCodex: true }, handoffMtime: 150 }).send, true);
  assert.deepEqual(decide({ ...w, state: done.state, opt, handoffMtime: 150 }), { state: done.state });
});

function run(script, input, env, args = []) {
  return spawnSync(process.execPath, [join(scripts, script), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } });
}

test('end to end: status line saves usage, hook asks, handoff write is reported', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'cch-cfg-'));
  const repo = mkdtempSync(join(tmpdir(), 'cch-repo-'));
  const env = { CLAUDE_CONFIG_DIR: cfg, CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_OPTION_SEND_TO_CODEX: 'false' };
  const sl = run('statusline.mjs', { session_id: 's1', model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: 93, resets_at: 9e9 } } }, env);
  assert.equal(sl.stdout, 'Opus · 5h 93%');
  const ask = JSON.parse(run('hook.mjs', { hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: repo }, env).stdout);
  assert.match(ask.hookSpecificOutput.additionalContext, /93%/);
  writeFileSync(join(repo, 'HANDOFF.md'), '# Handoff');
  const done = JSON.parse(run('hook.mjs', { hook_event_name: 'Stop', session_id: 's1' }, env).stdout);
  assert.match(done.systemMessage, /sending to Codex is off/);
  assert.equal(run('hook.mjs', { hook_event_name: 'Stop', session_id: 's1' }, env).stdout, '');
  assert.equal(run('hook.mjs', { hook_event_name: 'Stop', session_id: 's1' }, { ...env, CLAUDE_PLUGIN_OPTION_ENABLED: 'false' }).stdout, '');
});

test('end to end: hands off to the Codex plugin companion when on', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'cch-cfg-'));
  const repo = mkdtempSync(join(tmpdir(), 'cch-repo-'));
  const comp = join(cfg, 'plugins', 'cache', 'openai-codex', 'codex', '1.0.6', 'scripts');
  mkdirSync(comp, { recursive: true });
  // Fake companion: records its arguments.
  writeFileSync(join(comp, 'codex-companion.mjs'), `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(join(cfg, 'args.json'))}, JSON.stringify(process.argv.slice(2))); console.log('started as job-1');`);
  const env = { CLAUDE_CONFIG_DIR: cfg, CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_OPTION_SEND_TO_CODEX: 'true' };
  mkdirSync(join(cfg, 'codex-handoff', 'sessions'), { recursive: true });
  writeFileSync(join(cfg, 'codex-handoff', 'sessions', 's2.json'), JSON.stringify({ requestedAt: 1 }));
  writeFileSync(join(repo, 'HANDOFF.md'), '# Handoff');
  const out = JSON.parse(run('hook.mjs', { hook_event_name: 'Stop', session_id: 's2' }, env).stdout);
  assert.match(out.systemMessage, /Codex plugin\. started as job-1/);
  const args = JSON.parse(readFileSync(join(cfg, 'args.json'), 'utf8'));
  assert.deepEqual(args.slice(0, 6), ['task', '--background', '--write', '--fresh', '--cwd', repo]);
});

test('install-statusline keeps and restores the previous status line', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'cch-cfg-'));
  const settings = join(cfg, 'settings.json');
  writeFileSync(settings, JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: 'echo hi', padding: 1 } }));
  const env = { CLAUDE_CONFIG_DIR: cfg };
  assert.equal(run('install-statusline.mjs', {}, env).status, 0);
  const s = JSON.parse(readFileSync(settings, 'utf8'));
  assert.match(s.statusLine.command, /codex-handoff[/\\]statusline\.mjs/);
  assert.equal(s.statusLine.padding, 1); assert.equal(s.model, 'opus');
  assert.equal(run('statusline.mjs', { session_id: 'x' }, env).stdout.trim(), 'hi');
  run('install-statusline.mjs', {}, env); // reinstall must not lose the original
  run('install-statusline.mjs', {}, env, ['--uninstall']);
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).statusLine, { type: 'command', command: 'echo hi', padding: 1 });
  assert.equal(existsSync(join(cfg, 'codex-handoff', 'statusline.mjs')), false);
});
