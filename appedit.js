// Changes you ask for in chat ("move gym to 5", "add a goal…", "make bedtime 22:30") applied straight to JARVIS's
// data, with an Undo that puts every touched file back exactly as it was.
import { readLife, saveLife, setLog } from './life.js';
import { read, write, removeFile, readTasks, saveTask, deleteTask, setOverride, readRoutine, saveRoutine, readSchoolCalendar } from './sources.js';
import { DOW, toMin } from '../public/planner.js';
import { matchItem } from '../public/intents.js';

const FILES = ['life.json', 'tasks.json', 'overrides.json', 'routine-prefs.json', 'routine.json', 'school-calendar.json', 'log.json'];
const HHMM = /^\d{2}:\d{2}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const SETTING_KEYS = { wake: 'wakeSchool', 'wake school': 'wakeSchool', 'wake work': 'wakeSchool', 'work start': 'schoolStart', 'work end': 'schoolEnd', 'wake off': 'wakeOff', 'wake weekend': 'wakeOff', leave: 'leaveHome', 'school start': 'schoolStart', 'school end': 'schoolEnd',
  home: 'homeBy', gym: 'gymSchool', 'gym school': 'gymSchool', 'gym off': 'gymOff', 'gym weekend': 'gymOff', dinner: 'dinner', bedtime: 'bedtime', bed: 'bedtime', brief: 'briefTime' };
