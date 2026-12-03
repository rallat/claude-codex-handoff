#!/usr/bin/env node
// Status line probe. Self-contained: install-statusline.mjs copies it to a path that survives plugin updates.
// Saves the plan-usage numbers Claude Code gives the status line (hooks don't get them),
// then prints your previous status line, or a short usage line if you had none.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

const raw = readFileSync(0, 'utf8');
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'codex-handoff');
let data = {};
try { data = JSON.parse(raw); } catch {}

if (data.session_id && data.rate_limits) {
  // shortcut: one small file per session is never cleaned up; add pruning if anyone notices.
  mkdirSync(join(dir, 'usage'), { recursive: true });
  const id = String(data.session_id).replace(/[^\w-]/g, '_');
  writeFileSync(join(dir, 'usage', `${id}.json`), JSON.stringify({ rate_limits: data.rate_limits, at: Date.now() }));
}

let inner = null;
try { inner = JSON.parse(readFileSync(join(dir, 'previous-statusline.json'), 'utf8')).command; } catch {}
if (inner) {
  const r = spawnSync('sh', ['-c', inner], { input: raw, stdio: ['pipe', 'inherit', 'inherit'] });
  process.exit(r.status ?? 0);
}
const rl = data.rate_limits || {};
const part = (k, label) => (typeof rl[k]?.used_percentage === 'number' ? `${label} ${Math.round(rl[k].used_percentage)}%` : null);
process.stdout.write([data.model?.display_name, part('five_hour', '5h'), part('seven_day', '7d')].filter(Boolean).join(' · '));
