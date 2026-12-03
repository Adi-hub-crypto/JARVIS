// Turns the raw WHOOP cache into one record per day, personal baselines and insights.
// Anything WHOOP scores itself (recovery, strain, sleep performance) is shown as-is;
// everything else here (ranges, targets, bedtimes, correlations) is derived from your own history.

const H = 3.6e6;
const MIN = 60_000;

// ---------- formatting ----------
export const fmt = {
  pct: v => v == null ? '—' : `${Math.round(v)}%`,
  n1: v => v == null ? '—' : v.toFixed(1),
  int: v => v == null ? '—' : Math.round(v).toLocaleString(undefined),
  hm(ms) {
    if (ms == null || !Number.isFinite(ms)) return '—';
    const sign = ms < 0 ? '−' : '';
    const m = Math.round(Math.abs(ms) / MIN);
    return `${sign}${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  },
  clock(min) {
    if (min == null) return '—';
    const m = ((Math.round(min) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  },
  date: (ymd, o = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' }),
  sport: s => (s || 'activity').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
  signed: (v, f = x => x.toFixed(1)) => v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${f(Math.abs(v))}`,
};

// ---------- stats ----------
const finite = a => a.filter(v => v != null && Number.isFinite(v));
export const mean = a => { const v = finite(a); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
export const sd = a => {
  const v = finite(a); if (v.length < 2) return null;
  const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
};
export const median = a => {
  const v = finite(a).sort((x, y) => x - y); if (!v.length) return null;
  const h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
};
export function linreg(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  if (!sxx || !syy) return null;
  return { slope: sxy / sxx, r: sxy / Math.sqrt(sxx * syy), n };
}

// ---------- time ----------
const offsetMin = o => {
  const m = /^([+-])(\d\d):?(\d\d)$/.exec(o || '+00:00');
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
};
// A Date whose UTC fields read as the wall-clock time where the data was recorded.
const wall = (iso, off) => new Date(Date.parse(iso) + offsetMin(off) * MIN);
const minuteOfDay = d => d.getUTCHours() * 60 + d.getUTCMinutes();
// Bedtimes straddle midnight: map 12:00–23:59 to 720–1439 and 00:00–11:59 to 1440–2159 so they average properly.
export const bedAxis = m => m == null ? null : m < 720 ? m + 1440 : m;

// ---------- recovery zones ----------
export const zone = r => r == null ? 'none' : r >= 67 ? 'green' : r >= 34 ? 'yellow' : 'red';
export const zoneColor = r => ({ green: 'var(--green)', yellow: 'var(--yellow)', red: 'var(--red)', none: 'var(--muted)' })[zone(r)];
export const zoneWord = r => ({ green: 'in the green', yellow: 'in the yellow', red: 'in the red', none: 'not scored' })[zone(r)];

// ---------- model ----------
function sleepInfo(s) {
  const sc = s.score_state === 'SCORED' ? s.score : null;
  const st = sc?.stage_summary ?? {};
  const nd = sc?.sleep_needed;
  const light = st.total_light_sleep_time_milli ?? 0;
  const sws = st.total_slow_wave_sleep_time_milli ?? 0;
  const rem = st.total_rem_sleep_time_milli ?? 0;
  const parts = nd ? {
    baseline: nd.baseline_milli, debt: nd.need_from_sleep_debt_milli,
    strain: nd.need_from_recent_strain_milli, nap: nd.need_from_recent_nap_milli,
  } : null;
  const bed = wall(s.start, s.timezone_offset), up = wall(s.end, s.timezone_offset);
  return {
    id: s.id, start: s.start, end: s.end, nap: s.nap, scored: !!sc,
    inBed: st.total_in_bed_time_milli ?? (Date.parse(s.end) - Date.parse(s.start)),
    awake: st.total_awake_time_milli ?? null, noData: st.total_no_data_time_milli ?? 0,
    light, sws, rem, asleep: sc ? light + sws + rem : null, restorative: sc ? sws + rem : null,
    cycles: st.sleep_cycle_count ?? null, disturbances: st.disturbance_count ?? null,
    need: parts ? parts.baseline + parts.debt + parts.strain + parts.nap : null, parts,
    perf: sc?.sleep_performance_percentage ?? null, consistency: sc?.sleep_consistency_percentage ?? null,
    efficiency: sc?.sleep_efficiency_percentage ?? null, resp: sc?.respiratory_rate ?? null,
    bedMin: minuteOfDay(bed), wakeMin: minuteOfDay(up),
  };
}

function workoutInfo(w) {
  const sc = w.score_state === 'SCORED' ? w.score : null;
  const z = sc?.zone_durations;
  return {
    id: w.id, sport: w.sport_name, start: w.start, end: w.end, off: w.timezone_offset,
    startMin: minuteOfDay(wall(w.start, w.timezone_offset)),
    date: wall(w.start, w.timezone_offset).toISOString().slice(0, 10),
    duration: Date.parse(w.end) - Date.parse(w.start),
    strain: sc?.strain ?? null, avgHr: sc?.average_heart_rate ?? null, maxHr: sc?.max_heart_rate ?? null,
    kcal: sc?.kilojoule != null ? sc.kilojoule / 4.184 : null,
    distance: sc?.distance_meter ?? null, altitude: sc?.altitude_gain_meter ?? null, recorded: sc?.percent_recorded ?? null,
    zones: z ? [z.zone_zero_milli, z.zone_one_milli, z.zone_two_milli, z.zone_three_milli, z.zone_four_milli, z.zone_five_milli].map(v => v ?? 0) : null,
  };
}

export function buildModel(cache) {
  const recByCycle = new Map(cache.recoveries.map(r => [r.cycle_id, r]));
  const sleepsByCycle = new Map();
  for (const s of cache.sleeps) {
    if (!sleepsByCycle.has(s.cycle_id)) sleepsByCycle.set(s.cycle_id, []);
    sleepsByCycle.get(s.cycle_id).push(s);
  }
  const workouts = [...cache.workouts].sort((a, b) => a.start.localeCompare(b.start));
  const cycles = [...cache.cycles].sort((a, b) => a.start.localeCompare(b.start));

  const days = cycles.map((c, i) => {
    const t0 = Date.parse(c.start), t1 = c.end ? Date.parse(c.end) : Infinity;
    const rec = recByCycle.get(c.id);
    const rs = rec?.score_state === 'SCORED' ? rec.score : null;
    const sl = sleepsByCycle.get(c.id) ?? [];
    const main = sl.find(s => s.id === rec?.sleep_id)
      ?? sl.filter(s => !s.nap).sort((a, b) => (Date.parse(b.end) - Date.parse(b.start)) - (Date.parse(a.end) - Date.parse(a.start)))[0];
    const cs = c.score_state === 'SCORED' ? c.score : null;
    // A cycle starts when you fall asleep, so the day it belongs to is the one you wake into.
    const date = new Date(t0 + offsetMin(c.timezone_offset) * MIN + 12 * H).toISOString().slice(0, 10);
    return {
      i, id: c.id, date, start: c.start, end: c.end, live: !c.end, off: c.timezone_offset,
      strain: cs?.strain ?? null, kcal: cs ? cs.kilojoule / 4.184 : null,
      avgHr: cs?.average_heart_rate ?? null, maxHr: cs?.max_heart_rate ?? null, steps: c.step_count ?? null,
      recovery: rs?.recovery_score ?? null, hrv: rs?.hrv_rmssd_milli ?? null, rhr: rs?.resting_heart_rate ?? null,
      spo2: rs?.spo2_percentage ?? null, skinTemp: rs?.skin_temp_celsius ?? null, calibrating: !!rs?.user_calibrating,
      sleep: main ? sleepInfo(main) : null,
      naps: sl.filter(s => s.nap && s !== main).map(sleepInfo),
      workouts: workouts.filter(w => { const t = Date.parse(w.start); return t >= t0 && t < t1; }).map(workoutInfo),
    };
  });

  // VO2 max estimate (Uth et al. 2004): 15.3 × max HR / resting HR. A rough population formula, not WHOOP's model.
  const hrMax = cache.body?.max_heart_rate;
  for (const d of days) d.vo2 = hrMax && d.rhr ? 15.3 * hrMax / d.rhr : null;

  return {
    days,
    profile: cache.profile ?? {},
    body: cache.body ?? {},
    syncedAt: cache.syncedAt,
    workouts: days.flatMap(d => d.workouts.map(w => ({ ...w, dayIdx: d.i }))),
  };
}

// ---------- metrics ----------
const hrsFmt = v => v == null ? '—' : fmt.hm(v * H);
export const METRICS = {
  recovery:     { label: 'Recovery', get: d => d.recovery, fmt: fmt.pct, better: 1, color: 'var(--green)', min: 0, max: 100 },
  hrv:          { label: 'HRV', get: d => d.hrv, fmt: v => v == null ? '—' : `${Math.round(v)} ms`, better: 1, color: 'var(--cyan)' },
  rhr:          { label: 'Resting heart rate', get: d => d.rhr, fmt: v => v == null ? '—' : `${Math.round(v)} bpm`, better: -1, color: 'var(--red)' },
  resp:         { label: 'Respiratory rate', get: d => d.sleep?.resp ?? null, fmt: v => v == null ? '—' : `${v.toFixed(1)} rpm`, better: 0, color: 'var(--cyan)' },
  spo2:         { label: 'Blood oxygen', get: d => d.spo2, fmt: v => v == null ? '—' : `${v.toFixed(1)}%`, better: 1, color: 'var(--cyan)' },
  skinTemp:     { label: 'Skin temperature', get: d => d.skinTemp, fmt: v => v == null ? '—' : `${v.toFixed(1)}°C`, better: 0, color: 'var(--yellow)' },
  strain:       { label: 'Day strain', get: d => d.strain, fmt: fmt.n1, better: 0, color: 'var(--blue)', min: 0, max: 21 },
  kcal:         { label: 'Calories', get: d => d.kcal, fmt: v => v == null ? '—' : `${fmt.int(v)} kcal`, better: 0, color: 'var(--blue)' },
  steps:        { label: 'Steps', get: d => d.steps, fmt: fmt.int, better: 1, color: 'var(--blue)' },
  avgHr:        { label: 'Average heart rate', get: d => d.avgHr, fmt: v => v == null ? '—' : `${Math.round(v)} bpm`, better: 0, color: 'var(--red)' },
  sleepHours:   { label: 'Hours of sleep', get: d => d.sleep?.asleep != null ? d.sleep.asleep / H : null, fmt: hrsFmt, better: 1, color: 'var(--sleep)' },
  sleepNeed:    { label: 'Sleep needed', get: d => d.sleep?.need != null ? d.sleep.need / H : null, fmt: hrsFmt, better: 0, color: 'var(--sleep)' },
  sleepPerf:    { label: 'Sleep performance', get: d => d.sleep?.perf ?? null, fmt: fmt.pct, better: 1, color: 'var(--sleep)', min: 0, max: 100 },
  sleepEff:     { label: 'Sleep efficiency', get: d => d.sleep?.efficiency ?? null, fmt: fmt.pct, better: 1, color: 'var(--sleep)' },
  sleepCons:    { label: 'Sleep consistency', get: d => d.sleep?.consistency ?? null, fmt: fmt.pct, better: 1, color: 'var(--sleep)' },
  restorative:  { label: 'Restorative sleep', get: d => d.sleep?.restorative != null ? d.sleep.restorative / H : null, fmt: hrsFmt, better: 1, color: 'var(--rem)' },
  sws:          { label: 'Deep (SWS) sleep', get: d => d.sleep?.scored ? d.sleep.sws / H : null, fmt: hrsFmt, better: 1, color: 'var(--sws)' },
  rem:          { label: 'REM sleep', get: d => d.sleep?.scored ? d.sleep.rem / H : null, fmt: hrsFmt, better: 1, color: 'var(--rem)' },
  shortfall:    { label: 'Sleep shortfall', get: d => d.sleep?.need != null && d.sleep.asleep != null ? Math.max(0, d.sleep.need - d.sleep.asleep) / H : null, fmt: hrsFmt, better: -1, color: 'var(--red)' },
  disturbances: { label: 'Disturbances', get: d => d.sleep?.disturbances ?? null, fmt: fmt.int, better: -1, color: 'var(--sleep)' },
  bedtime:      { label: 'Bedtime', get: d => d.sleep ? bedAxis(d.sleep.bedMin) : null, fmt: fmt.clock, better: -1, color: 'var(--sleep)' },
  wake:         { label: 'Wake time', get: d => d.sleep?.wakeMin ?? null, fmt: fmt.clock, better: 0, color: 'var(--sleep)' },
  vo2:          { label: 'VO2 max (est.)', get: d => d.vo2, fmt: v => v == null ? '—' : v.toFixed(1), better: 1, color: 'var(--cyan)' },
};

// ---------- healthspan habits ----------
// WHOOP Age is built from nine inputs; the API exposes seven of them. Each is scored against widely used
// targets over the last 4 weeks, and compared with the 4 weeks before for direction ("pace").
export function healthspan(m, i = m.days.length - 1) {
  const span = (from, to) => m.days.slice(Math.max(0, from), Math.max(0, to));
  const cur = span(i - 27, i + 1), prev = span(i - 55, i - 27);
  const weeks = ds => Math.max(1, ds.length / 7);
  const zoneMin = (ds, ks) => ds.reduce((a, d) => a + d.workouts.reduce((b, w) => b + (w.zones ? ks.reduce((c, k) => c + w.zones[k], 0) : 0), 0), 0) / 60_000 / weeks(ds);
  const strength = ds => ds.reduce((a, d) => a + d.workouts.filter(w => /weight|strength|functional|crossfit|powerlifting|hiit/.test(w.sport)).reduce((b, w) => b + w.duration, 0), 0) / 60_000 / weeks(ds);
  const avg = (ds, key) => mean(ds.map(METRICS[key].get));
  const items = [
    { key: 'sleepCons', label: 'Sleep consistency', f: ds => avg(ds, 'sleepCons'), fmt: v => `${Math.round(v)}%`, good: v => v >= 80, ok: v => v >= 65, target: '80%+', better: 1 },
    { key: 'sleepHours', label: 'Hours of sleep', f: ds => avg(ds, 'sleepHours'), fmt: v => fmt.hm(v * H), good: v => v >= 7 && v <= 9.5, ok: v => v >= 6.5, target: '7–9 h', better: 1 },
    { key: 'z13', label: 'Time in zones 1–3', f: ds => zoneMin(ds, [1, 2, 3]), fmt: v => `${Math.round(v)} min/wk`, good: v => v >= 150, ok: v => v >= 90, target: '150+ min/wk', better: 1 },
    { key: 'z45', label: 'Time in zones 4–5', f: ds => zoneMin(ds, [4, 5]), fmt: v => `${Math.round(v)} min/wk`, good: v => v >= 30, ok: v => v >= 15, target: '30+ min/wk', better: 1 },
    { key: 'strength', label: 'Strength training', f: strength, fmt: v => `${Math.round(v)} min/wk`, good: v => v >= 90, ok: v => v >= 45, target: '90+ min/wk', better: 1 },
    { key: 'steps', label: 'Daily steps', f: ds => avg(ds, 'steps'), fmt: v => fmt.int(v), good: v => v >= 8000, ok: v => v >= 6000, target: '8,000+', better: 1 },
    { key: 'vo2', label: 'VO2 max (estimate)', f: ds => avg(ds, 'vo2'), fmt: v => v.toFixed(1), good: v => v >= 45, ok: v => v >= 38, target: '45+', better: 1 },
    { key: 'rhr', label: 'Resting heart rate', f: ds => avg(ds, 'rhr'), fmt: v => `${Math.round(v)} bpm`, good: v => v <= 60, ok: v => v <= 70, target: 'Under 60', better: -1 },
  ].map(it => {
    const v = it.f(cur), p = prev.length >= 7 ? it.f(prev) : null;
    const status = v == null ? 'na' : it.good(v) ? 'good' : it.ok(v) ? 'ok' : 'bad';
    const dir = v == null || p == null || Math.abs(v - p) < 1e-9 ? 0 : Math.sign(v - p) * it.better;
    return { ...it, value: v, prev: p, status, dir };
  });
  const scored = items.filter(x => x.status !== 'na');
  const onTrack = scored.filter(x => x.status === 'good').length;
  const pace = items.reduce((a, x) => a + x.dir, 0);
  return { items, onTrack, total: scored.length, pace, days: cur.length, hasPrev: prev.length >= 7 };
}

// Personal baseline from the previous `n` days (not including the day itself).
export function baseline(days, i, key, n = 30) {
  const vals = finite(days.slice(Math.max(0, i - n), i).map(METRICS[key].get));
  if (vals.length < 4) return null;
  return { mean: mean(vals), sd: sd(vals) ?? 0, n: vals.length };
}

// ---------- health monitor ----------
const HM = [
  { key: 'rhr', floor: 3, bad: 'high' },
  { key: 'hrv', floor: 6, bad: 'low' },
  { key: 'resp', floor: 0.6, bad: 'high' },
  { key: 'spo2', floor: 1, bad: 'low' },
  { key: 'skinTemp', floor: 0.4, bad: 'high' },
];
export function healthMonitor(m, i) {
  const d = m.days[i];
  return HM.map(({ key, floor, bad }) => {
    const M = METRICS[key];
    const value = M.get(d);
    const b = baseline(m.days, i, key);
    const half = b ? Math.max(1.5 * b.sd, floor) : null;
    const lo = b ? b.mean - half : null, hi = b ? b.mean + half : null;
    const status = value == null ? 'na' : !b ? 'learning' : value < lo ? 'low' : value > hi ? 'high' : 'ok';
    return { key, label: M.label, fmt: M.fmt, value, b, lo, hi, status, concern: status === bad };
  });
}

export function earlyWarning(hm) {
  const off = hm.filter(h => h.concern);
  if (off.length >= 2) return { tone: 'bad', title: 'Possible illness or heavy stress', text: `${off.map(h => h.label).join(', ')} are outside your normal range together. That pattern often shows up before you feel sick. Prioritise sleep, fluids and an easy day.` };
  if (off.length === 1) return { tone: 'warn', title: `${off[0].label} is outside your range`, text: 'One metric alone is usually noise (alcohol, a late meal, heat). Worth watching if it repeats tomorrow.' };
  if (hm.every(h => h.status === 'learning' || h.status === 'na')) return { tone: 'info', title: 'Learning your baselines', text: 'Ranges appear after 4 scored days. They tighten as more history arrives.' };
  return { tone: 'good', title: 'All systems nominal', text: 'Every health metric is inside your personal range.' };
}

// ---------- strain coach ----------
export function strainTarget(rec) {
  if (rec == null) return { lo: 8, hi: 12, label: 'Awaiting recovery', text: 'No recovery score yet, so aim for moderate effort.' };
  if (rec >= 67) return { lo: 14, hi: 18, label: 'Push', text: 'Your body is primed: a hard session or long day is well supported.' };
  if (rec >= 34) return { lo: 10, hi: 14, label: 'Maintain', text: 'Train, but keep the intensity controlled. Skip the max efforts.' };
  return { lo: 0, hi: 10, label: 'Restore', text: 'Recovery is low: walks, mobility, light technique. Let the body rebuild.' };
}

export function trainingLoad(m, i) {
  const s = k => finite(m.days.slice(Math.max(0, i - k + 1), i + 1).map(d => d.strain));
  const a = s(7), c = s(28);
  if (a.length < 5 || c.length < 10) return { ready: false, need: Math.max(0, 10 - c.length) };
  const acute = mean(a), chronic = mean(c), ratio = acute / chronic;
  const band = ratio < 0.8 ? ['Detraining', 'warn', 'Load is well below your norm. Fine for a deload, but fitness fades if it lasts.']
    : ratio <= 1.3 ? ['Optimal', 'good', 'This week matches what your body is used to. A good zone for steady gains.']
    : ratio <= 1.5 ? ['Overreaching', 'warn', 'You are loading faster than usual. Watch recovery closely.']
    : ['Spike', 'bad', 'A sudden jump in load. Injury and illness risk rise here, so ease off.'];
  return { ready: true, acute, chronic, ratio, label: band[0], tone: band[1], text: band[2], chronicDays: c.length };
}

// ---------- sleep planner ----------
export function sleepPlanner(m, i) {
  const d = m.days[i];
  const recent = m.days.slice(Math.max(0, i - 13), i + 1).map(x => x.sleep).filter(s => s?.scored);
  if (!recent.length) return null;
  const wake = median(recent.map(s => s.wakeMin));
  const base = d.sleep?.parts?.baseline ?? mean(recent.map(s => s.parts?.baseline)) ?? 8 * H;
  // Debt: half of last night's shortfall carries over (that shortfall already includes WHOOP's older debt), capped at 2h.
  const short = d.sleep?.need != null && d.sleep.asleep != null ? Math.max(0, d.sleep.need - d.sleep.asleep) : 0;
  const debt = Math.min(2 * H, 0.5 * short);
  // Strain: how much extra sleep WHOOP has asked for per point of the previous day's strain, applied to today.
  const pairs = m.days.slice(1, i + 1).map((x, k) => [m.days[k].strain, x.sleep?.parts?.strain]).filter(([s, n]) => s > 0 && n != null);
  const perStrain = pairs.length ? pairs.reduce((a, [, n]) => a + n, 0) / pairs.reduce((a, [s]) => a + s, 0) : 6 * MIN;
  const strainNeed = Math.max(0, (d.strain ?? 0) * perStrain);
  const nap = d.naps.reduce((a, n) => a + (n.asleep ?? 0), 0);
  const need = Math.max(base * 0.8, base + debt + strainNeed - nap);
  const eff = (mean(recent.map(s => s.efficiency)) ?? 90) / 100;
  const options = [['Peak', 1], ['Perform', 0.85], ['Get by', 0.7]].map(([name, p]) => {
    const inBed = (need * p) / eff;
    return { name, p, sleep: need * p, inBed, bed: wake - inBed / MIN };
  });
  return { wake, need, parts: { baseline: base, debt, strain: strainNeed, nap: -nap }, eff, options };
}

// ---------- briefing ----------
export function briefing(m, i) {
  const d = m.days[i];
  const name = m.profile.first_name || 'sir';
  const isLatest = i === m.days.length - 1;
  const h = new Date().getHours();
  const greet = h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const lines = [];
  const pctVs = (v, b) => b && v != null ? Math.round(((v - b.mean) / b.mean) * 100) : null;

  if (d.recovery == null) {
    lines.push(d.live ? 'Recovery has not been scored yet. It lands after WHOOP processes your sleep.' : 'No recovery was scored for this day.');
  } else {
    const hrvB = baseline(m.days, i, 'hrv'), rhrB = baseline(m.days, i, 'rhr');
    const hv = pctVs(d.hrv, hrvB);
    let s = `Recovery is ${d.recovery}%, ${zoneWord(d.recovery)}.`;
    if (hv != null) s += ` HRV is ${Math.round(d.hrv)} milliseconds, ${Math.abs(hv)}% ${hv >= 0 ? 'above' : 'below'} your baseline`;
    if (rhrB && d.rhr != null) { const dr = Math.round(d.rhr - rhrB.mean); s += `, and resting heart rate is ${d.rhr}, ${dr === 0 ? 'right on' : `${Math.abs(dr)} beat${Math.abs(dr) === 1 ? '' : 's'} ${dr > 0 ? 'above' : 'below'}`} normal`; }
    lines.push(hv != null ? `${s}.` : s);
    if (d.calibrating) lines.push('WHOOP is still calibrating to you, so treat today’s numbers as provisional.');
  }

  if (d.sleep?.scored) {
    const s = d.sleep;
    let t = `You slept ${spoken(s.asleep)} of the ${spoken(s.need)} you needed, ${s.perf}% sleep performance.`;
    if (s.restorative != null) t += ` ${spoken(s.restorative)} of that was restorative deep and REM sleep.`;
    lines.push(t);
  }

  const tgt = strainTarget(d.recovery);
  if (d.strain != null) {
    lines.push(d.live
      ? `Strain so far is ${d.strain.toFixed(1)}. Today’s target is ${tgt.lo} to ${tgt.hi}: ${tgt.label.toLowerCase()} mode.`
      : `Day strain finished at ${d.strain.toFixed(1)} against a target of ${tgt.lo} to ${tgt.hi}.`);
  }

  const hm = healthMonitor(m, i);
  const concerns = hm.filter(x => x.concern);
  const upside = hm.filter(x => (x.status === 'low' || x.status === 'high') && !x.concern);
  if (hm.some(x => x.b)) {
    lines.push(concerns.length
      ? `Watch ${concerns.map(x => `${x.label.toLowerCase()}, which is ${x.status === 'high' ? 'above' : 'below'} your normal range`).join(', and ')}.`
      : 'All health monitor metrics are within or better than your normal range.');
    if (upside.length) lines.push(`${upside.map(x => x.label).join(' and ')} ${upside.length === 1 ? 'is' : 'are'} ${upside[0].status === 'high' ? 'above' : 'below'} your usual range, in the good direction.`);
  }

  if (isLatest) {
    const plan = sleepPlanner(m, i);
    if (plan) lines.push(`For peak sleep tonight, be in bed by ${fmt.clock(plan.options[0].bed)} to wake at ${fmt.clock(plan.wake)}.`);
  }

  return { greeting: `${greet}, ${name}.`, lines, speech: [`${greet}, ${name}.`, ...lines].join(' ') };
}
const spoken = ms => { if (ms == null) return 'unknown'; const m = Math.round(ms / MIN); const hh = Math.floor(m / 60), mm = m % 60; return `${hh} hour${hh === 1 ? '' : 's'}${mm ? ` ${mm} minutes` : ''}`; };

// ---------- correlations: what drives your recovery ----------
const DRIVERS = [
  { key: 'sleepHours', label: 'Hours of sleep', x: d => METRICS.sleepHours.get(d), scale: 1, per: 'per extra hour of sleep' },
  { key: 'sleepPerf', label: 'Sleep performance', x: d => d.sleep?.perf ?? null, scale: 10, per: 'per +10 points of sleep performance' },
  { key: 'restorative', label: 'Restorative sleep', x: d => METRICS.restorative.get(d), scale: 1, per: 'per extra hour of deep + REM' },
  { key: 'rem', label: 'REM sleep', x: d => METRICS.rem.get(d), scale: 0.5, per: 'per extra 30 min of REM' },
  { key: 'sws', label: 'Deep sleep', x: d => METRICS.sws.get(d), scale: 0.5, per: 'per extra 30 min of deep sleep' },
  { key: 'bedtime', label: 'Bedtime', x: d => d.sleep ? bedAxis(d.sleep.bedMin) / 60 : null, scale: 1, per: 'per hour later to bed' },
  { key: 'sleepCons', label: 'Sleep consistency', x: d => d.sleep?.consistency ?? null, scale: 10, per: 'per +10 points of consistency' },
  { key: 'prevStrain', label: "Yesterday's strain", x: (d, p) => p?.strain ?? null, scale: 1, per: 'per +1 strain the day before' },
  { key: 'prevWorkouts', label: "Yesterday's workout time", x: (d, p) => p ? p.workouts.reduce((a, w) => a + w.duration, 0) / H : null, scale: 1, per: 'per extra hour of training the day before' },
];
export const MIN_PAIRS = 7;
export function correlations(m) {
  return DRIVERS.map(def => {
    const xs = [], ys = [];
    m.days.forEach((d, i) => {
      const x = def.x(d, i ? m.days[i - 1] : null);
      if (d.recovery != null && x != null && Number.isFinite(x)) { xs.push(x); ys.push(d.recovery); }
    });
    const fit = xs.length >= MIN_PAIRS ? linreg(xs, ys) : null;
    const r = fit?.r ?? null;
    const strength = r == null ? null : Math.abs(r) < 0.2 ? 'none' : Math.abs(r) < 0.4 ? 'weak' : Math.abs(r) < 0.6 ? 'moderate' : 'strong';
    return { ...def, n: xs.length, r, effect: fit ? fit.slope * def.scale : null, strength };
  }).sort((a, b) => Math.abs(b.r ?? 0) - Math.abs(a.r ?? 0));
}

export function buckets(m, kind) {
  const defs = {
    sleep: { x: d => METRICS.sleepHours.get(d), cuts: [[-Infinity, 6, '< 6h'], [6, 7, '6–7h'], [7, 8, '7–8h'], [8, Infinity, '8h +']] },
    bedtime: { x: d => d.sleep ? bedAxis(d.sleep.bedMin) : null, cuts: [[-Infinity, 1380, 'Before 23:00'], [1380, 1440, '23:00–00:00'], [1440, 1500, '00:00–01:00'], [1500, Infinity, 'After 01:00']] },
    strain: { x: (d, p) => p?.strain ?? null, cuts: [[-Infinity, 8, 'Strain < 8'], [8, 12, '8–12'], [12, 16, '12–16'], [16, Infinity, '16 +']] },
  }[kind];
  return defs.cuts.map(([lo, hi, label]) => {
    const r = m.days.filter((d, i) => { const x = defs.x(d, m.days[i - 1]); return d.recovery != null && x != null && x >= lo && x < hi; }).map(d => d.recovery);
    return { label, avg: mean(r), n: r.length };
  });
}

export function weekdayStats(m) {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return names.map((name, k) => {
    const ds = m.days.filter(d => (new Date(`${d.date}T12:00:00Z`).getUTCDay() + 6) % 7 === k);
    return { name, n: ds.length, recovery: mean(ds.map(d => d.recovery)), strain: mean(ds.map(d => d.strain)), sleep: mean(ds.map(METRICS.sleepHours.get)) };
  });
}

// ---------- records & streaks ----------
export function records(m) {
  const pick = (key, dir) => {
    const ds = m.days.filter(d => METRICS[key].get(d) != null);
    if (!ds.length) return null;
    const d = ds.reduce((a, b) => (dir * (METRICS[key].get(b) - METRICS[key].get(a)) > 0 ? b : a));
    return { value: METRICS[key].fmt(METRICS[key].get(d)), date: d.date, i: d.i };
  };
  const topWorkout = m.workouts.filter(w => w.strain != null).sort((a, b) => b.strain - a.strain)[0];
  return [
    ['Best recovery', pick('recovery', 1)], ['Highest HRV', pick('hrv', 1)], ['Lowest resting HR', pick('rhr', -1)],
    ['Longest sleep', pick('sleepHours', 1)], ['Best sleep performance', pick('sleepPerf', 1)], ['Highest day strain', pick('strain', 1)],
    ['Most steps', pick('steps', 1)], ['Most calories', pick('kcal', 1)],
    ['Hardest workout', topWorkout ? { value: `${topWorkout.strain.toFixed(1)} · ${fmt.sport(topWorkout.sport)}`, date: topWorkout.date, i: topWorkout.dayIdx } : null],
  ].filter(([, v]) => v);
}

export function streaks(m) {
  const run = test => {
    let cur = 0, best = 0;
    for (const d of m.days) { const t = test(d); if (t == null) continue; cur = t ? cur + 1 : 0; best = Math.max(best, cur); }
    return { cur, best };
  };
  return [
    { label: 'Green recovery days', ...run(d => d.recovery == null ? null : d.recovery >= 67) },
    { label: 'Not in the red', ...run(d => d.recovery == null ? null : d.recovery >= 34) },
    { label: 'Nights with 7h+ sleep', ...run(d => d.sleep?.asleep == null ? null : d.sleep.asleep >= 7 * H) },
    { label: 'Nights at 85%+ performance', ...run(d => d.sleep?.perf == null ? null : d.sleep.perf >= 85) },
    { label: 'Days with 8,000+ steps', ...run(d => d.steps == null ? null : d.steps >= 8000) },
  ];
}

export function distribution(days) {
  const r = days.map(d => d.recovery).filter(v => v != null);
  return { green: r.filter(v => v >= 67).length, yellow: r.filter(v => v >= 34 && v < 67).length, red: r.filter(v => v < 34).length, n: r.length };
}

// Period averages: last `n` days ending at index i vs the `n` before that.
export const COMPARE_KEYS = ['recovery', 'hrv', 'rhr', 'resp', 'spo2', 'skinTemp', 'strain', 'kcal', 'steps', 'sleepHours', 'sleepNeed', 'sleepPerf', 'sleepEff', 'sleepCons', 'restorative', 'disturbances', 'bedtime'];
export function periodCompare(m, n, i = m.days.length - 1) {
  const cur = m.days.slice(Math.max(0, i - n + 1), i + 1), prev = m.days.slice(Math.max(0, i - 2 * n + 1), Math.max(0, i - n + 1));
  return COMPARE_KEYS.map(key => {
    const M = METRICS[key];
    const a = mean(cur.map(M.get)), b = prev.length ? mean(prev.map(M.get)) : null;
    const delta = a != null && b != null ? a - b : null;
    const good = delta == null || !M.better || Math.abs(delta) < 1e-9 ? null : Math.sign(delta) === M.better;
    return { key, label: M.label, fmt: M.fmt, cur: a, prev: b, delta, good };
  });
}

export function sportStats(workouts) {
  const map = new Map();
  for (const w of workouts) {
    const s = map.get(w.sport) ?? { sport: w.sport, n: 0, time: 0, kcal: 0, strains: [], best: 0 };
    s.n++; s.time += w.duration; s.kcal += w.kcal ?? 0;
    if (w.strain != null) { s.strains.push(w.strain); s.best = Math.max(s.best, w.strain); }
    map.set(w.sport, s);
  }
  return [...map.values()].map(s => ({ ...s, avgStrain: mean(s.strains) })).sort((a, b) => b.time - a.time);
}

export function zoneTotals(workouts) {
  const t = [0, 0, 0, 0, 0, 0];
  for (const w of workouts) w.zones?.forEach((v, k) => { t[k] += v; });
  return t;
}

// ---------- insight cards ----------
export function insightCards(m) {
  const cards = [];
  const days = m.days, last = days.length - 1;
  if (last < 0) return cards;
  const lastN = (n, key) => days.slice(Math.max(0, last - n + 1)).map(METRICS[key].get);

  const ew = earlyWarning(healthMonitor(m, last));
  if (ew.tone !== 'info') cards.push({ ...ew, tag: 'Health monitor' });

  for (const [key, unit, goodDir] of [['hrv', 'ms', 1], ['rhr', 'bpm', -1]]) {
    const pts = days.slice(Math.max(0, last - 20)).map((d, k) => [k, METRICS[key].get(d)]).filter(([, v]) => v != null);
    const fit = pts.length >= 7 ? linreg(pts.map(p => p[0]), pts.map(p => p[1])) : null;
    if (!fit) continue;
    const perWeek = fit.slope * 7;
    const flat = Math.abs(perWeek) < (key === 'hrv' ? 1.5 : 0.5);
    const good = Math.sign(perWeek) === goodDir;
    cards.push({
      tone: flat ? 'info' : good ? 'good' : 'warn', tag: 'Trend',
      title: flat ? `${METRICS[key].label} is holding steady` : `${METRICS[key].label} is trending ${perWeek > 0 ? 'up' : 'down'}`,
      text: flat ? `Little change over the last ${pts.length} days, which is a stable baseline.` : `About ${fmt.signed(perWeek)} ${unit} per week over the last ${pts.length} days. ${good ? 'A sign your fitness and recovery are improving.' : key === 'hrv' ? 'Falling HRV usually tracks accumulated fatigue, poor sleep or stress.' : 'A rising resting HR often means fatigue, heat, alcohol or oncoming illness.'}`,
    });
  }

  const slept = mean(lastN(7, 'sleepHours')), needed = mean(lastN(7, 'sleepNeed'));
  if (slept != null && needed != null) {
    const gap = needed - slept;
    cards.push({
      tone: gap > 1 ? 'bad' : gap > 0.4 ? 'warn' : 'good', tag: 'Sleep',
      title: gap > 0.4 ? `You are ${fmt.hm(gap * H)} short per night` : 'Your sleep is covering your need',
      text: `Last 7 nights: ${fmt.hm(slept * H)} slept on average against ${fmt.hm(needed * H)} needed. ${gap > 0.4 ? 'That debt drags HRV and recovery down. Going to bed earlier is the fastest fix.' : 'Keep this up and your recovery has the best chance to stay high.'}`,
    });
  }

  const beds = finite(days.slice(Math.max(0, last - 13)).map(d => d.sleep && !d.sleep.nap ? bedAxis(d.sleep.bedMin) : null));
  if (beds.length >= 5) {
    const spread = sd(beds);
    cards.push({
      tone: spread > 60 ? 'warn' : 'good', tag: 'Sleep',
      title: spread > 60 ? 'Your bedtime moves around a lot' : 'Your bedtime is consistent',
      text: `Bedtime averages ${fmt.clock(mean(beds))}, varying by ±${Math.round(spread)} min. ${spread > 60 ? 'An irregular schedule confuses your body clock and lowers sleep quality even when hours look fine.' : 'A steady clock is one of the strongest levers for sleep quality.'}`,
    });
  }

  const restShare = mean(days.slice(Math.max(0, last - 6)).map(d => d.sleep?.asleep ? d.sleep.restorative / d.sleep.asleep : null));
  if (restShare != null) cards.push({
    tone: restShare >= 0.4 ? 'good' : 'warn', tag: 'Sleep',
    title: `${Math.round(restShare * 100)}% of your sleep is restorative`,
    text: `Deep plus REM sleep, last 7 nights. ${restShare >= 0.4 ? 'That is a healthy share. This is where muscle repair and memory consolidation happen.' : 'Below the ~40% that tends to feel refreshing. Alcohol, late meals and late screens all cut into it.'}`,
  });

  const tl = trainingLoad(m, last);
  if (tl.ready) cards.push({ tone: tl.tone, tag: 'Training load', title: `Training load: ${tl.label}`, text: `7-day average strain ${tl.acute.toFixed(1)} vs ${tl.chronicDays}-day average ${tl.chronic.toFixed(1)} (ratio ${tl.ratio.toFixed(2)}). ${tl.text}` });

  const top = correlations(m).find(c => c.r != null && Math.abs(c.r) >= 0.3);
  if (top) cards.push({
    tone: 'info', tag: 'Your recovery driver',
    title: `${top.label} moves your recovery most`,
    text: `Across ${top.n} days: ${fmt.signed(top.effect, v => v.toFixed(1))}% recovery ${top.per} (r = ${top.r.toFixed(2)}). Correlation, not proof, but it is your strongest lever so far.`,
  });

  const dist = distribution(days.slice(Math.max(0, last - 29)));
  if (dist.n >= 5) cards.push({
    tone: dist.green / dist.n >= 0.5 ? 'good' : dist.red / dist.n >= 0.3 ? 'bad' : 'info', tag: 'Recovery',
    title: `${Math.round((dist.green / dist.n) * 100)}% green days`,
    text: `Of your last ${dist.n} scored days: ${dist.green} green, ${dist.yellow} yellow, ${dist.red} red.`,
  });

  const steps = mean(lastN(7, 'steps'));
  if (steps != null) cards.push({
    tone: steps >= 8000 ? 'good' : 'warn', tag: 'Activity',
    title: `${fmt.int(steps)} steps a day`,
    text: `Your 7-day average. ${steps >= 8000 ? 'Above the ~8,000/day level linked to lower all-cause mortality.' : 'Below ~8,000/day. Short walks after meals are the easiest way to add more.'}`,
  });

  const dist7 = mean(lastN(7, 'disturbances'));
  if (dist7 != null && dist7 > 12) cards.push({ tone: 'warn', tag: 'Sleep', title: `${Math.round(dist7)} disturbances a night`, text: 'Frequent wake-ups fragment sleep cycles. Check room temperature, light, noise and late caffeine.' });

  return cards;
}
