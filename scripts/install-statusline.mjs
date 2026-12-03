#!/usr/bin/env node
// Points the user's status line at the usage probe, keeping their old status line running inside it.
// --uninstall puts the old one back.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDir, stateDir } from './lib.mjs';

const settingsFile = join(configDir(), 'settings.json');
const dir = stateDir();
const probe = join(dir, 'statusline.mjs');
const previousFile = join(dir, 'previous-statusline.json');
const ours = `node "${probe}"`;

let settings = {};
if (existsSync(settingsFile)) {
  try { settings = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch (e) {
    console.error(`Could not parse ${settingsFile} (${e.message}); changed nothing.`);
    process.exit(1);
  }
}
// Keep a backup of the user's settings, and never leave a half-written file.
const save = () => {
  mkdirSync(dirname(settingsFile), { recursive: true });
  if (existsSync(settingsFile)) copyFileSync(settingsFile, `${settingsFile}.codex-handoff.bak`);
  writeFileSync(`${settingsFile}.tmp`, JSON.stringify(settings, null, 2) + '\n');
  renameSync(`${settingsFile}.tmp`, settingsFile);
};

if (process.argv.includes('--uninstall')) {
  if (settings.statusLine?.command !== ours) { console.log('The codex-handoff status line is not installed; nothing to do.'); process.exit(0); }
  let prev = null;
  try { prev = JSON.parse(readFileSync(previousFile, 'utf8')); } catch {}
  if (prev) settings.statusLine = prev; else delete settings.statusLine;
  save();
  rmSync(previousFile, { force: true });
  rmSync(probe, { force: true });
  console.log(prev ? `Restored your previous status line: ${prev.command}` : 'Removed the codex-handoff status line.');
  process.exit(0);
}

mkdirSync(dir, { recursive: true });
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs'), probe);
const current = settings.statusLine;
if (current?.command && current.command !== ours) writeFileSync(previousFile, JSON.stringify(current));
settings.statusLine = { ...current, type: 'command', command: ours };
save();
console.log(current?.command && current.command !== ours
  ? `Installed. Your status line (${current.command}) still shows; the probe runs around it.`
  : 'Installed. The status line now shows plan usage.');
