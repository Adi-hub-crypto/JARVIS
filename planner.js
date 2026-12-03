// Daily planner, shared by the page and the server.
// 1. parseRoutine() reads your routine, a plain-text note (focus blocks and training per weekday, recovery, daily habits).
// 2. buildDay() turns it into a timed, ordered day around school or work, classes and calendar events,
//    placing each habit at its natural time of day and fitting focus and project blocks into the free gaps.

export const DOW = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const toMin = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
export const toHHMM = min => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const dowOf = date => new Date(`${date}T12:00:00Z`).getUTCDay();

// ---------- routine note parser ----------
function parseDays(s) {
  const t = String(s ?? '').toLowerCase();
  if (!t.trim() || /every\s?day|everyday|daily|every night|each day/.test(t)) return { days: [0, 1, 2, 3, 4, 5, 6] };
  if (/weekend/.test(t)) return { days: [0, 6] };
  if (/weekday/.test(t)) return { days: [1, 2, 3, 4, 5] };
  const days = DOW.map((d, i) => (new RegExp(`\\b${d.slice(0, 3)}`).test(t) ? i : -1)).filter(i => i >= 0);
  const times = /(\d+)\s*(x|times)\s*(a|per)\s*week/.exec(t);
  if (days.length) return { days, either: /\bor\b/.test(t) && days.length === 2 };
  if (times) return { days: { 1: [3], 2: [2, 5], 3: [1, 3, 5], 4: [1, 2, 4, 6], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6] }[+times[1]] ?? [0, 1, 2, 3, 4, 5, 6] };
  return { days: [0, 1, 2, 3, 4, 5, 6] };
}
function parseStudy(s) {
  return String(s).split(/,|\band\b/).map(x => x.trim()).filter(Boolean).map(x => {
    const m = /([\d.]+)\s*(hours?|hrs?|h\b|minutes?|mins?|m\b)\s*(?:of\s+)?(.+)/i.exec(x);
    if (!m) return null;
    const mins = Math.round(parseFloat(m[1]) * (/^h/i.test(m[2]) ? 60 : 1));
    const subject = m[3].trim();
    return { subject, mins };
  }).filter(Boolean);
}
// Where in the day a habit or recovery item naturally goes.
export function slotFor(title) {
  const t = title.toLowerCase();
  if (/sunlight|sun light/.test(t)) return { slot: 'morning', mins: 10, order: 1 };
  if (/grounding/.test(t)) return { slot: 'morning', mins: 10, order: 2 };
  if (/breath/.test(t)) return { slot: 'morning', mins: 5, order: 3 };
  if (/lymphatic|hops/.test(t)) return { slot: 'morning', mins: 5, order: 4 };
  if (/cold shower/.test(t)) return { slot: 'morning', mins: 10, order: 5 };
  if (/morning|make (the |my )?bed|vitamin/.test(t)) return { slot: 'morning', mins: 5, order: 6 };
  if (/contrast shower/.test(t)) return { slot: 'after-gym', mins: 10, order: 9 };
  if (/stretch/.test(t)) return { slot: 'after-gym', mins: 10, order: 6 };
  if (/foam/.test(t)) return { slot: 'after-gym', mins: 10, order: 7 };
  if (/massage/.test(t)) return { slot: 'evening', mins: 20, order: 1 };
  if (/cupping/.test(t)) return { slot: 'evening', mins: 20, order: 2 };
  if (/walk after/.test(t)) return { slot: 'after-meals', mins: 10 };
  if (/blue.?light/.test(t)) return { slot: 'blue-light', mins: 0 };
  if (/warm shower/.test(t)) return { slot: 'warm-shower', mins: 15 };
  if (/in bed (by|at|before)/.test(t)) return { slot: 'bed', mins: 0, order: 1 };
  if (/no phone/.test(t)) return { slot: 'bed', mins: 0, order: 2 };
  if (/read/.test(t)) return { slot: 'bed', mins: 15, order: 3 };
  if (/journal|diary/.test(t)) return { slot: 'bed', mins: 10, order: 1 };
  if (/meditat/.test(t)) return { slot: 'bed', mins: 10, order: 4 };
  if (/10k|10,?000|\bsteps\b/.test(t)) return { slot: 'allday', mins: 0 };
  return { slot: 'evening', mins: 10, order: 5 };
}

