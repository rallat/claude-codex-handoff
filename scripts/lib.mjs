import { existsSync, readFileSync, readdirSync, statSync, openSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

export const configDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export const stateDir = (env = process.env) => join(configDir(env), 'codex-handoff');
export const safeId = (id) => String(id || 'unknown').replace(/[^\w-]/g, '_');

export function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

// Plugin options arrive as CLAUDE_PLUGIN_OPTION_<KEY> in hook processes.
export function options(env = process.env) {
  const bool = (v, d) => (v === undefined || v === '' ? d : /^(true|1|yes|on)$/i.test(v));
  const t = Number(env.CLAUDE_PLUGIN_OPTION_THRESHOLD);
  return {
    enabled: bool(env.CLAUDE_PLUGIN_OPTION_ENABLED, true),
    sendToCodex: bool(env.CLAUDE_PLUGIN_OPTION_SEND_TO_CODEX, false),
    threshold: t > 0 && t <= 100 ? t : 90,
    handoffPath: env.CLAUDE_PLUGIN_OPTION_HANDOFF_PATH || 'HANDOFF.md',
  };
}

// Highest plan-usage window that has not reset yet, from the status line snapshot.
export function usagePercent(snapshot, nowSec = Date.now() / 1000) {
  let best = null;
  for (const [window, w] of Object.entries(snapshot?.rate_limits || {})) {
    if (typeof w?.used_percentage !== 'number') continue;
    if (w.resets_at && w.resets_at <= nowSec) continue;
    if (!best || w.used_percentage > best.pct) best = { window, pct: w.used_percentage };
  }
  return best;
}

export function instructions(usage, opt, handoff) {
  const next = opt.sendToCodex
    ? 'When you finish this turn, the handoff is sent to Codex, which keeps working on it in the background.'
    : 'Codex or the next session will pick it up from there.';
  return [
    `Claude Code plan usage is at ${Math.round(usage.pct)}% (${usage.window} window), over the ${opt.threshold}% handoff threshold.`,
    `Finish the current step at a safe point, then use the Write tool to write a handoff to ${handoff}.`,
    'Write it for another coding agent that cannot see this conversation: the goal, what is done (files, commits),',
    'what is half done, the exact next steps, how to test, and open questions or risks.',
    next,
    'After writing it, stop working on the task and tell the user the handoff is ready.',
  ].join(' ');
}

// Pure state machine: what to do for one hook event. Asks once per session; sends at the end of
// the turn in which the handoff file changed, so a file written in several steps goes over whole.
export function decide({ event, stopHookActive, state, usage, opt, handoff, handoffMtime, now = Date.now() }) {
  if (state.done) return { state };
  if (event === 'Stop' && state.requestedAt && handoffMtime >= state.requestedAt) {
    return { state: { ...state, done: true }, send: opt.sendToCodex, handoffWritten: true };
  }
  if (!usage || usage.pct < opt.threshold) return { state };
  const msg = instructions(usage, opt, handoff);
  if (event === 'Stop') {
    if (stopHookActive || state.stopBlocked) return { state };
    return { state: { ...state, requestedAt: state.requestedAt ?? now, stopBlocked: true }, block: msg };
  }
  if (state.requestedAt) return { state };
  return { state: { ...state, requestedAt: now }, context: msg };
}

// The openai/codex-plugin-cc companion script, newest install first.
export function findCompanion(env = process.env) {
  const root = join(configDir(env), 'plugins');
  const found = [];
  const ls = (d) => { try { return readdirSync(d); } catch { return []; } };
  for (const m of ls(join(root, 'cache'))) {
    for (const v of ls(join(root, 'cache', m, 'codex'))) found.push(join(root, 'cache', m, 'codex', v, 'scripts', 'codex-companion.mjs'));
  }
  return found.filter(existsSync).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] || null;
}

export function codexPrompt(handoff) {
  return `You are taking over a task from Claude Code, which ran low on usage. Read ${handoff} first: it has the goal, what is done and the next steps. Continue the work in this repository from there, and keep ${handoff} up to date as you go so the next agent can pick it back up.`;
}

// Hand the work to Codex: the Codex plugin if installed, else the codex CLI. Returns a line for Claude.
export function sendToCodex(project, handoff, env = process.env) {
  const prompt = codexPrompt(handoff);
  const companion = findCompanion(env);
  if (companion) {
    // Run it as the Codex plugin would run itself, so /codex:status sees the job: its own root and data dir.
    const root = dirname(dirname(companion));
    const market = basename(dirname(dirname(root)));
    const r = spawnSync(process.execPath, [companion, 'task', '--background', '--write', '--fresh', '--cwd', project, prompt], {
      cwd: project, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: join(configDir(env), 'plugins', 'data', `codex-${market}`) },
    });
    if (r.status === 0) return `Sent to Codex through the Codex plugin. ${r.stdout.trim()}`;
    return `The Codex plugin failed to start the task (${(r.stderr || r.error?.message || '').trim()}). The handoff is still at ${handoff}.`;
  }
  if (spawnSync('codex', ['--version'], { encoding: 'utf8' }).status === 0) {
    const log = join(stateDir(env), `codex-${Date.now()}.log`);
    const fd = openSync(log, 'a');
    // shortcut: no shell, so on Windows the npm codex.cmd shim isn't found; use the Codex plugin there.
    const child = spawn('codex', ['exec', '--sandbox', 'workspace-write', prompt], { cwd: project, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return `Codex plugin not installed, so started the codex CLI in the background (pid ${child.pid}, log ${log}).`;
  }
  return `Codex is not installed (no Codex plugin, no codex CLI), so nothing was sent. The handoff is at ${handoff}.`;
}
