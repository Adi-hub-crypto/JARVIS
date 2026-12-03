// Life data on disk: the plan (goals, routine, habits, projects), the daily log of what got done,
// JARVIS's saved briefs and the facts it has been asked to remember.
import { read, write } from './store.js';
import { LIFE_TEMPLATE } from './defaults.js';

export function readLife() {
  const life = read('life.json', null);
  if (!life) return structuredClone(LIFE_TEMPLATE);
  const blank = structuredClone(LIFE_TEMPLATE);
  for (const p of life.projects ?? []) p.next = (p.next ?? []).map(n => (typeof n === 'string' ? { text: n, due: null } : n));
  return { ...blank, ...life, person: { ...blank.person, ...life.person }, settings: { ...blank.settings, ...life.settings, features: { ...blank.settings.features, ...life.settings?.features } } };
}
export const feature = name => !!readLife().settings.features[name];
export function saveLife(life) {
  if (!life || !Array.isArray(life.goals) || !Array.isArray(life.habits) || !Array.isArray(life.projects) || !life.week) throw new Error('Invalid life data');
  write('life.json', life);
}

export const readLog = () => read('log.json', {});
export function setLog(date, key, value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof key !== 'string' || key.length > 120) throw new Error('Invalid log entry');
  const log = readLog();
  log[date] ??= {};
  if (value) log[date][key] = true; else delete log[date][key];
  write('log.json', log);
  return log;
}

export const readBriefs = () => read('briefs.json', {});
export function saveBrief(date, brief) {
  const b = readBriefs();
  b[date] = brief;
  const keep = Object.keys(b).sort().slice(-60);
  write('briefs.json', Object.fromEntries(keep.map(k => [k, b[k]])));
}

export const readMemory = () => read('memory.json', []);
export function remember(facts) {
  const mem = readMemory();
  for (const f of facts) {
    const t = String(f).trim().slice(0, 300);
    if (t && !mem.some(m => m.text.toLowerCase() === t.toLowerCase())) mem.push({ text: t, at: new Date().toISOString() });
  }
  write('memory.json', mem.slice(-200));
  return mem;
}
export function forget(index) {
  const mem = readMemory();
  mem.splice(index, 1);
  write('memory.json', mem);
  return mem;
}

// Apple Health numbers sent from the iPhone Shortcut, one record per day.
export const readHealth = () => read('health.json', {});
export function ingestHealth(body) {
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body?.date ?? '') ? body.date : today;
  const clean = {};
  for (const [k, v] of Object.entries(body ?? {})) {
    if (k === 'date' || !/^[a-zA-Z][\w ]{0,40}$/.test(k)) continue;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.\-]/g, ''));
    if (Number.isFinite(n)) clean[k] = n;
  }
  if (!Object.keys(clean).length) throw new Error('No numbers in the Health data.');
  const all = readHealth();
  all[date] = { ...all[date], ...clean, at: new Date().toISOString() };
  const keep = Object.keys(all).sort().slice(-120);
  write('health.json', Object.fromEntries(keep.map(k => [k, all[k]])));
  return { date, saved: Object.keys(clean) };
}