export function parseRoutine(text) {
  const out = { week: {}, recovery: [], habits: [], gym: [] };
  let section = null, lastDay = null;
  for (const raw of String(text ?? '').split('\n')) {
    const l = raw.trim().replace(/^[-•*◦]\s*/, '');
    if (!l || /^routine$/i.test(l)) continue;
    const dm = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*[:\-–]\s*(.*)$/i.exec(l);
    if (dm) { lastDay = DOW.indexOf(dm[1].toLowerCase()); out.week[lastDay] = { study: parseStudy(dm[2]), gym: '', raw: l }; section = 'week'; continue; }
    if (/^(for\s+)?recovery\s*:?$/i.test(l)) { section = 'recovery'; continue; }
    if (/^daily\s*:?$/i.test(l)) { section = 'daily'; continue; }
    if (/^in (the )?gym\s*:?$/i.test(l)) { section = 'gym'; continue; }
    if (section === 'week') { if (lastDay != null && !out.week[lastDay].gym) out.week[lastDay].gym = l; continue; }
    if (!section) continue;
    if (section === 'recovery') {
      const [name, sched] = l.split(/\s+[-–]\s+/);
      const d = parseDays(sched ?? name);
      out.recovery.push({ id: `rec:${slug(name)}`, title: name.trim(), ...d, ...slotFor(name), raw: l });
    } else if (section === 'daily') {
      out.habits.push({ id: `habit:${slug(l)}`, title: l, ...slotFor(l), raw: l });
    } else if (section === 'gym') {
      const m = /^(.*?)\s+(everyday|every day|on weekends|weekends|\d+\s*(x|times)\s*a\s*week.*)$/i.exec(l);
      const name = (m ? m[1] : l.split(/\s+[-–]\s+/)[0]).trim();
      out.gym.push({ id: `gym:${slug(name)}`, title: name, ...parseDays(m ? m[2] : l), raw: l });
    }
  }
  return out;
}

// Turns an edited routine back into note text in the same style. Items that didn't change keep their original line.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export function daysText(days, either) {
  const d = [...new Set(days)].sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));
  if (d.length === 7) return 'Everyday';
  if (d.length === 2 && d.includes(0) && d.includes(6)) return 'Weekends';
  if (d.length === 5 && [1, 2, 3, 4, 5].every(x => d.includes(x))) return 'Weekdays';
  const names = d.map(x => cap(DOW[x]));
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${either ? 'or' : 'and'} ${names.at(-1)}` : names[0] ?? 'Everyday';
}
const durText = m => (m >= 60 && m % 30 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`);
const sameDays = (a, b) => a.length === b.length && a.every(x => b.includes(x));
export function routineText(r, old = { week: {}, recovery: [], habits: [], gym: [] }) {
  const lines = ['Routine', '', ''];
  for (const d of DAY_ORDER) {
    const w = r.week[d]; if (!w) continue;
    const o = old.week[d];
    const sameStudy = o && o.study.length === w.study.length && o.study.every((x, k) => x.subject === w.study[k].subject && x.mins === w.study[k].mins);
    lines.push(sameStudy && o.raw ? o.raw : `${cap(DOW[d])}: ${w.study.map(x => `${durText(x.mins)} of ${x.subject}`).join(', ')}`, '', ...(w.gym ? [w.gym, ''] : []));
  }
  lines.push('', 'For recovery:');
  for (const x of r.recovery) { const o = old.recovery.find(y => y.id === x.id); lines.push(o?.raw && o.title === x.title && sameDays(o.days, x.days) ? o.raw : `${x.title} - ${daysText(x.days, x.either)}`); }
  lines.push('', 'Daily:');
  for (const x of r.habits) { const o = old.habits.find(y => y.id === x.id); lines.push(o?.raw && o.title === x.title ? o.raw : x.title); }
  lines.push('', 'In Gym:');
  for (const x of r.gym) {
    const o = old.gym.find(y => y.id === x.id), dt = daysText(x.days);
    lines.push(o?.raw && o.title === x.title && sameDays(o.days, x.days) ? o.raw : dt === 'Everyday' ? `${x.title} everyday` : dt === 'Weekends' ? `${x.title} on weekends` : `${x.title} - ${dt}`);
  }
  return lines.join('\n');
}

