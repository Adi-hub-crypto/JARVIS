// Where JARVIS keeps things. Every file is plain JSON in data/, readable only by you (mode 0600).
// Set JARVIS_DATA to keep the folder somewhere else.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.JARVIS_DATA ? path.resolve(process.env.JARVIS_DATA) : path.join(ROOT, 'data');
export const dataPath = (...p) => path.join(DATA, ...p);

export function read(name, fallback) {
  try { return JSON.parse(fs.readFileSync(dataPath(name), 'utf8')); } catch { return fallback; }
}

// Writes to a temporary file first, so a crash halfway never leaves a broken one behind.
export function write(name, value) {
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  const file = dataPath(name);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

export const removeFile = name => fs.rmSync(dataPath(name), { force: true });