const ALLOWED_SETTINGS = new Set(Object.values(SETTING_KEYS));
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (date, n) => { const x = new Date(`${date}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayNums = d => (Array.isArray(d) ? d : String(d ?? '').split(/[ ,/]+/)).map(x => (typeof x === 'number' ? x : DOW.findIndex(n => n.startsWith(String(x).toLowerCase().slice(0, 3))))).filter(x => x >= 0 && x <= 6);
const findBy = (list, idOrTitle, key = 'title') => list.find(x => x.id === idOrTitle) ?? list.find(x => String(x[key]).toLowerCase() === String(idOrTitle ?? '').toLowerCase()) ?? list.find(x => String(x[key]).toLowerCase().includes(String(idOrTitle ?? '').toLowerCase()));

// What each change does, in words, for the chat and the Undo button.
export function describe(a) {
  switch (a.kind) {
    case 'plan': return `${a.skip ? 'Skip' : a.done ? 'Tick' : a.tomorrow ? 'Move to tomorrow:' : 'Change'} ${a.item}${a.start ? ` to ${a.start}` : ''}${a.mins ? ` (${a.mins} min)` : ''}${a.date && a.date !== localDate() ? ` on ${a.date}` : ''}`;
    case 'task': return `Add “${a.title}” on ${a.date}${a.start ? ` at ${a.start}` : ''}`;
    case 'setting': return `Set ${a.key} to ${a.value}`;
    case 'lesson': return `${a.op === 'remove' ? 'Remove' : a.op === 'add' ? 'Add' : 'Update'} class: ${a.name}`;
    case 'goal': return `${a.op === 'remove' ? 'Remove' : a.op === 'add' ? 'Add' : 'Update'} goal: ${a.title ?? a.id}`;
    case 'project': return `${a.op === 'remove' ? 'Remove' : a.op === 'add' ? 'Add' : 'Update'} project: ${a.name ?? a.id}`;
    case 'habit': return `${a.off ? 'Turn off' : 'Set'} ${a.item}${a.time ? ` at ${a.time}` : ''}${a.mins ? ` for ${a.mins} min` : ''}`;
    case 'study': return `${DOW[dayNums([a.day])[0]] ?? a.day}: ${a.study ? a.study.map(x => `${x.subject} ${x.mins}m`).join(', ') : ''}${a.gym ? ` · gym ${a.gym}` : ''}`;
    case 'school_event': return `${a.op === 'remove' ? 'Remove' : 'Add'} date: ${a.title} (${a.date})`;
    default: return a.kind;
  }
}
// Removing something you can't easily recreate needs a click even when you asked by chat.
export const needsConfirm = a => a.op === 'remove' && ['goal', 'project', 'lesson'].includes(a.kind);

async function applyOne(a, planFor) {
  const life = readLife();
  switch (a.kind) {
    case 'plan': {
      const date = DATE.test(a.date ?? '') ? a.date : localDate();
      const it = matchItem([...planFor(date).items, ...planFor(date).unplaced], a.item);
      // "Put X back to normal" (also brings back an item skipped that day).
      if (a.reset) {
        const slug = String(a.item).toLowerCase().replace(/[^a-z0-9]+/g, '-'), ov = read('overrides.json', {})[date] ?? {};
        const id = it?.id ?? Object.keys(ov).find(k => k.includes(slug));
        if (!id || !ov[id]) throw new Error(`“${a.item}” isn’t changed on ${date}.`);
        setOverride(date, id, null); return `${it?.title ?? a.item} is back to its usual time on ${date}.`;
      }
      if (!it) throw new Error(`I couldn’t find “${a.item}” in the plan for ${date}.`);
      if (a.done != null) { setLog(date, it.id, !!a.done); if (it.taskId) { const t = readTasks().find(x => x.id === it.taskId); if (t) saveTask({ ...t, done: !!a.done }); } return `${a.done ? 'Ticked' : 'Unticked'} ${it.title}.`; }
      if (a.tomorrow) { saveTask({ title: it.title, date: addDays(date, 1), start: it.allDay ? null : HHMM.test(a.start ?? '') ? a.start : null, mins: it.mins || 30 }); setOverride(date, it.id, { skip: true }); return `Moved ${it.title} to tomorrow.`; }
      if (a.skip) { setOverride(date, it.id, { skip: true }); return `Skipped ${it.title}${date === localDate() ? ' today' : ` on ${date}`}.`; }
      if (!HHMM.test(a.start ?? '') && !(+a.mins > 0)) throw new Error('Tell me the new time or length.');
      setOverride(date, it.id, { start: HHMM.test(a.start ?? '') ? a.start : null, mins: +a.mins > 0 ? Math.round(+a.mins) : null });
      return `${it.title} is now ${HHMM.test(a.start ?? '') ? `at ${a.start}` : ''}${+a.mins > 0 ? ` for ${Math.round(+a.mins)} min` : ''}${date === localDate() ? ' today' : ` on ${date}`}.`;
    }
    case 'task': {
      if (a.op === 'update' || a.op === 'remove') {
        const t = findBy(readTasks(), a.id ?? a.task ?? a.title);
        if (!t) throw new Error(`No task called “${a.task ?? a.title}”.`);
        if (a.op === 'remove') { deleteTask(t.id); return `Removed ${t.title}.`; }
        const u = saveTask({ ...t, ...(a.newTitle ? { title: a.newTitle } : {}), ...(DATE.test(a.date ?? '') ? { date: a.date } : {}), ...(a.start === null || HHMM.test(a.start ?? '') ? { start: a.start } : {}),
          ...(+a.mins > 0 ? { mins: Math.round(+a.mins) } : {}), ...(a.deadline !== undefined ? { deadline: a.deadline } : {}), ...(a.done != null ? { done: !!a.done } : {}) });
        return `Updated ${u.title}${u.done ? ' (done)' : ''}: ${u.date}${u.start ? ` at ${u.start}` : ''}.`;
      }
      const t = saveTask({ title: a.title, date: DATE.test(a.date ?? '') ? a.date : localDate(), start: HHMM.test(a.start ?? '') ? a.start : null, mins: a.mins, deadline: a.deadline }); return `Added ${t.title} on ${t.date}${t.start ? ` at ${t.start}` : ''}.`; }
    case 'setting': {
      const key = ALLOWED_SETTINGS.has(a.key) ? a.key : SETTING_KEYS[String(a.key ?? '').toLowerCase()];
      if (!key || !HHMM.test(a.value ?? '')) throw new Error('That setting needs a time like 22:30.');
      life.settings[key] = a.value; saveLife(life); return `Done: ${key.replace(/([A-Z])/g, ' $1').toLowerCase()} is ${a.value}.`;
    }
    case 'lesson': {
      life.lessons ??= [];
      const t = findBy(life.lessons, a.id ?? a.name, 'name');
      if (a.op === 'remove') { if (!t) throw new Error(`No class called ${a.name}.`); life.lessons = life.lessons.filter(x => x !== t); saveLife(life); return `Removed ${t.name}.`; }
      const fields = { ...(a.name ? { name: a.name } : {}), ...(a.days ? { days: dayNums(a.days) } : {}), ...(HHMM.test(a.start ?? '') ? { start: a.start } : {}), ...(+a.mins > 0 ? { mins: Math.round(+a.mins) } : {}) };
      if (t && a.op !== 'add') { Object.assign(t, fields); saveLife(life); return `Updated ${t.name}.`; }
      if (!fields.name || !fields.days?.length || !fields.start) throw new Error('A new class needs a name, days and a start time.');
      life.lessons.push({ id: `t${Date.now().toString(36)}`, mins: 60, ...fields }); saveLife(life); return `Added ${fields.name}.`;
    }
    case 'goal': {
      const g = a.op === 'add' ? null : findBy(life.goals, a.id ?? a.title);
      if (a.op === 'remove') { if (!g) throw new Error('Goal not found.'); life.goals = life.goals.filter(x => x !== g); saveLife(life); return `Removed goal ${g.title}.`; }
      const set = {};
      for (const k of ['title', 'note']) if (typeof a[k] === 'string') set[k] = a[k].slice(0, 300);
      if (['todo', 'doing', 'done'].includes(a.status)) set.status = a.status;
      if (['study', 'work', 'health', 'life'].includes(a.cat)) set.cat = a.cat;
      for (const k of ['due', 'start']) if (DATE.test(a[k] ?? '')) set[k] = a[k];
      if (Array.isArray(a.progress) && a.progress.length === 2) set.progress = a.progress.map(Number);
      if (g) { Object.assign(g, set); saveLife(life); return `Updated ${g.title}.`; }
      if (!set.title) throw new Error('Goal not found.');
      life.goals.push({ id: `g${Date.now().toString(36)}`, cat: 'life', status: 'todo', ...set }); saveLife(life); return `Added goal ${set.title}.`;
    }
    case 'project': {
      const p = a.op === 'add' ? null : findBy(life.projects, a.id ?? a.name, 'name');
      if (a.op === 'remove') { if (!p) throw new Error('Project not found.'); life.projects = life.projects.filter(x => x !== p); saveLife(life); return `Removed project ${p.name}.`; }
      if (!p) { if (!a.name) throw new Error('Project not found.'); life.projects.push({ id: `p${Date.now().toString(36)}`, name: a.name, kind: a.projectKind ?? 'Project', status: a.status ?? 'building', url: '', about: a.about ?? '', next: (a.addNext ?? []).map(t => (typeof t === 'string' ? { text: t, due: null } : t)) }); saveLife(life); return `Added project ${a.name}.`; }
      for (const k of ['name', 'status', 'about']) if (typeof a[k] === 'string') p[k] = a[k];
      for (const t of a.addNext ?? []) p.next.push(typeof t === 'string' ? { text: t, due: null } : { text: t.text, due: DATE.test(t.due ?? '') ? t.due : null });
      if (a.doneNext) p.next = p.next.filter(n => !String(n.text ?? n).toLowerCase().includes(String(a.doneNext).toLowerCase()));
      saveLife(life); return `Updated ${p.name}.`;
    }
    case 'habit': {
      const r = readRoutine(), all = [...r.parsed.habits, ...r.parsed.recovery];
      const h = matchItem(all, a.item);
      if (!h) throw new Error(`No habit called ${a.item} in your routine.`);
      const prefs = { ...read('routine-prefs.json', {}) };
      prefs[h.id] = { ...prefs[h.id], ...(HHMM.test(a.time ?? '') ? { time: a.time } : {}), ...(a.time === null ? { time: undefined } : {}), ...(+a.mins >= 0 && a.mins != null ? { mins: Math.round(+a.mins) } : {}), ...(a.off != null ? { off: !!a.off } : {}) };
      write('routine-prefs.json', JSON.parse(JSON.stringify(prefs)));
      return `${h.title}: ${a.off ? 'switched off' : `${a.time ? `at ${a.time}` : ''}${a.mins != null ? ` ${a.mins} min` : ''}`} every day.`;
    }
    case 'study': {
      const r = readRoutine().parsed, d = dayNums([a.day])[0];
      if (d == null) throw new Error('Which day?');
      const week = structuredClone(r.week);
      week[d] ??= { study: [], gym: '' };
      if (Array.isArray(a.study)) week[d].study = a.study.filter(x => x.subject && +x.mins > 0).map(x => ({ subject: x.subject, mins: Math.round(+x.mins) }));
      if (typeof a.gym === 'string') week[d].gym = a.gym;
      await saveRoutine({ routine: { ...r, week } });
      return `Updated ${DOW[d]} in your routine.`;
    }
    case 'school_event': {
      const cal = readSchoolCalendar();
      if (a.op === 'remove') { const before = cal.events.length; cal.events = cal.events.filter(e => !(e.start === a.date && e.title.toLowerCase().includes(String(a.title).toLowerCase()))); if (cal.events.length === before) throw new Error('Date not found.'); }
      else { if (!DATE.test(a.date ?? '') || !a.title) throw new Error('A date needs a day and a title.'); cal.events.push({ start: a.date, ...(DATE.test(a.end ?? '') ? { end: a.end } : {}), title: a.title, type: ['closed', 'break', 'exam', 'ptm', 'event', 'half'].includes(a.eventType ?? a.type) ? (a.eventType ?? a.type) : 'event' }); cal.events.sort((x, y) => x.start.localeCompare(y.start)); }
      write('school-calendar.json', cal); return `${a.op === 'remove' ? 'Removed' : 'Added'} ${a.title} on ${a.date}.`;
    }
  }
  throw new Error(`I can’t change “${a.kind}” yet.`);
}

// Applies a batch; snapshots every file first so one Undo reverses the lot.
export async function applyEdits(actions, planFor) {
  const snap = Object.fromEntries(FILES.map(f => [f, read(f, null)]));
  const results = [];
  for (const a of actions) {
    try { results.push({ ok: true, text: await applyOne(a, planFor) }); } catch (e) { results.push({ ok: false, text: e.message }); }
  }
  if (!results.some(r => r.ok)) return { results, undo: null };
  const undo = { id: Math.random().toString(36).slice(2, 10), at: new Date().toISOString(), label: actions.map(describe).join('; '), snap };
  write('undo.json', [...read('undo.json', []), undo].slice(-15));
  return { results, undo: undo.id };
}
export async function undoEdit(id) {
  const all = read('undo.json', []), u = all.find(x => x.id === id);
  if (!u) throw new Error('That change can’t be undone any more.');
  // A file that didn't exist before the change is removed again.
  const routine = u.snap['routine.json'], changed = routine && routine.text !== read('routine.json', null)?.text;
  if (changed && routine.noteId) await saveRoutine({ routine: routine.parsed }).catch(() => {});   // a linked Apple Note goes back too
  for (const [f, v] of Object.entries(u.snap)) if (v != null) write(f, v); else removeFile(f);
  write('undo.json', all.filter(x => x.id !== id));
  return u.label;
}