// ---------- term calendar ----------
// What kind of day this is. People without a term calendar just have their usual school or work days.
export function schoolDayInfo(cal, date, workDays = [1, 2, 3, 4, 5]) {
  const dow = dowOf(date);
  const hits = (cal?.events ?? []).filter(e => date >= e.start && date <= (e.end ?? e.start));
  const closed = hits.find(e => e.type === 'closed' || e.type === 'break');
  const terms = cal?.terms ?? [];
  const inTerm = !terms.length || terms.some(t => date >= t.start && date <= t.end);
  const exam = hits.find(e => e.type === 'exam');
  const half = hits.find(e => e.type === 'half');
  const school = !closed && inTerm && workDays.includes(dow);
  return { school, half: !!half, closed: closed ?? null, exam: exam ?? null, events: hits.filter(e => !['closed', 'break', 'term'].includes(e.type)), dow };
}
export const placeWord = life => (life?.person?.kind === 'student' ? 'School' : 'Work');

// ---------- day builder ----------
// Your day's fixed times (Settings can change them).
export const SETTINGS = { wakeSchool: '07:00', wakeOff: '08:00', leaveHome: '08:15', schoolStart: '09:00', schoolEnd: '17:00', homeBy: '17:45', gymSchool: '18:30', gymOff: '10:00', dinner: '20:00', bedtime: '23:00', workDays: [1, 2, 3, 4, 5] };
// Timeline colours in the JARVIS palette: jade for focus, hot pink for tasks, calm tones for the rest.
const KIND_COLORS = { school: '#6b7a99', lesson: '#ffc857', study: '#2fe3c2', gym: '#5aa8ff', recovery: '#3be5a0', habit: '#9fd8cf', meal: '#5b6582', project: '#ff8fcb', task: '#ff66b8', event: '#b794f6', sleep: '#7c8cff', exam: '#ff3b5c' };
export const kindColor = k => KIND_COLORS[k] ?? '#888';
/**
 * routine: parseRoutine() output · life: life.json (daily/weekend blocks, settings, lessons) · cal: term calendar
 * extra: { events, canvas, recovery, steps, workoutDone, tasks, overrides, log }
 */
