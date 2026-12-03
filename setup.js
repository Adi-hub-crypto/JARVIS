// First run: turns the answers from the setup screen into a life, a routine and settings.
import { readLife, saveLife } from './life.js';
import { writeRoutineText } from './sources.js';
import { HABIT_CHOICES, DAY_PRESETS } from './defaults.js';
import { routineText, slotFor } from '../public/planner.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const HHMM = /^\d{2}:\d{2}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMES = ['wakeSchool', 'wakeOff', 'leaveHome', 'schoolStart', 'schoolEnd', 'homeBy', 'gymSchool', 'gymOff', 'dinner', 'bedtime'];
// A week that trains on the days you picked: easy to change later in Today › Edit routine.
const SPLITS = ['Upper body', 'Easy cardio', 'Lower body', 'Full body', 'Cardio', 'Mobility', 'Full body'];

export const setupChoices = () => ({ habits: HABIT_CHOICES, presets: DAY_PRESETS });

export function finishSetup(b) {
  const life = readLife(), p = b.person ?? {}, s = b.settings ?? {};
  if (!clip(p.name, 60)) throw new Error('Tell JARVIS your name.');
  life.person = { ...life.person, name: clip(p.name, 60), short: clip(p.short, 30) || clip(p.name, 60).split(' ')[0], kind: ['student', 'work', 'other'].includes(p.kind) ? p.kind : 'other',
    stage: clip(p.stage, 80), place: clip(p.place, 80), city: clip(p.city, 60), mission: clip(p.mission, 240), focus: clip(p.focus, 240) };
  for (const k of TIMES) if (HHMM.test(s[k] ?? '')) life.settings[k] = s[k];
  if (Array.isArray(s.workDays)) life.settings.workDays = s.workDays.map(Number).filter(d => d >= 0 && d <= 6);
  if (HHMM.test(s.wakeSchool ?? '')) life.settings.briefTime = s.wakeSchool;
  life.goals = [...life.goals, ...(b.goals ?? []).filter(g => clip(g.title, 140)).slice(0, 10).map((g, k) => ({
    id: `g${Date.now().toString(36)}${k}`, title: clip(g.title, 140), cat: ['study', 'work', 'health', 'life'].includes(g.cat) ? g.cat : 'life', status: 'todo', ...(DATE.test(g.due ?? '') ? { due: g.due } : {}) }))];
  const focus = (b.focus ?? []).map(f => ({ subject: clip(f.subject, 40), mins: Math.max(10, Math.min(240, Math.round(+f.mins) || 45)), days: (f.days ?? []).map(Number) })).filter(f => f.subject);
  const trains = (b.training ?? []).map(Number), habits = (b.habits ?? []).map(h => clip(h, 60)).filter(Boolean).slice(0, 20);
  let n = 0;
  const week = Object.fromEntries([1, 2, 3, 4, 5, 6, 0].map(d => [d, { study: focus.filter(f => !f.days.length || f.days.includes(d)).map(({ subject, mins }) => ({ subject, mins })), gym: trains.includes(d) ? SPLITS[n++ % SPLITS.length] : '' }]));
  const named = habits.map(h => (h === 'In bed by bedtime' ? `In bed by ${life.settings.bedtime}` : h));
  const routine = { week, habits: named.map(h => ({ id: h, title: h, ...slotFor(h) })), recovery: [], gym: [] };
  writeRoutineText(routineText(routine));
  life.setUp = true;
  saveLife(life);
  return life;
}
