// Your routine, your dates, your tasks and the one-day edits to your plan.
// The routine is plain text in data/routine.json. On a Mac you can keep it in an Apple Note instead and JARVIS reads
// and writes that note.
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { read, write, removeFile } from './store.js';
import { helper } from './mac.js';
import { feature } from './life.js';
import { EMPTY_CALENDAR } from './defaults.js';
import { parseRoutine, routineText } from '../public/planner.js';

export { read, write, removeFile };
const APPLE_EPOCH = 978307200;
const sha = text => crypto.createHash('sha1').update(text).digest('hex');

// ---------- routine ----------
const BLANK = { title: 'Routine', text: 'Routine\n', parsed: { week: {}, recovery: [], habits: [], gym: [] }, noteId: null, error: null };
const stored = () => ({ ...BLANK, ...read('routine.json', {}) });
// Your timing choices for each item (time of day, minutes, a fixed clock time, or switched off), layered over the text.
export const readRoutinePrefs = () => read('routine-prefs.json', {});
export function readRoutine() {
  const r = stored(), prefs = readRoutinePrefs();
  const withPrefs = x => (prefs[x.id] ? { ...x, ...prefs[x.id] } : x);
  return { ...r, parsed: { ...r.parsed, habits: r.parsed.habits.map(withPrefs), recovery: r.parsed.recovery.map(withPrefs) }, prefs };
}
export function writeRoutineText(text) {
  write('routine.json', { ...stored(), text, hash: sha(text), parsed: parseRoutine(text), modified: new Date().toISOString(), readAt: new Date().toISOString(), error: null });
}

export async function saveRoutine({ routine, prefs }) {
  const cur = stored();
  if (prefs) {
    const clean = {};
    for (const [id, p] of Object.entries(prefs)) {
      const c = {};
      if (['morning', 'after-gym', 'evening', 'bed', 'after-meals', 'allday', 'blue-light', 'warm-shower'].includes(p.slot)) c.slot = p.slot;
      if (Number.isFinite(+p.mins) && +p.mins >= 0 && +p.mins <= 240 && p.mins !== '' && p.mins != null) c.mins = Math.round(+p.mins);
      if (/^\d{2}:\d{2}$/.test(p.time ?? '')) c.time = p.time;
      if (p.off) c.off = true;
      if (Object.keys(c).length) clean[id] = c;
    }
    write('routine-prefs.json', clean);
  }
  if (!routine) return readRoutine();
  const text = routineText(routine, cur.parsed);
  if (text.trim() === cur.text.trim()) return readRoutine();
  write('routine-backups.json', [...read('routine-backups.json', []), { at: new Date().toISOString(), text: cur.text }].slice(-20));
  if (cur.noteId && feature('notes')) await writeNote(cur.noteId, text);
  writeRoutineText(text);
  return readRoutine();
}

// ---------- routine in Apple Notes (optional, macOS) ----------
// Note bodies are gzip'd protobuf: Document(2) > Note(3) > text(2).
function pbField(buf, want) {
  let i = 0;
  const varint = () => { let r = 0, s = 0, b; do { b = buf[i++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return r; };
  while (i < buf.length) {
    const key = varint(), f = Math.floor(key / 8), wt = key % 8;
    if (wt === 0) varint(); else if (wt === 1) i += 8; else if (wt === 5) i += 4;
    else if (wt === 2) { const len = varint(); if (f === want) return buf.subarray(i, i + len); i += len; } else return null;
  }
  return null;
}
export async function syncRoutine() {
  if (!feature('notes')) return;
  const title = 'routine';
  try {
    const { rows } = await helper(['query', 'notes'], `select o.Z_PK pk, (select Z_UUID from Z_METADATA limit 1) uuid, o.ZTITLE1 title, o.ZMODIFICATIONDATE1 mod, d.ZDATA data from ZICCLOUDSYNCINGOBJECT o
      join ZICNOTEDATA d on d.ZNOTE = o.Z_PK where lower(trim(o.ZTITLE1)) = '${title}' and coalesce(o.ZMARKEDFORDELETION, 0) = 0
      order by o.ZMODIFICATIONDATE1 desc limit 1`, 60_000);
    if (!rows.length) { write('routine.json', { ...stored(), noteId: null, error: 'No note titled “Routine” in Apple Notes. JARVIS is using its own copy.' }); return; }
    const r = rows[0];
    const body = pbField(pbField(pbField(zlib.gunzipSync(Buffer.from(r.data, 'base64')), 2), 3), 2);
    const text = body ? body.toString('utf8') : '';
    const noteId = r.uuid ? `x-coredata://${r.uuid}/ICNote/p${r.pk}` : null, prev = stored();
    if (prev.hash === sha(text) && !prev.error && prev.noteId === noteId) return;
    write('routine.json', { title: r.title, modified: new Date((Number(r.mod) + APPLE_EPOCH) * 1000).toISOString(), text, hash: sha(text), noteId, parsed: parseRoutine(text), readAt: new Date().toISOString(), error: null });
  } catch (e) {
    write('routine.json', { ...stored(), error: /authorization/i.test(e.message) ? 'JARVIS Helper needs Full Disk Access to read Notes.' : e.message });
  }
}
const html = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function writeNote(noteId, text) {
  const [title, ...rest] = text.split('\n');
  const body = `<div><h1>${html(title)}</h1></div>${rest.map(l => `<div>${l ? html(l) : '<br>'}</div>`).join('')}`;
  const q = v => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  await helper(['applescript'], `with timeout of 40 seconds
tell application "Notes" to set body of note id ${q(noteId)} to ${q(body)}
end timeout
return "ok"`, 60_000);
}

// ---------- your dates (term times, exams, holidays, anything worth counting down to) ----------
export const readSchoolCalendar = () => ({ ...EMPTY_CALENDAR, ...read('school-calendar.json', {}) });

// ---------- tasks and edits to the plan ----------
export const readTasks = () => read('tasks.json', []);
export function saveTask(t) {
  if (!t?.title || !/^\d{4}-\d{2}-\d{2}$/.test(t.date ?? '')) throw new Error('A task needs a title and a date.');
  if (t.start && !/^\d{2}:\d{2}$/.test(t.start)) throw new Error('Time must look like 17:30.');
  const all = readTasks();
  const clean = { id: t.id || crypto.randomBytes(5).toString('hex'), title: String(t.title).slice(0, 140), date: t.date, start: t.start || null,
    mins: Math.max(5, Math.min(600, Number(t.mins) || 30)), deadline: t.deadline || null, goalId: t.goalId || null, project: t.project || null, done: !!t.done };
  const i = all.findIndex(x => x.id === clean.id);
  if (i >= 0) all[i] = clean; else all.push(clean);
  write('tasks.json', all.sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? ''))));
  return clean;
}
export function deleteTask(id) { write('tasks.json', readTasks().filter(t => t.id !== id)); }
export const readOverrides = () => read('overrides.json', {});
export function setOverride(date, id, o) {
  const all = readOverrides();
  all[date] ??= {};
  if (!o) delete all[date][id];
  else all[date][id] = { ...all[date][id], ...(o.start ? { start: o.start } : {}), ...(o.mins ? { mins: Number(o.mins) } : {}), ...(o.skip ? { skip: true } : {}) };
  write('overrides.json', all);
  return all;
}