export function buildDay(routine, life, cal, date, extra = {}) {
  const st = { ...SETTINGS, ...(life.settings ?? {}) };
  const info = schoolDayInfo(cal, date, st.workDays ?? SETTINGS.workDays), dow = info.dow, place = placeWord(life), placeLower = place.toLowerCase();
  const low = extra.recovery != null && extra.recovery < 40;
  const overrides = extra.overrides?.[date] ?? {};
  // A one-day wake time ("wake at 9:20 tomorrow") moves that morning only; the settings stay as they are.
  const wake = toMin(overrides.wake?.start ?? (info.school ? st.wakeSchool : st.wakeOff));
  const items = [];
  const done = extra.log?.[date] ?? {};
  const add = it => {
    const o = overrides[it.id];
    if (o?.skip) return null;
    const start = o?.start ? toMin(o.start) : it.start;
    const mins = o?.mins ?? it.mins;
    const x = { ...it, start, mins, end: start + mins, pinned: !!o?.start, done: !!done[it.id] || !!it.autoDone, edited: !!o };
    items.push(x);
    return x;
  };
  const overlaps = (s, e) => items.filter(i => !i.allDay && i.mins > 0 && i.start < e && s < i.end);

  // 1. Fixed anchors: wake, the trip there and back, classes, calendar events, tasks with a time.
  const leave = Math.min(toMin(st.leaveHome), toMin(st.schoolStart)), schoolEnd = info.half ? Math.min(toMin('12:30'), toMin(st.schoolEnd)) : toMin(st.schoolEnd);
  const home = schoolEnd + Math.max(0, toMin(st.homeBy) - toMin(st.schoolEnd));
  add({ id: 'wake', title: 'Wake up', kind: 'habit', start: wake, mins: 0 });
  if (info.school) {
    // Working from home: no trip, so no travel blocks.
    if (leave < toMin(st.schoolStart)) add({ id: 'commute:am', title: `Leave for ${placeLower}`, kind: 'school', start: leave, mins: toMin(st.schoolStart) - leave });
    add({ id: 'school', title: info.exam ? `${place} · ${info.exam.title}` : info.half ? `${place} (half day)` : place, kind: info.exam ? 'exam' : 'school', start: toMin(st.schoolStart), mins: schoolEnd - toMin(st.schoolStart) });
    if (home > schoolEnd) add({ id: 'commute:pm', title: 'Travel home', kind: 'school', start: schoolEnd, mins: home - schoolEnd });
  }
  for (const e of info.events) add({ id: `cal:${slug(e.title)}`, title: e.title, kind: e.type === 'exam' ? 'exam' : 'event', start: 0, mins: 0, allDay: true, note: 'Your dates' });
  if (info.closed) add({ id: `cal:${slug(info.closed.title)}`, title: `${info.closed.title}: no ${placeLower}`, kind: 'event', start: 0, mins: 0, allDay: true, note: 'Your dates' });
  for (const t of life.lessons ?? []) if (t.days.includes(dow)) add({ id: `lesson:${slug(t.name)}`, title: t.name, kind: 'lesson', start: toMin(t.start), mins: t.mins, note: t.note ?? 'Class' });
  for (const e of extra.events ?? []) {
    if (e.allDay) { add({ id: `ev:${slug(e.title)}`, title: e.title, kind: 'event', start: 0, mins: 0, allDay: true, note: e.calendar }); continue; }
    const s = new Date(e.start), en = new Date(e.end);
    add({ id: `ev:${slug(e.title)}:${s.getHours()}`, title: e.title, kind: 'event', start: s.getHours() * 60 + s.getMinutes(), mins: Math.max(15, Math.round((en - s) / 60000)), note: e.calendar });
  }
  for (const t of (extra.tasks ?? []).filter(t => t.date === date && t.start)) add({ id: `task:${t.id}`, title: t.title, kind: 'task', start: toMin(t.start), mins: t.mins ?? 30, note: t.deadline ? `Deadline ${t.deadline}` : '', taskId: t.id, autoDone: t.done });

  // 2. Habits at their natural times (recovery items from the note merge with the daily list).
  const same = (a, b) => { const x = slug(a), y = slug(b); return x === y || x.startsWith(y) || y.startsWith(x); };
  const all = [...routine.habits, ...routine.recovery.filter(r => r.days.includes(dow) && !routine.habits.some(h => same(h.title, r.title)))].filter(h => !h.off);
  // Items you pinned to a clock time in the routine editor go exactly there; the rest follow their time of day.
  for (const h of all.filter(h => h.time && h.slot !== 'allday')) add({ id: h.id, title: h.title, kind: h.id.startsWith('rec:') ? 'recovery' : 'habit', start: toMin(h.time), mins: h.mins ?? 10, note: 'Your set time' });
  const habits = all.filter(h => !h.time || h.slot === 'allday');
  // Mornings before school or work are short (wake to leaving): the shower and breathwork go first, sunlight happens
  // on the way out, and whatever else doesn't fit moves to when you get home.
  const kindOf = h => (h.id.startsWith('rec:') ? 'recovery' : 'habit');
  const morning = habits.filter(h => h.slot === 'morning');
  const pri = h => (!info.school ? h.order ?? 9 : /cold shower/i.test(h.title) ? 0 : /sunlight/i.test(h.title) ? 20 : h.order ?? 9);
  const breakfastMins = info.school ? 15 : 20;
  const limit = info.school ? leave - breakfastMins : Infinity;
  let t = info.school ? wake : wake + 5;
  const afterSchool = [];
  for (const h of morning.sort((a, b) => pri(a) - pri(b))) {
    if (t + h.mins <= limit) { add({ id: h.id, title: h.title, kind: kindOf(h), start: t, mins: h.mins }); t += h.mins; }
    else if (/sunlight/i.test(h.title)) add({ id: h.id, title: `Sunlight on the way to ${placeLower}`, kind: kindOf(h), start: leave, mins: 0, note: 'Morning light helps set your body clock' });
    else afterSchool.push(h);
  }
  const breakfast = info.school ? Math.min(t, limit) : Math.max(t, wake + 30);
  add({ id: 'meal:breakfast', title: 'Breakfast', kind: 'meal', start: breakfast, mins: breakfastMins });
  const walk = habits.find(h => h.slot === 'after-meals');
  if (walk && (!info.school || breakfast + breakfastMins + 10 <= leave)) add({ id: `${walk.id}:breakfast`, title: 'Walk after breakfast', kind: 'habit', start: breakfast + breakfastMins, mins: 10 });
  let lunch = toMin('13:00');
  if (info.school) {
    let h0 = home;
    for (const h of afterSchool) { add({ id: h.id, title: h.title, kind: kindOf(h), start: h0, mins: h.mins, note: `Moved from the morning (no time before ${placeLower})` }); h0 += h.mins; }
    // Home by mid-afternoon: lunch is at home. Otherwise you eat there.
    lunch = home <= toMin('15:00') ? h0 : null;
  }
  if (lunch != null) {
    add({ id: 'meal:lunch', title: 'Lunch', kind: 'meal', start: lunch, mins: 30 });
    if (walk) add({ id: `${walk.id}:lunch`, title: 'Walk after lunch', kind: 'habit', start: lunch + 30, mins: 10 });
  }

  // 3. Gym, then the after-gym recovery stack.
  const split = /^rest( day)?$/i.test(routine.week[dow]?.gym ?? '') ? '' : routine.week[dow]?.gym ?? '';
  const rest = /rest|recovery|mobility/i.test(split);
  const gymRules = routine.gym.filter(g => g.days.includes(dow));
  // On days off, the gym waits until breakfast (and the walk after it) is done.
  const morningEnd = Math.max(0, ...items.filter(i => !i.allDay && i.start < toMin('12:00') && ['habit', 'recovery', 'meal'].includes(i.kind)).map(i => i.end));
  const gymStart = info.school ? toMin(st.gymSchool) : Math.max(toMin(st.gymOff), morningEnd), gymMins = rest || low ? 40 : 75;
  const gymItem = split ? add({ id: 'gym', title: low ? 'Mobility + easy cardio (low recovery)' : rest ? split : /^(gym|run|swim|walk|cycle|bike|yoga)/i.test(split) ? split : `Training: ${split}`, kind: 'gym', start: gymStart, mins: gymMins, note: gymRules.length ? `+ ${gymRules.map(g => g.title).join(', ')}` : '', autoDone: extra.workoutDone }) : null;
  let after = gymItem?.end ?? gymStart;
  for (const h of habits.filter(h => h.slot === 'after-gym').sort((a, b) => (a.order ?? 9) - (b.order ?? 9))) {
    add({ id: h.id, title: h.title, kind: 'recovery', start: after, mins: h.mins }); after += h.mins;
  }

  // 4. Evening: dinner moves around classes; the bed routine starts after any late one.
  let dinner = toMin(st.dinner);
  const clash = overlaps(dinner, dinner + 40).filter(i => ['lesson', 'event', 'task'].includes(i.kind))[0];
  if (clash) dinner = clash.start - 40 >= after ? clash.start - 40 : clash.end;
  add({ id: 'meal:dinner', title: 'Dinner', kind: 'meal', start: dinner, mins: 30 });
  if (walk && !overlaps(dinner + 30, dinner + 40).length) add({ id: `${walk.id}:dinner`, title: 'Walk after dinner', kind: 'habit', start: dinner + 30, mins: 10 });
  const target = toMin(st.bedtime) - (low ? 30 : 0);
  const lateEnd = Math.max(0, ...items.filter(i => ['lesson', 'event'].includes(i.kind) && !i.allDay && i.end > target - 90).map(i => i.end));
  const warmStart = Math.max(target - 25, lateEnd);
  const bed = Math.max(target, warmStart + 15);
  const blue = habits.find(h => h.slot === 'blue-light');
  if (blue) add({ id: blue.id, title: 'Blue-light blockers on', kind: 'habit', start: bed - 90, mins: 0 });
  // Evening recovery (massage, cupping…): first free gap after dinner, else between gym and dinner.
  const findGap = (mins, from, to) => {
    let cur = from;
    for (const [s0, e0] of items.filter(i => !i.allDay && i.mins > 0).map(i => [i.start, i.end]).sort((x, y) => x[0] - y[0])) {
      if (e0 <= cur) continue;
      if (s0 - cur >= mins && cur + mins <= to) return cur;
      cur = Math.max(cur, e0);
    }
    return cur + mins <= to ? cur : null;
  };
  const eveningLeft = [];
  for (const h of habits.filter(h => h.slot === 'evening').sort((a, c) => (a.order ?? 9) - (c.order ?? 9))) {
    const at = findGap(h.mins, dinner + 40, warmStart) ?? findGap(h.mins, after, dinner);
    if (at != null) add({ id: h.id, title: h.title, kind: 'recovery', start: at, mins: h.mins, note: h.either ? 'Or the other listed day' : '' });
    else eveningLeft.push({ id: h.id, title: h.title, kind: 'recovery', mins: h.mins });
  }
  const warm = habits.find(h => h.slot === 'warm-shower');
  if (warm) add({ id: warm.id, title: warm.title, kind: 'recovery', start: warmStart, mins: 15 });
  let b = bed;
  for (const h of habits.filter(h => h.slot === 'bed').sort((x, y) => (x.order ?? 9) - (y.order ?? 9))) {
    add({ id: h.id, title: /in bed (by|at|before)/i.test(h.title) ? `In bed by ${toHHMM(bed)}` : h.title, kind: 'sleep', start: b, mins: h.mins, note: /in bed (by|at|before)/i.test(h.title) && bed > target ? `Class runs late, target was ${toHHMM(target)}` : '' });
    b += h.mins;
  }
  const steps = habits.find(h => h.slot === 'allday');
  if (steps) add({ id: steps.id, title: steps.title, kind: 'habit', start: 0, mins: 0, allDay: true, autoDone: extra.steps >= 10000, note: extra.steps != null ? `${extra.steps.toLocaleString()} so far` : '' });

  // 5. Flexible blocks, hardest first, into the free gaps (5-min buffer after each).
  const weekend = dow === 0 || dow === 6;
  const flex = [
    ...(routine.week[dow]?.study ?? []).map(s => ({ id: `study:${slug(s.subject)}`, title: s.subject, kind: 'study', mins: s.mins })),
    ...(extra.canvas ?? []).filter(c => !c.done && c.due && c.due.slice(0, 10) <= date).map(c => ({ id: `canvas:${c.id}`, title: `Submit: ${c.title}`, kind: 'task', mins: 45, note: `${c.course} · due ${new Date(c.due).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` })),
    ...(extra.tasks ?? []).filter(x => x.date === date && !x.start).map(x => ({ id: `task:${x.id}`, title: x.title, kind: 'task', mins: x.mins ?? 30, note: x.deadline ? `Deadline ${x.deadline}` : '', taskId: x.id, autoDone: x.done })),
    ...((weekend ? life.weekend : life.daily) ?? []).filter(x => !x.days || x.days.includes(dow)).map(x => ({ id: x.id, title: x.title, kind: x.kind ?? 'project', mins: x.mins })),
  ].filter(f => !overrides[f.id]?.skip);
  for (const f of flex) if (overrides[f.id]?.start) { add({ ...f, start: 0 }); f.placed = true; }
  const dayStart = info.school ? home : wake + 60, dayEnd = warmStart;
  const freeSlots = () => {
    const iv = items.filter(i => !i.allDay && i.mins > 0).map(i => [i.start, i.end]).sort((x, y) => x[0] - y[0]);
    const out = []; let cur = dayStart;
    for (const [s, e] of iv) { if (e <= cur) continue; if (s > cur) out.push([cur, Math.min(s, dayEnd)]); cur = Math.max(cur, e); if (cur >= dayEnd) break; }
    if (cur < dayEnd) out.push([cur, dayEnd]);
    return out.filter(([s, e]) => e - s >= 20);
  };
  const unplaced = [...eveningLeft];
  for (const f of flex.filter(f => !f.placed)) {
    let need = f.mins, part = 0;
    while (need > 0) {
      const slot = freeSlots()[0];
      if (!slot) break;
      const len = Math.min(need, slot[1] - slot[0]);
      add({ id: part ? `${f.id}#${part}` : f.id, title: part ? `${f.title} (cont.)` : f.title, kind: f.kind, start: slot[0], mins: len, note: f.note, taskId: f.taskId, autoDone: f.autoDone, flexible: true });
      if (slot[1] - slot[0] > len + 5) items.push({ id: `buffer:${f.id}:${part}`, kind: 'buffer', start: slot[0] + len, mins: 5, end: slot[0] + len + 5, hidden: true });
      need -= len; part++;
    }
    if (need > 0) unplaced.push({ ...f, mins: need, partial: part > 0 });
  }
  const visible = items.filter(i => !i.hidden).sort((a, c) => (a.allDay === c.allDay ? a.start - c.start || a.mins - c.mins : a.allDay ? -1 : 1));
  const work = visible.filter(i => ['study', 'project', 'task'].includes(i.kind));
  const countable = visible.filter(i => !i.allDay && i.kind !== 'meal' && i.id !== 'wake');
  return { date, dow, info, low, bed, target, wake, items: visible, unplaced, split, gymRules: gymRules.map(g => g.title),
    totals: { work: work.reduce((a, i) => a + i.mins, 0), workDone: work.filter(i => i.done).reduce((a, i) => a + i.mins, 0), count: countable.length, done: countable.filter(i => i.done).length } };
}

// Inputs for buildDay from the raw data both the server and the page hold.
// m: WHOOP model (insights.buildModel) · events: calendar events · canvas: Canvas tasks
export function dayExtra({ m, events = [], canvas = [], tasks = [], overrides = {}, log = {} }, date) {
  const local = iso => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const w = m?.days.find(d => d.date === date) ?? null;
  return {
    events: events.filter(e => (e.allDay ? local(new Date(Date.parse(e.start) + 12 * 3600_000)) : local(e.start)) === date),
    canvas, tasks, overrides, log,
    recovery: w?.recovery ?? null, sleepPerf: w?.sleep?.perf ?? null, steps: w?.steps ?? null,
    workoutDone: !!w?.workouts.some(x => x.duration >= 20 * 60_000 && x.strain != null),
  };
}
// Items worth an alert on the phone: classes, training, study, tasks and the start of the wind-down.
export const ALERT_KINDS = new Set(['lesson', 'gym', 'study', 'task', 'project', 'exam']);
export const wantsAlert = it => ALERT_KINDS.has(it.kind) || /^in bed by|blue-light/i.test(it.title);
// What is happening now and what comes next (minutes since midnight).
export function nowNext(plan, nowMin) {
  const timed = plan.items.filter(i => !i.allDay && i.id !== 'wake');
  const now = timed.filter(i => i.mins > 0 && i.start <= nowMin && nowMin < i.end && !i.done).sort((a, b) => b.start - a.start)[0] ?? null;
  const next = timed.filter(i => i.start > nowMin && !i.done)[0] ?? null;
  const missed = timed.filter(i => i.end <= nowMin && !i.done && !['meal', 'school', 'sleep'].includes(i.kind) && i.mins > 0);
  return { now, next, missed };
}

// ---------- training & recovery pick (for the Coach) ----------
export function trainingPick(routine, date, whoop = {}) {
  const dow = dowOf(date), split = routine.week[dow]?.gym || 'Rest';
  const rec = whoop.recovery, sleepPerf = whoop.sleepPerf;
  const zone = rec == null ? 'unknown' : rec >= 67 ? 'green' : rec >= 34 ? 'yellow' : 'red';
  const rest = /rest|recovery|mobility/i.test(split);
  const extras = routine.gym.filter(g => g.days.includes(dow)).map(g => g.title);
  const tools = routine.recovery.filter(r => r.days.includes(dow)).map(r => r.title);
  let session, intensity, why;
  if (zone === 'red') { session = 'Mobility, stretching and 20–30 min easy Zone 2 cardio'; intensity = 'Very light (strain under 10)'; why = `Recovery is ${rec}%, so skip ${split.toLowerCase()} today and protect tomorrow.`; }
  else if (rest) { session = split; intensity = whoop.strap === false ? 'Light' : 'Light (strain under 10)'; why = 'Your routine makes today a rest day.'; }
  else if (zone === 'yellow') { session = `${split} at moderate weight`; intensity = 'Moderate (strain 10–14)'; why = `Recovery is ${rec}%: train, but keep 2–3 reps in reserve and skip max-effort sets.`; }
  else if (zone === 'green') { session = `${split}, push hard`; intensity = 'Hard (strain 14–18)'; why = `Recovery is ${rec}% (green): a good day for heavy sets and PR attempts.`; }
  else { session = split; intensity = 'Moderate'; why = whoop.strap === false ? 'From the training days in your routine.' : 'Recovery isn’t scored yet; start moderate and adjust.'; }
  const cardio = extras.filter(e => /cardio|hiit|4x4|swim/i.test(e));
  const notes = [];
  if (zone === 'red' && cardio.length) notes.push(`Swap ${cardio.join(', ')} for easy Zone 2.`);
  if (/4x4/i.test(extras.join(' ')) && zone !== 'red') notes.push('4×4 protocol: 4 rounds of 4 min at ~90% max HR with 3 min easy between.');
  if (sleepPerf != null && sleepPerf < 70) notes.push(`Sleep was ${sleepPerf}% of need: cut 1 working set per exercise.`);
  return { date, split, zone, recovery: rec, session, intensity, why, extras, tools, notes };
}
