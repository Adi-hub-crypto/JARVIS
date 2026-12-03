import * as I from './insights.js';
import * as L from './life.js';
import * as Plan from './planner.js';
import { parseIntent, matchItem } from './intents.js';
import * as Voice from './voice.js';
import { ring, lineChart, barChart, stackBar, spark, esc } from './charts.js';
import { setupView, modelPanel } from './setup.js';

if (Voice.KEYS !== '⌘') {
  document.querySelector('#railMic kbd').textContent = `${Voice.KEYS}J`;
  document.querySelector('#railMic').title = `Hold to talk (or hold ${Voice.KEYS}J)`;
  document.querySelector('#assistFab').title = `Ask JARVIS (${Voice.KEYS}K or /)`;
}

const { fmt, METRICS, zoneColor } = I;
const H = 3.6e6;
const $ = s => document.querySelector(s);
const TABS = ['command', 'today', 'coach', 'school', 'goals', 'projects', 'inbox', 'files', 'body', 'settings'];
// Sidebar / tab bar: one icon per page, grouped so it reads at a glance.
const NAV_ICON = {
  command: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/></svg>',
  today: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13.5v3l2 1.2"/></svg>',
  coach: '<svg viewBox="0 0 24 24"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg>',
  school: '<svg viewBox="0 0 24 24"><path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5M22 9v6"/></svg>',
  goals: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  projects: '<svg viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5"/></svg>',
  body: '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-5 4 10 2.5-5H21"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  files: '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4.5 4.5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1z"/><path d="M14 3.5V8h4.5M8.5 13h7M8.5 16.5h5"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
};
// Five pages you use every day; the rest sit under More. (Coach and Projects still work as links.)
const NAV = [
  ['', [['command', 'Home'], ['today', 'Today'], ['goals', 'Goals'], ['inbox', 'Inbox'], ['body', 'Health']]],
  ['More', [['school', 'Dates'], ['files', 'Files'], ['settings', 'Settings']]],
];
const TITLES = { ...Object.fromEntries(NAV.flatMap(([, g]) => g)), projects: 'Projects', coach: 'JARVIS' };
// Students see School; everyone else sees Dates. Same page.
function nameSchoolPage() { const l = S.life.person.kind === 'student' ? 'School' : 'Dates'; NAV[1][1][0][1] = l; TITLES.school = l; }
const navOn = k => S.tab === k || (k === 'goals' && S.tab === 'projects') || (k === 'body' && S.tab === 'coach');

// ---------- preferences (per browser) ----------
const DEFAULT_TILES = ['hrv', 'rhr', 'vo2', 'sleepHours', 'steps', 'kcal'];
const TILE_CHOICES = ['hrv', 'rhr', 'resp', 'spo2', 'skinTemp', 'vo2', 'sleepHours', 'sleepPerf', 'sleepCons', 'restorative', 'strain', 'kcal', 'steps', 'avgHr'];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const P = { tiles: DEFAULT_TILES, plan: { sleepH: 7.5, steps: 8000, workouts: 4 }, ...store.get('jarvis-prefs', {}) };
const savePrefs = () => store.set('jarvis-prefs', P);

const S = { data: null, m: null, i: null, tab: 'command', sheet: null, trendN: 30, bodyTab: 'overview', trendKey: 'hrv', chat: store.get('jarvis-chat', []), busy: false, goals: '', life: null, log: {}, brief: null, memory: [], mail: { configured: false, accounts: [], messages: [] }, mailFilter: 'attention', mailAcct: '', mac: { status: {}, calendar: [], notes: [], chats: [], important: [] }, canvas: { configured: false, tasks: [] }, inboxTab: 'chats',
  tasks: [], overrides: {}, planDate: null, seen: new Set(), openChats: new Set(), speakNext: false, actWeek: 0 };

const EXPLAIN = {
  recovery: 'How ready your body is to take on strain today',
  hrv: 'Variation between heartbeats. Higher usually means better recovered',
  rhr: 'Heart rate at rest during sleep. Lower is usually better',
  resp: 'Breaths per minute while asleep. A jump can mean illness',
  spo2: 'Oxygen saturation in your blood overnight',
  skinTemp: 'Skin temperature overnight. Rises with illness or heat',
  strain: 'Cardiovascular load today, on a 0–21 scale',
  kcal: 'Energy burned today, including at rest',
  steps: 'Steps counted today',
  avgHr: 'Average heart rate across the day',
  sleepHours: 'Time actually asleep',
  sleepNeed: 'Sleep your body asked for after strain, debt and naps',
  sleepPerf: 'Hours slept as a share of the sleep you needed',
  sleepEff: 'Share of time in bed spent asleep',
  sleepCons: 'How regular your sleep and wake times are',
  restorative: 'Deep + REM sleep, where repair happens',
  disturbances: 'Times you woke or stirred',
  vo2: 'Estimated from your max and resting heart rate. Higher means fitter',
};

// ---------- small helpers ----------
const day = (i = S.i) => S.m.days[i];
const last = () => S.m.days.length - 1;
const win = (n, i = S.i) => S.m.days.slice(Math.max(0, i - n + 1), i + 1);
const short = d => `${d.date.slice(8)}/${d.date.slice(5, 7)}`;
const HOURS = new Set(['sleepHours', 'sleepNeed', 'restorative', 'sws', 'rem', 'shortfall']);
const PCT = new Set(['recovery', 'sleepPerf', 'sleepEff', 'sleepCons']);
const HM_KEYS = new Set(['rhr', 'hrv', 'resp', 'spo2', 'skinTemp']);
const CUMULATIVE = new Set(['steps', 'kcal', 'strain', 'avgHr']);
const ZONE_COLORS = ['#3a4047', '#7ba1bb', '#16ec06', '#ffde00', '#ff8a00', '#ff0026'];
const ICON = {
  moon: '<svg viewBox="0 0 24 24"><path d="M19 14.5A8 8 0 0 1 9.5 5a8 8 0 1 0 9.5 9.5z"/></svg>',
  pencil: '<svg viewBox="0 0 20 20"><path d="M13.5 3.5l3 3L7 16H4v-3z"/></svg>',
  check: '<svg viewBox="0 0 20 20"><path d="M5 10.5l3.2 3L15 6.5"/></svg>',
  flame: '<svg viewBox="0 0 20 20"><path d="M10 1.5c.6 3-1.8 4.3-1.8 6.7 0 1 .6 1.8 1.4 2.1-.3-1.6.9-2.7 1.9-3.4.2 2 2.5 3 2.5 5.6A4 4 0 0 1 10 16.5a4.5 4.5 0 0 1-4.5-4.6C5.5 7 10 5.5 10 1.5z"/></svg>',
  arrow: '<svg viewBox="0 0 20 20"><path d="M7.5 4.5L13 10l-5.5 5.5"/></svg>',
};

function dfmt(key, x) {
  if (x == null) return '—';
  const s = x > 0 ? '+' : x < 0 ? '−' : '±', a = Math.abs(x);
  if (HOURS.has(key)) return s + fmt.hm(a * H);
  if (key === 'steps' || key === 'kcal') return s + fmt.int(a);
  if (PCT.has(key)) return `${s}${Math.round(a)}`;
  if (['hrv', 'rhr', 'disturbances', 'avgHr'].includes(key)) return s + Math.round(a);
  return s + a.toFixed(1);
}
const goodDir = (key, diff) => { const b = METRICS[key].better; return !b || diff == null || Math.abs(diff) < 1e-9 ? null : Math.sign(diff) === b; };
const rangeAt = (key, k) => { const h = I.healthMonitor(S.m, k).find(x => x.key === key); return h?.lo != null ? { lo: h.lo, hi: h.hi } : null; };
const legend = items => `<div class="legend">${items.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
// Value with its unit split out so the unit can be drawn smaller, WHOOP style.
const split = (key, v) => {
  const s = METRICS[key].fmt(v);
  const m = /^([−\d.,:h ]+?)\s?(ms|bpm|rpm|kcal|%|°C)?$/.exec(s);
  return m && m[2] ? `${m[1]}<small>${m[2]}</small>` : esc(s);
};

// Comparison row: name | value | arrow + 30-day average.
function cmpRow(key, i = S.i, name) {
  const M = METRICS[key], d = day(i), v = M.get(d), b = I.baseline(S.m.days, i, key);
  const diff = v != null && b ? v - b.mean : null;
  const partial = d.live && CUMULATIVE.has(key);
  const g = partial ? null : goodDir(key, diff);
  const arrow = diff == null || partial || Math.abs(diff) < 1e-9 ? '' : `<span class="${g == null ? '' : g ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'}</span> `;
  return `<div class="cmp"><div><div class="t">${esc(name ?? M.label)}</div>${EXPLAIN[key] ? `<div class="s">${EXPLAIN[key]}</div>` : ''}</div>
    <div class="v">${M.fmt(v)}</div><div class="a">${b ? `${arrow}${M.fmt(b.mean)}<br>${partial ? 'full-day avg' : '30-day avg'}` : 'learning'}</div></div>`;
}

const dialBtn = (sheet, value, max, color, display, unit, label) =>
  `<button class="dial" data-sheet="${sheet}">${ring({ value, max, color, display, unit, label, size: 200 })}<span class="dial-l">${label}</span></button>`;

// A folded section: a one-line summary you open when you need it.
const fold = (title, hint, open, body) => `<details class="card fold" ${open ? 'open' : ''}><summary><span>${title}</span><span class="m">${hint}</span></summary><div class="fold-b">${body}</div></details>`;
const card = (title, body, { act = '' } = {}) => `<section class="card"><div class="sec-h"><h3>${title}</h3>${act}</div>${body}</section>`;

// ---------- data ----------
async function load({ background = false } = {}) {
  const r = await fetch('/api/data');
  S.data = await r.json();
  // JARVIS was updated since this page opened: reload to get the new version (once nothing is being edited).
  S.build ??= S.data.build;
  if (S.data.build !== S.build && !S.sheet && !S.busy && !document.activeElement?.closest?.('input, textarea')) { location.reload(); return; }
  const wasLatest = S.m && S.i === last();
  S.m = I.buildModel(S.data.cache);
  Object.assign(S, { life: S.data.life, log: S.data.log ?? {}, brief: S.data.brief, memory: S.data.memory ?? [], mail: S.data.mail ?? S.mail, mac: S.data.mac ?? S.mac, canvas: S.data.canvas ?? S.canvas, strava: S.data.strava ?? { activities: [] }, health: S.data.health ?? {}, phone: S.data.phone ?? {}, tasks: S.data.tasks ?? [], overrides: S.data.overrides ?? {} });
  if (S.i == null || wasLatest || S.i > last()) S.i = last();
  nameSchoolPage();
  // Timers and reminders that JARVIS couldn't show as a desktop notification appear here once.
  for (const n of S.data.notices ?? []) if (!S.seen.has(n.id)) { S.seen.add(n.id); if (S.ready) toast(n.title ? `${n.title}: ${n.text}` : n.text); }
  S.ready = true;
  render({ background });
}

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
const saveLife = () => post('/api/life', S.life);
async function toggleLog(date, key) {
  const on = !S.log[date]?.[key];
  (S.log[date] ??= {})[key] = on;
  if (!on) delete S.log[date][key];
  render();
  S.log = (await post('/api/log', { date, key, value: on })).log ?? S.log;
}
// The date the life views are about: today's calendar date when on the latest day, else the WHOOP day picked.
const lifeDate = () => !S.m.days.length || S.i === last() ? L.localDate() : day().date;

async function doSync(full = false) {
  $('#syncBtn').classList.add('busy');
  $('#syncState').textContent = 'Syncing';
  try { await fetch(`/api/sync${full ? '?full' : ''}`, { method: 'POST' }); } finally { $('#syncBtn').classList.remove('busy'); }
  await load();
}

// ---------- routing: #tab or #tab/sheet ----------
function parseHash() {
  const [tab, sheet] = location.hash.slice(1).split('/');
  S.tab = TABS.includes(tab) ? tab : 'command';
  // #settings/model opens Settings at the AI model section.
  S.openModel = S.tab === 'settings' && sheet === 'model';
  S.sheet = sheet && !S.openModel ? decodeURIComponent(sheet) : null;
}
const openSheet = name => { location.hash = `${S.tab}/${encodeURIComponent(name)}`; };
const closeSheet = () => { if (S.sheet === 'routine') S.rEdit = null; stopBreath(); if (S.sheet) history.length > 1 && location.hash.includes('/') ? history.back() : (location.hash = S.tab); };

// ---------- chrome ----------
function streakDays() {
  const ds = S.m.days; let n = 0;
  for (let k = ds.length - 1; k >= 0; k--) {
    if (k < ds.length - 1 && (Date.parse(ds[k + 1].date) - Date.parse(ds[k].date)) / 86400000 > 1) break;
    n++;
  }
  return n;
}

function renderNav() {
  const badge = k => {
    if (k === 'goals') { const n = (S.data.suggestions ?? []).filter(x => x.status === 'pending').length; return n ? `<em>${n}</em>` : ''; }
    if (k === 'inbox') { const n = S.mail.messages.filter(m => m.attention).length; return n ? `<em>${n}</em>` : ''; }
    if (k === 'school') { const n = (S.canvas.tasks ?? []).filter(x => !x.done && x.due && Date.parse(x.due) < Date.now()).length; return n ? `<em class="rd">${n}</em>` : ''; }
    return '';
  };
  $('#tabs').innerHTML = NAV.map(([g, items]) => `<div class="nav-g">${g ? `<small>${g}</small>` : ''}${items.map(([k, l]) => `<a href="#${k}" class="${navOn(k) ? 'on' : ''}">${NAV_ICON[k]}<span>${l}</span>${badge(k)}</a>`).join('')}</div>`).join('');
  const main = [['command', 'Home'], ['today', 'Today'], ['mic', ''], ['goals', 'Goals'], ['more', 'More']];
  const inMore = !['command', 'today', 'goals', 'projects'].includes(S.tab);
  $('#tabbar').innerHTML = main.map(([k, l]) => k === 'mic' ? '<button class="tb-mic" id="tbMic" aria-label="Hold to talk"><span class="orb"></span></button>'
    : k === 'more' ? `<button class="${inMore ? 'on' : ''}" data-sheet="more">${NAV_ICON.more}<span>${inMore ? TITLES[S.tab] : 'More'}</span></button>`
    : `<a href="#${k}" class="${navOn(k) ? 'on' : ''}">${NAV_ICON[k]}<span>${l}</span></a>`).join('');
  Voice.bindMic($('#tbMic'));
}

function renderChrome() {
  const { m, data } = S;
  renderNav();
  $('#pageTitle').textContent = TITLES[S.tab] ?? 'JARVIS';
  const today = L.localDate();
  const sub = { command: '', today: '', coach: '', school: [S.life.person.place, S.life.person.stage].filter(Boolean).join(' · '), goals: '', projects: '', inbox: 'Email and chats, summarised', files: 'Everything you’ve added', body: m.days.length ? 'From your WHOOP' : '', settings: '' }[S.tab] ?? '';
  $('#pageSub').textContent = sub;
  // For page-specific styling only. Not data-tab: that attribute means "go to this page" when clicked.
  document.body.dataset.page = S.tab;
  // Day arrows only matter for WHOOP days.
  $('#daynav').hidden = S.tab !== 'body' || !m.days.length;
  const d = m.days.length ? day() : null;
  $('#dayMain').textContent = !d ? '—' : S.i === last() && d.live ? 'TODAY' : fmt.date(d.date, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
  $('#prevDay').disabled = !d || S.i === 0;
  $('#nextDay').disabled = !d || S.i === last();
  const w = data.weather;
  $('#wx').innerHTML = w ? `<b>${Math.round(w.now.temp)}°</b> ${esc(w.now.text)}${w.today.rain >= 50 ? ` · <span class="c">${w.today.rain}% rain</span>` : ''}` : '';
  const t = m.syncedAt ? new Date(m.syncedAt) : null;
  $('#syncState').textContent = data.syncing ? 'Syncing' : !data.connected ? 'WHOOP not connected' : t ? `Synced ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Sync';
  $('#syncBtn').querySelector('.dot').style.background = data.connected ? '' : 'var(--yellow)';
  // No WHOOP, no nagging.
  $('#syncBtn').hidden = !data.connected && !m.days.length;
  let banner = '';
  if (!data.connected && m.days.length && S.tab === 'body') banner = `<span>Showing your last WHOOP sync. Reconnect to keep it live.</span><a class="btn primary" href="/login">Connect WHOOP</a>`;
  else if (data.lastError && data.lastError !== 'not-connected') banner = `<span>Last WHOOP sync failed: ${esc(data.lastError)}</span><button class="btn" data-act="sync">Retry</button>`;
  else if (S.notice) banner = `<span>${esc(S.notice)}</span>`;
  else if (!data.ai?.ready && S.tab === 'command') banner = `<span>JARVIS has no AI model yet. The planner works without one; chat and summaries need it.</span><a class="btn primary" href="#settings/model">Pick a model</a>`;
  else if (data.ai?.problem && S.tab !== 'settings') banner = `<span>${esc(data.ai.problem)}</span><a class="btn" href="#settings/model">AI model</a>`;
  $('#banner').innerHTML = banner;
  $('#foot').textContent = S.tab === 'body' && m.days.length ? 'Scores come straight from WHOOP. Ranges, targets and estimates are calculated from your own history and are not medical advice. Not affiliated with WHOOP.' : '';
}

function render({ background = false } = {}) {
  // First run: the setup screen takes the whole window until it's finished.
  document.body.classList.toggle('setting-up', !!S.data.setup);
  if (S.data.setup) {
    if (background && $('.su')) return;
    $('#view').innerHTML = S.phone.local ? setupView(S.data.setup) : '<div class="connect"><span class="orb big"></span><h2>Almost there</h2><p>Finish setting JARVIS up on the computer it runs on, then open it here.</p></div>';
    return;
  }
  renderChrome();
  renderSheet(false);
  renderAssist();
  // A background refresh never redraws the page while you're typing in it.
  if (background && document.activeElement?.closest?.('#view input, #view textarea, #view select')) return;
  const openFolds = new Set([...document.querySelectorAll('#view details[open] > summary')].map(x => x.textContent));
  if (S.tab === 'coach' && $('#chatLog')) { const side = $('#coachSide'); if (side) side.innerHTML = coachSide(); return; }   // keep the live chat as it is
  if (!S.m.days.length && S.tab === 'body') { $('#view').innerHTML = `<div class="view-in">${connectView()}</div>`; return; }
  $('#view').innerHTML = `<div class="view-in ${background ? 'still' : ''}">${VIEWS[S.tab]()}</div>`;
  for (const sm of document.querySelectorAll('#view details > summary')) if (openFolds.has(sm.textContent)) sm.parentElement.open = true;
  if (S.tab === 'command') startHud();
}
// A toast with an Undo button for changes JARVIS just made.
function toastUndo(msg, undo) {
  toast(msg);
  if (!undo) return;
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span> <button class="link" data-undo="${undo}">Undo</button>`;
  el.style.pointerEvents = 'auto';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; el.style.pointerEvents = ''; }, 8000);
}
let toastTimer = null;
function toast(msg, tone = '') {
  const el = $('#toast');
  el.textContent = msg; el.className = `on ${tone}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 3800);
}

// Health without a WHOOP: today's training pick, and how to connect one.
const whoopSteps = () => `<ol class="steps"><li>Sign in at <a class="act-link" href="https://developer-dashboard.whoop.com" target="_blank" rel="noopener">developer-dashboard.whoop.com</a> with your WHOOP account and create an app called <b>JARVIS</b>.</li>
    <li>Set its redirect URL to <code>${esc(S.data.whoop?.redirect ?? '')}</code> and tick every <b>read</b> scope and <b>offline</b>.</li><li>Copy its Client ID and Client Secret here.</li></ol>
  <div class="addrow" style="grid-template-columns:1fr 1fr auto;margin-top:12px"><input id="whId" placeholder="Client ID" autocomplete="off"><input id="whSecret" type="password" placeholder="Client secret" autocomplete="off"><button class="btn primary" data-act="saveWhoop">Save</button></div><p class="note" id="whState"></p>`;
const whoopConnect = () => (!S.phone.local ? '<p class="note" style="margin:0">Connect WHOOP on the computer JARVIS runs on.</p>' : S.data.whoop?.app ? '<p style="margin:0 0 12px;color:var(--text2)">App saved. Approve access and JARVIS pulls your history.</p><a class="btn primary" href="/login">Connect WHOOP</a>' : whoopSteps());
const connectView = () => `<div class="cols" style="margin-top:12px"><div class="stack">${trainingCard()}</div>
  ${card('Connect a WHOOP', `<p style="margin:0 0 12px;color:var(--text2)">Got a WHOOP strap? JARVIS can show your sleep, recovery and strain here and plan training around them. No strap? Skip this. Nothing else depends on it.</p>${whoopConnect()}`)}</div>
  <div style="margin-top:20px">${card('Breathing', '<p style="margin:0 0 12px;color:var(--text2)">Three minutes of slow breathing.</p><button class="btn" data-sheet="breathwork">Start</button>')}</div>`;

// ---------- views ----------
const VIEWS = {
  home() {
    const d = day(), s = d.sleep, tgt = I.strainTarget(d.recovery);
    const plan = S.i === last() ? I.sleepPlanner(S.m, S.i) : null;
    const zoneName = { green: 'You’re recovered', yellow: 'You’re partly recovered', red: 'You need recovery', none: '' }[I.zone(d.recovery)];
    const outlook = d.recovery == null ? 'Your recovery is still being calculated.'
      : `<b>${zoneName}.</b> Aim for strain <b>${tgt.lo}–${tgt.hi}</b> today${plan ? ` and be in bed by <b>${fmt.clock(plan.options[1].bed)}</b>` : ''}.${s?.perf != null && s.perf < 70 ? ' Last night was short on sleep.' : ''}`;

    const dayRows = [];
    if (s) dayRows.push(`<div class="drow" data-sheet="sleep"><div class="ic">${ICON.moon}</div><div><div class="t">Sleep</div><div class="s">${fmt.clock(s.bedMin)} – ${fmt.clock(s.wakeMin)}</div></div><div class="v">${fmt.hm(s.asleep ?? s.inBed)}<small>${s.perf != null ? `${s.perf}% PERF` : ''}</small></div></div>`);
    for (const n of d.naps) dayRows.push(`<div class="drow" data-sheet="sleep"><div class="ic">${ICON.moon}</div><div><div class="t">Nap</div><div class="s">${fmt.clock(n.bedMin)} – ${fmt.clock(n.wakeMin)}</div></div><div class="v">${fmt.hm(n.asleep ?? n.inBed)}</div></div>`);
    for (const w of d.workouts) dayRows.push(activityRow(w));
    const shown = dayRows.slice(0, 6);

    return `
      <section class="dials">
        ${dialBtn('sleep', s?.perf, 100, 'var(--sleep)', s?.perf ?? '—', s?.perf != null ? '%' : '', 'SLEEP')}
        ${dialBtn('recovery', d.recovery, 100, zoneColor(d.recovery), d.recovery ?? '—', d.recovery != null ? '%' : '', 'RECOVERY')}
        ${dialBtn('strain', d.strain, 21, 'var(--strain)', d.strain != null ? d.strain.toFixed(1) : '—', '', 'STRAIN')}
      </section>
      <button class="outlook" data-tab="coach"><span class="orb sm"></span><p>${outlook}</p><span class="go">ASK JARVIS ›</span></button>
      <div class="cols">
        <div class="stack">
          ${card('My Day', shown.length ? `<div class="rows">${shown.join('')}</div>${dayRows.length > shown.length ? `<p class="note">+${dayRows.length - shown.length} more in More › Activities</p>` : ''}` : '<p class="note">Nothing logged yet today.</p>')}
          ${card('My Plan', planBlock(), { act: `<button class="act" data-tab="settings">${ICON.pencil}Edit</button>` })}
        </div>
        <div class="stack">
          ${card('My Dashboard', tilesBlock(), { act: `<button class="act" data-sheet="customize">${ICON.pencil}Customise</button>` })}
          ${healthSnapshot()}
        </div>
      </div>`;
  },

  health() {
    const hm = I.healthMonitor(S.m, S.i), ew = I.earlyWarning(hm);
    const known = hm.filter(h => h.b && h.value != null), ok = known.filter(h => h.status === 'ok' || (h.status !== 'na' && !h.concern)).length;
    const hs = I.healthspan(S.m, S.i);
    const paceTxt = !hs.hasPrev ? 'Pace appears after 5 weeks of data' : hs.pace > 0 ? 'Habits improving vs the 4 weeks before' : hs.pace < 0 ? 'Habits slipping vs the 4 weeks before' : 'Habits steady vs the 4 weeks before';
    const stCls = { good: 'ok', ok: 'na', bad: 'bad', na: 'na' };
    const hsRows = hs.items.map(x => `<div class="vrow" data-sheet="${METRICS[x.key] ? `trend:${x.key}` : ''}"><div><div class="t">${x.label}</div><div class="s">Target ${x.target}${x.dir ? ` · ${x.dir > 0 ? 'improving' : 'slipping'}` : ''}</div></div>
      <div class="v ${x.status === 'good' ? 'g' : x.status === 'bad' ? 'rd' : x.status === 'ok' ? 'y' : 'm'}">${x.value == null ? '—' : x.fmt(x.value)}</div><span class="st ${stCls[x.status]}">${x.status === 'good' ? ICON.check : ''}</span></div>`).join('');

    return `
      ${ew.tone === 'bad' || ew.tone === 'warn' ? `<div class="alert ${ew.tone === 'warn' ? 'warn' : ''}"><div><b>${esc(ew.title)}</b><p>${esc(ew.text)}</p></div></div>` : ''}
      <div class="cols" style="margin-top:12px">
        <section class="card"><div class="sec-h"><h3>Healthspan</h3><span class="kicker">Last 4 weeks</span></div>
          <div class="hs-grid"><div style="display:grid;justify-items:center;gap:8px">
            ${ring({ value: hs.onTrack, max: hs.total || 1, color: 'var(--green)', display: `${hs.onTrack}/${hs.total}`, sub: 'ON TRACK', size: 170, label: 'Healthspan habits on track' })}
            <span class="pill ${hs.pace > 0 ? 'g' : hs.pace < 0 ? 'rd' : 'm'}">${hs.pace > 0 ? 'Improving' : hs.pace < 0 ? 'Slipping' : 'Steady'}</span></div>
            <div><p style="margin:0 0 6px;color:var(--text2)">The habits behind WHOOP Age, scored against healthy targets.</p><p class="note" style="margin:0">${paceTxt}. WHOOP Age itself isn’t available through WHOOP’s API.</p></div></div>
          <div class="rows" style="margin-top:10px">${hsRows}</div></section>
        <div class="stack">
          <section class="card"><div class="sec-h"><h3>Health Monitor</h3><span class="kicker">${known.length ? `${ok}/${known.length} in range` : 'Learning'}</span></div>
            <div class="rows">${hm.map(h => `<div class="vrow" data-sheet="trend:${h.key}"><div><div class="t">${esc(h.label)}</div><div class="s">${h.lo != null ? `Range ${h.fmt(h.lo)} – ${h.fmt(h.hi)}` : 'Learning your range'}</div></div>
              <div class="v ${h.concern ? 'rd' : ''}">${h.fmt(h.value)}</div><span class="st ${h.status === 'ok' ? 'ok' : h.concern ? 'bad' : h.status === 'high' || h.status === 'low' ? 'good' : 'na'}">${h.status === 'ok' ? ICON.check : ''}</span></div>`).join('')}</div></section>
          <section class="card locked-card"><span class="lock">NOT IN API</span><div class="sec-h"><h3>Stress Monitor</h3></div>
            <p style="margin:0;color:var(--text2)">Stress Monitor needs minute-by-minute heart rate, which WHOOP doesn’t share with outside apps.</p>
            <p style="margin:14px 0 0"><button class="btn primary" data-sheet="breathwork">Start breathwork</button></p></section>
          <section class="card"><div class="sec-h"><h3>Health Report</h3></div>
            <p style="margin:0;color:var(--text2)">A clean PDF of your last 30 days of vitals, sleep and training to share with a doctor or coach.</p>
            <p style="margin:14px 0 0"><button class="btn" data-act="report">Download PDF</button></p></section>
        </div>
      </div>`;
  },

  coach() {
    return `<div class="coach">
      <section class="chat card"><div class="chat-log" id="chatLog">${chatLogHtml()}</div>
        <div class="att-row"></div>
        <div class="composer" id="composer"><button class="att-btn" data-attach title="Add a file or photo (or paste / drop one)" aria-label="Add a file"><svg viewBox="0 0 20 20"><path d="M15.5 9.5l-5.8 5.8a3.6 3.6 0 0 1-5.1-5.1l6.2-6.2a2.4 2.4 0 0 1 3.4 3.4l-6.1 6.1a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6"/></svg></button><button class="mic-in" id="chatMic" title="Hold to talk" aria-label="Hold to talk"><svg viewBox="0 0 20 20"><rect x="7" y="2.5" width="6" height="10" rx="3"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"/></svg></button>
          <textarea id="chatIn" rows="1" placeholder="Ask JARVIS, or tell it what to do" data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false"></textarea>
          <button class="send" id="sendBtn" aria-label="Send"><svg viewBox="0 0 20 20"><path d="M10 16V4M5 9l5-5 5 5"/></svg></button></div>
      </section>
      <div class="stack" id="coachSide">${coachSide()}</div></div>`;
  },

  // Body: the WHOOP dashboard, with its own sub-navigation.
  body() {
    const subs = [['overview', 'Today'], ['activities', 'Activities'], ['trends', 'Trends'], ['health', 'Vitals']];
    if (S.bodyTab === 'highlights') S.bodyTab = 'trends';
    const inner = S.bodyTab === 'overview' ? `<div class="train-top">${trainingCard()}</div>${VIEWS.home()}` : S.bodyTab === 'health' ? VIEWS.health() : S.bodyTab === 'trends' ? `${MORE.trends()}<div style="margin-top:20px">${MORE.highlights()}</div>` : MORE[S.bodyTab]();
    return `<div class="sub"><div class="seg">${subs.map(([k, l]) => `<button data-more="${k}" class="${S.bodyTab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>${inner}`;
  },

  settings() {
    const st = { ...Plan.SETTINGS, ...(S.life.settings ?? {}) }, rt = S.data.routine ?? {}, f = st.features ?? {}, here = S.phone.local;
    const t = (id, label, v) => `<div class="field"><span>${label}</span><input type="time" id="${id}" value="${esc(v)}"></div>`;
    const key = S.phone.ingestKey, origin = location.origin, ai = S.data.ai ?? {};
    const place = Plan.placeWord(S.life), placeLower = place.toLowerCase();
    const driveAccts = S.mail.accounts.filter(a => a.drive), driveErr = Object.values(S.data.drive?.errors ?? {})[0];
    const onlyHere = '<p class="note" style="margin:0">Change this on the computer JARVIS runs on.</p>';
    const toggle = (k, title, hint) => `<div class="vrow" style="cursor:default"><div><div class="t">${title}</div><div class="s">${hint}</div></div><button class="switch ${f[k] ? 'on' : ''}" data-feature="${k}" role="switch" aria-checked="${!!f[k]}" aria-label="${esc(title)}" ${here ? '' : 'disabled'}><i></i></button><span></span></div>`;
    const row = (title, hint, btn) => `<div class="vrow" style="cursor:default"><div><div class="t">${title}</div><div class="s">${hint}</div></div>${btn}<span></span></div>`;
    const probs = S.data.problems ?? [];
    return `<div class="set-list">
      ${fold('Your day', `Wake, ${placeLower}, training and bedtime`, !S.openModel, `${st.workDays.length ? `${t('sWake', `Wake up (${placeLower} days)`, st.wakeSchool)}${t('sWakeOff', 'Wake up (other days)', st.wakeOff)}${t('sLeave', `Leave for ${placeLower}`, st.leaveHome)}
          ${t('sSchool', `${place} starts`, st.schoolStart)}${t('sSchoolEnd', `${place} ends`, st.schoolEnd)}${t('sHome', 'Home by', st.homeBy)}
          ${t('sGym', `Training on ${placeLower} days`, st.gymSchool)}${t('sGymOff', 'Training on other days', st.gymOff)}` : `${t('sWakeOff', 'Wake up', st.wakeOff)}${t('sGymOff', 'Training', st.gymOff)}`}${t('sDinner', 'Dinner', st.dinner)}${t('sBed', 'In bed by', st.bedtime)}${t('sBrief', 'Morning brief', st.briefTime ?? '07:00')}
          <p style="margin:12px 0 0"><span class="note">${place} days</span></p><p class="su-days" id="sDays" style="margin:6px 0 0">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" data-work-day="${d}" class="${st.workDays.includes(d) ? 'on' : ''}" aria-pressed="${st.workDays.includes(d)}">${L.DAY_NAMES[d].slice(0, 3)}</button>`).join('')}</p>
          <p style="margin:14px 0 0"><button class="btn primary" data-act="saveSettings">Save</button> <button class="btn" data-sheet="classes">Classes</button> <span class="note" id="setState"></span></p>`)}
      ${fold('AI model', ai.model ? `${esc(ai.model)} · ${ai.local ? 'on your own network' : 'on the internet'}` : 'Not picked yet', !!S.openModel, here ? `${modelPanel()}<div class="rows" style="margin-top:14px">${toggle('background', 'Let it work in the background', 'Morning brief, goal write-ups and chat summaries. Turn this off if your computer gets hot or slow.')}</div>` : onlyHere)}
      ${fold('About you', esc([S.life.person.short, S.life.person.stage, S.life.person.place].filter(Boolean).join(' · ')), false, `<p style="margin:0 0 10px;color:var(--text2)">${esc(S.life.person.mission || 'Tell JARVIS what you’re working towards.')}</p><button class="btn sm" data-sheet="profile">Edit</button>
        <div class="kicker" style="margin:16px 0 6px">Anything else JARVIS should know</div><textarea class="in" id="goalsIn" placeholder="Football season starts in March. I work Saturdays until five.">${esc(S.goals ?? '')}</textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px"><span class="note" id="goalsState" style="margin:0"></span><button class="btn sm primary" data-act="saveGoals">Save</button></div>`)}
      ${S.data.platform?.mac ? fold('This Mac', ['calendar', 'reminders', 'notes', 'messages'].filter(k => f[k]).map(k => k[0].toUpperCase() + k.slice(1)).join(', ') || 'Calendar, Reminders, Notes and messages are off', false, !here ? onlyHere
        : S.data.platform.helper ? `<div class="rows">${toggle('calendar', 'Calendar', 'Puts your events in the plan, and adds events you ask for.')}${toggle('reminders', 'Reminders', 'Puts today’s plan in a JARVIS list that syncs to your iPhone. Ticks go both ways.')}${toggle('notes', 'Routine in Apple Notes', 'Keeps your routine in a note titled “Routine”, so you can edit it on your phone.')}${toggle('messages', 'WhatsApp and Messages', 'Reads chats you tick in Inbox and summarises them. Read-only.')}</div>
          <p style="margin:12px 0 0"><button class="btn sm" data-act="macSync">Sync now</button></p><p class="note">macOS asks once for each one, under the name “JARVIS Helper”. Notes and messages also need Full Disk Access:</p>${FDA_HELP}`
        : `<p style="margin:0 0 12px;color:var(--text2)">JARVIS uses a small helper app to talk to Calendar, Reminders, Notes and Messages. Its source is in <code>mac/helper.swift</code> and it gets built here, on your Mac. It needs Apple’s command line tools (<code>xcode-select --install</code>).</p><button class="btn primary" data-act="buildHelper">Build the helper</button><p class="note rd" id="helperState"></p>`) : ''}
      ${fold('Accounts', [S.data.connected ? 'WHOOP' : '', S.mail.accounts.length ? 'Google' : '', S.canvas.configured ? 'Canvas' : '', S.strava.connected ? 'Strava' : ''].filter(Boolean).join(', ') || 'WHOOP, Google, Canvas, Strava', false, `<div class="rows">
          ${row('WHOOP', S.data.connected ? 'Connected' : S.data.whoop?.app ? 'App saved, waiting for you to approve it' : 'Not connected', S.data.connected && here ? '<button class="btn sm ghost" data-act="removeWhoop">Disconnect</button>' : '<a class="btn sm" href="#body">Connect</a>')}
          ${row('Gmail and Google Drive', driveErr ? `<span class="rd">${esc(driveErr)}</span>` : S.mail.accounts.length ? `${S.mail.accounts.length} account${S.mail.accounts.length > 1 ? 's' : ''}${driveAccts.length ? ` · ${(S.data.drive?.files ?? []).length} recent files` : ''}` : 'Not connected', S.mail.accounts.length ? '<button class="btn sm" data-act="driveSync">Sync</button>' : '<button class="btn sm" data-inbox="email">Connect</button>')}
          ${row('Canvas', S.canvas.configured ? esc(S.canvas.error ?? S.canvas.domain ?? 'Connected') : 'Not connected', '<a class="btn sm" href="#school">Open</a>')}
          ${row('Strava', S.strava.connected ? 'Connected' : 'Not connected', '<span></span>')}</div><p class="note">All read-only. Strava and Apple Health are under “Phone”.</p>`)}
      ${fold('Looking things up', f.web ? 'On' : 'Off', false, `<div class="rows">${toggle('web', 'Let JARVIS search the web', 'It looks things up on Wikipedia, or your own SearXNG if you add one. A reply that has read your email, chats or files can’t search.')}</div>
        ${here ? `<div class="addrow" style="grid-template-columns:1fr auto;margin-top:12px"><input id="sxUrl" placeholder="http://127.0.0.1:8080 (your SearXNG, optional)" value="${esc(S.data.web?.searx ?? '')}" autocomplete="off" spellcheck="false"><button class="btn" data-act="saveWeb">Save</button></div><p class="note" id="sxState"></p>` : ''}`)}
      ${fold('Memory', `${S.memory.length} thing${S.memory.length === 1 ? '' : 's'} JARVIS remembers`, false, S.memory.length ? `<div class="rows">${S.memory.map((x, k) => `<div class="vrow" style="cursor:default"><div><div class="t" style="font-weight:500">${esc(x.text)}</div><div class="s">${esc(new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</div></div><span></span><button class="icon-btn" data-forget="${k}" title="Forget"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15"/></svg></button></div>`).join('')}</div>`
        : '<p class="note" style="margin:0">When you tell JARVIS something worth keeping, like a deadline or a decision, it goes here.</p>')}
      ${fold('Routine', rt.modified ? `Edited ${esc(new Date(rt.modified).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}` : 'Study, training and habits', false, `<p style="margin:0 0 10px;color:var(--text2)">${f.notes && rt.noteId ? 'Kept in your “Routine” note in Apple Notes.' : 'Kept in <code>data/routine.json</code>.'}${rt.error ? ` <span class="rd">${esc(rt.error)}</span>` : ''}</p><button class="btn sm" data-sheet="routine">Edit routine</button>${f.notes ? ' <button class="btn sm ghost" data-act="routineSync">Re-read the note</button>' : ''}`)}
      ${fold('Problems', probs.length ? `${probs.length} to fix` : 'Everything is working', probs.length > 0, probs.length ? `<div class="rows">${probs.map(p => row(esc(p.name), `<span class="rd">${esc(p.error)}</span>`, '<span></span>')).join('')}</div>` : '<p class="note" style="margin:0">Everything is working.</p>')}
      ${fold('Voice and Siri', 'Push-to-talk and “Hey Siri, Ask JARVIS”', false, `<p style="margin:0 0 10px;color:var(--text2)"><b>In JARVIS:</b> hold the mic (or hold <kbd>${Voice.KEYS}J</kbd>), speak, let go. A quick tap listens hands-free until you pause. Chrome and Safari do the listening, and Chrome sends the sound to Google to turn it into text.</p>
        <div class="kicker" style="margin:12px 0 6px">“Hey Siri, Ask JARVIS” on iPhone and Mac</div>
        <ol class="steps"><li>Shortcuts › <b>+</b> › name it <b>Ask JARVIS</b>.</li>
          <li>Add <b>Dictate Text</b>.</li>
          <li>Add <b>Get Contents of URL</b>: <code>${esc(/127\.0\.0\.1|localhost/.test(origin) ? 'https://<your-tailscale-address>' : origin)}/api/ask</code> (on this computer, <code>${esc(origin)}/api/ask</code>). Method <b>POST</b>, Header <code>X-JARVIS-Key</code> = <code>${esc(key ?? '(open Settings on the computer JARVIS runs on)')}</code>, Request Body <b>JSON</b> with <code>text</code> = Dictated Text.</li>
          <li>Add <b>Get Dictionary Value</b> for key <code>speech</code>, then <b>Speak Text</b>.</li></ol>
        <p class="note">Siri can’t send messages or place calls through JARVIS. Keep the key private.</p>`)}
      ${fold('Phone', 'JARVIS, Apple Health and Strava', false, phoneCards())}
      ${S.m.days.length ? fold('WHOOP targets', 'Sleep, steps and workout targets', false, MORE.settings()) : ''}</div>`;
  },
};

const MORE = {
  highlights() {
    const rec = I.records(S.m);
    const st = I.streaks(S.m);
    const drivers = I.correlations(S.m).filter(c => c.r != null && Math.abs(c.r) >= 0.2).slice(0, 3);
    const wk = I.periodCompare(S.m, 7, last()).filter(r => ['recovery', 'hrv', 'rhr', 'sleepHours', 'strain', 'steps'].includes(r.key));
    return `<div class="cols">
      ${card('Personal bests', `<table class="t">${rec.map(([l, r]) => `<tr data-day="${r.i}"><td>${l}</td><td class="n">${esc(r.value)}</td><td class="n m" style="font-size:13px">${esc(fmt.date(r.date, { day: 'numeric', month: 'short' }))}</td></tr>`).join('')}</table>`)}
      <div class="stack">
        ${card('This week vs last', `<table class="t">${wk.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${r.fmt(r.cur)}</td><td class="n ${r.good == null ? 'm' : r.good ? 'g' : 'rd'}">${r.delta == null ? '—' : dfmt(r.key, r.delta)}</td></tr>`).join('')}</table>`)}
        ${card('What moves your recovery', drivers.length ? `<div class="rows">${drivers.map(c => `<div class="vrow" style="cursor:default"><div><div class="t">${esc(c.label)}</div><div class="s">${fmt.signed(c.effect, v => v.toFixed(1))}% recovery ${esc(c.per)}</div></div><div class="v ${c.r > 0 ? 'g' : 'rd'}">${c.strength}</div><span></span></div>`).join('')}</div>
          <p class="note">From ${drivers[0].n} days. Patterns firm up as your history grows.</p>` : '<p class="note">Needs about a week of data.</p>')}
        ${card('Streaks', `<table class="t"><tr><th></th><th class="n">Now</th><th class="n">Best</th></tr>${st.map(s => `<tr><td>${s.label}</td><td class="n">${s.cur}</td><td class="n m">${s.best}</td></tr>`).join('')}</table>`)}
      </div></div>`;
  },

  trends() {
    const keys = ['recovery', 'hrv', 'rhr', 'sleepHours', 'sleepPerf', 'strain', 'steps', 'kcal', 'resp', 'skinTemp', 'spo2', 'vo2'];
    return `<section class="card"><div class="chips" style="margin-bottom:14px">${keys.map(k => `<button data-metric="${k}" class="${S.trendKey === k ? 'on' : ''}">${esc(METRICS[k].label)}</button>`).join('')}</div>${trendBlock(S.trendKey)}</section>`;
  },

  settings() {
    return `<div class="cols">
      ${card('My Plan targets', `<div class="field"><span>Hours of sleep a night</span><input type="number" step="0.25" min="5" max="10" id="pSleep" value="${P.plan.sleepH}"></div>
        <div class="field"><span>Steps a day</span><input type="number" step="500" min="1000" id="pSteps" value="${P.plan.steps}"></div>
        <div class="field"><span>Workouts a week</span><input type="number" step="1" min="1" max="14" id="pWorkouts" value="${P.plan.workouts}"></div>
        <p style="margin:12px 0 0"><button class="btn primary" data-act="savePlan">Save targets</button> <span class="note" id="planState"></span></p>`)}
      <div class="stack">
        ${card('Data', `<div class="field"><span>Last synced</span><span class="m" style="text-align:right">${S.m.syncedAt ? new Date(S.m.syncedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}</span></div>
          <div class="field"><span>Days of history</span><span style="text-align:right">${S.m.days.length}</span></div>
          <p style="margin:12px 0 0;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="sync">Sync now</button><button class="btn" data-act="fullSync">Re-download all</button><a class="btn" href="/login">Reconnect WHOOP</a></p>`)}
        ${card('Health report', `<p style="margin:0 0 12px;color:var(--text2)">Last 30 days as a printable PDF.</p><button class="btn" data-act="report">Download PDF</button>`)}
      </div></div>`;
  },
};

// ---------- life views ----------
const KIND_NAME = { school: 'School', lesson: 'Class', study: 'Study', gym: 'Training', recovery: 'Recovery', habit: 'Protocol', meal: 'Meal', project: 'Project', task: 'Task', event: 'Event', sleep: 'Sleep', exam: 'Exam' };
const chk = (on, extra = '') => `<span class="chk ${on ? 'on' : ''}">${on ? ICON.check : ''}</span>${extra}`;
const dueChip = g => { if (!g.due) return ''; const n = L.daysBetween(L.localDate(), g.due); return `<span class="pill ${g.status === 'done' ? 'm' : n < 0 ? 'rd' : n <= 14 ? 'y' : 'c'}">${n < 0 && g.status !== 'done' ? `${-n}d overdue` : fmt.date(g.due, { day: 'numeric', month: 'short' })}</span>`; };
const hm = Plan.toHHMM;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const addDays = (date, n) => { const x = new Date(`${date}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const ROUTINE0 = { week: {}, recovery: [], habits: [], gym: [] };
// The day plan, built exactly like the server builds it for Reminders.
function dayPlan(date = L.localDate()) {
  return Plan.buildDay(S.data.routine?.parsed ?? ROUTINE0, S.life, S.data.schoolCal, date,
    Plan.dayExtra({ m: S.m, events: S.mac.calendar, canvas: S.canvas.tasks ?? [], tasks: S.tasks, overrides: S.overrides, log: S.log }, date));
}
const planDate = () => S.planDate ?? L.localDate();
const dayType = plan => plan.info.exam ? [`Exam: ${plan.info.exam.title}`, 'rd'] : plan.info.school ? [plan.info.half ? 'Half day' : `${Plan.placeWord(S.life)} day`, 'c'] : plan.info.closed ? [plan.info.closed.title, 'g'] : [plan.dow === 0 || plan.dow === 6 ? 'Weekend' : S.life.settings.workDays?.length ? `No ${Plan.placeWord(S.life).toLowerCase()}` : 'Your own day', 'g'];
const modeOf = rec => rec == null ? ['Recovery pending', 'm'] : rec < 34 ? ['Low recovery', 'rd'] : rec < 67 ? ['Steady day', 'y'] : ['Push day', 'g'];
const recOf = date => S.m.days.find(x => x.date === date)?.recovery ?? null;
const projNext = n => (typeof n === 'string' ? { text: n, due: null } : n);
// Events, exams and deadlines worth counting down to.
function countdowns(n = 4) {
  const today = L.localDate(), out = [];
  for (const e of S.data.schoolCal?.events ?? []) if (e.start > today && ['exam', 'closed', 'break', 'ptm', 'event'].includes(e.type)) out.push({ title: e.title, date: e.start, type: e.type });
  for (const g of S.life.goals) if (g.due && g.status !== 'done' && g.due >= today) out.push({ title: g.title, date: g.due, type: 'goal' });
  const pick = out.sort((a, b) => a.date.localeCompare(b.date));
  // Always keep the next exam in view, then the nearest others.
  const must = [pick.find(x => x.type === 'exam')].filter(Boolean);
  return [...new Set([...must, ...pick])].slice(0, n).sort((a, b) => a.date.localeCompare(b.date)).map(x => ({ ...x, days: L.daysBetween(today, x.date) }));
}

Object.assign(VIEWS, {
  // Home: say hello, ask JARVIS anything, what's happening now, the rest of today, dates to remember.
  command() {
    const date = L.localDate(), plan = dayPlan(date), p = S.life.person, nm = nowMin();
    const d = S.m.days.find(x => x.date === date) ?? (S.m.days.length ? day() : null);
    const { now, next } = Plan.nowNext(plan, nm);
    const later = plan.items.filter(i => !i.allDay && i.start > nm && !i.done && !['meal', 'school'].includes(i.kind) && i.id !== 'wake' && i.id !== next?.id).slice(0, 4);
    const gs = L.goalStats(S.life), cds = countdowns(3), w = S.data.weather;
    const pend = (S.data.suggestions ?? []).filter(x => x.status === 'pending').length;
    const hr = new Date().getHours(), hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const [dt] = dayType(plan);
    const line = [dt, w ? `${Math.round(w.now.temp)}° and ${w.now.text.toLowerCase()}${w.today.rain >= 50 ? `, ${w.today.rain}% chance of rain` : ''}` : null].filter(Boolean).join(' · ');
    const tick = i => `<button class="tick" data-tick="${esc(i.id)}" aria-label="Mark done">${chk(i.done)}</button>`;
    return `<div class="home">
      <section class="home-hi">
        <div><p class="home-date eyebrow" id="hudClock"></p><h1>${hello}, <em>${esc(p.short || p.name || 'you')}</em>.</h1><p class="home-line">${esc(line)}</p></div>
        <div class="cmd-orb"><canvas id="hudOrb"></canvas><div class="core-rings"><i></i><i></i><i></i></div><button class="core-mic" id="coreMic" title="Hold to talk (${Voice.KEYS}J)" aria-label="Hold to talk"></button></div>
      </section>
      <div class="home-ask"><span class="orb sm"></span><input id="homeAsk" placeholder="Ask JARVIS anything, or tell it what to do" autocomplete="off"><button class="mic-in" id="homeMic" title="Hold to talk" aria-label="Hold to talk"><svg viewBox="0 0 20 20"><rect x="7" y="2.5" width="6" height="10" rx="3"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"/></svg></button><button class="send" data-act="homeAsk" aria-label="Send"><svg viewBox="0 0 20 20"><path d="M10 16V4M5 9l5-5 5 5"/></svg></button></div>
      <div class="home-chips">${['What’s next?', S.m.days.length ? 'How did I sleep?' : 'What’s tomorrow like?', 'What’s due this week?', 'Help me plan my evening'].map(q => `<button data-home-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>

      <section class="card home-now">
        ${now ? `<div class="hn-main" style="--k:${Plan.kindColor(now.kind)}"><span class="hn-l">Right now</span><b>${esc(now.title)}</b><span class="hn-s">until ${hm(now.end)} · ${now.end - nm} min left</span><div class="now-bar"><em style="width:${Math.min(100, ((nm - now.start) / Math.max(1, now.mins)) * 100)}%"></em></div></div>${tick(now)}`
          : `<div class="hn-main"><span class="hn-l">Right now</span><b>${next ? 'Free time' : 'You’re done for today'}</b>${next ? `<span class="hn-s">Next up at ${hm(next.start)}</span>` : ''}</div>`}
      </section>

      <div class="home-grid">
        <section class="card"><div class="sec-h"><h3><span class="num">01</span> Later today</h3><a class="act" href="#today">Full day →</a></div>
          ${next || later.length ? `<div class="rows">${[next, ...later].filter(Boolean).map(i => `<div class="hrow"><time>${hm(i.start)}</time><span class="hk" style="--k:${Plan.kindColor(i.kind)}"></span><span class="ht">${esc(i.title)}</span>${tick(i)}</div>`).join('')}</div>`
            : '<p class="note" style="margin:0">Nothing else planned today.</p>'}</section>
        <section class="card"><div class="sec-h"><h3><span class="num">02</span> Dates to remember</h3><a class="act" href="#school">${esc(TITLES.school)} →</a></div>
          ${cds.length ? `<div class="rows">${cds.map(c => `<div class="hrow"><time class="${c.type === 'exam' ? 'rd' : ''}">${c.days}d</time><span class="ht">${esc(c.title.replace(/ – .*$/, ''))}</span><span class="m">${esc(fmt.date(c.date, { day: 'numeric', month: 'short' }))}</span></div>`).join('')}</div>`
            : '<p class="note" style="margin:0">Nothing coming up.</p>'}</section>
      </div>

      <div class="home-stats">
        ${S.m.days.length ? `<a href="#body"><span>Recovery</span><b style="color:${zoneColor(d?.recovery)}">${d?.recovery != null ? `${d.recovery}%` : '—'}</b></a>
        <a href="#body"><span>Sleep</span><b>${d?.sleep?.asleep ? fmt.hm(d.sleep.asleep) : '—'}</b></a>`
          : `<a href="#today"><span>Focus time</span><b>${fmt.hm(plan.items.filter(i => ['study', 'project', 'task', 'lesson'].includes(i.kind)).reduce((a, i) => a + i.mins, 0) * 60_000)}</b></a>
        <a href="#today"><span>In bed by</span><b>${hm(plan.bed)}</b></a>`}
        <a href="#today"><span>Today done</span><b>${plan.totals.done}/${plan.totals.count}</b></a>
        <a href="#goals"><span>Goals done</span><b>${gs.done}/${gs.total}</b>${pend ? `<i>${pend} to review</i>` : ''}</a>
      </div>

      <details class="card cmd-brief"><summary><span>Morning brief</span><span class="m">${S.brief ? new Date(S.brief.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'not written yet'}</span></summary>
        <div class="brief-body">${S.brief ? md(S.brief.text) : '<p class="m">No brief yet today.</p>'}</div>
        <p style="margin:12px 0 0;display:flex;gap:8px"><button class="btn sm" data-act="speakBrief">Read it to me</button><button class="btn sm ghost" data-act="brief">${S.brief ? 'Rewrite' : 'Write it now'}</button></p></details>
    </div>`;
  },

  // Today: the timeline is the page. Finished items fold away; extras sit in a narrow column.
  today() {
    const date = planDate(), today = L.localDate(), plan = dayPlan(date), isToday = date === today, nm = isToday ? nowMin() : -1;
    const pct = plan.totals.count ? plan.totals.done / plan.totals.count : 0;
    const [dt, dtc] = dayType(plan), mode = modeOf(isToday ? recOf(date) : null);
    const { now, next, missed } = isToday ? Plan.nowNext(plan, nm) : { now: null, next: null, missed: [] };
    const strip = Array.from({ length: 9 }, (_, k) => addDays(today, k - 1)).map(ds => {
      const inf = Plan.schoolDayInfo(S.data.schoolCal, ds, S.life.settings.workDays);
      return `<button data-plan-date="${ds}" class="${ds === date ? 'on' : ''} ${ds === today ? 'today' : ''}"><small>${fmt.date(ds, { weekday: 'short' }).toUpperCase()}</small><b>${+ds.slice(8)}</b><i class="${inf.exam ? 'rd' : inf.school ? 'c' : 'g'}"></i></button>`;
    }).join('');
    const allDay = plan.items.filter(i => i.allDay);
    const timed = plan.items.filter(i => !i.allDay);
    // On today, everything already over (done, or meals/school) folds into one line unless you open it.
    const isPast = i => isToday && i.end <= nm && i.id !== now?.id && (i.done || ['meal', 'school'].includes(i.kind) || i.mins === 0);
    const past = timed.filter(isPast), shown = S.showPast ? timed : timed.filter(i => !isPast(i));
    const row = i => {
      const late = isToday && i.end <= nm && i.mins > 0, cur = now?.id === i.id, tickable = !['meal', 'school'].includes(i.kind) && i.id !== 'wake';
      return `<div class="tl-row k-${i.kind} ${i.done ? 'done' : ''} ${late && !i.done && tickable ? 'late' : ''} ${cur ? 'now' : ''} ${i.edited ? 'edited' : ''}" data-item="${esc(i.id)}" style="--k:${Plan.kindColor(i.kind)}">
        <time>${hm(i.start)}</time><i class="tl-bar"></i>
        <div class="tl-body"><div class="t">${esc(i.title)}</div><div class="s">${[i.mins ? `${i.mins} min` : '', i.note].filter(Boolean).map(esc).join(' · ')}</div>
          ${cur ? `<div class="now-bar"><em style="width:${Math.min(100, ((nm - i.start) / Math.max(1, i.mins)) * 100)}%"></em></div>` : ''}</div>
        ${tickable ? `<button class="tick" data-tick="${esc(i.id)}" aria-label="Mark done">${chk(i.done)}</button>` : '<span></span>'}</div>`;
    };
    const R = S.data.reminders ?? { reminders: [] };
    const todos = [
      ...S.tasks.filter(t => !t.done && t.date >= today).slice(0, 8).map(t => ({ kind: 'task', id: t.id, title: t.title, when: `${fmt.date(t.date, { weekday: 'short', day: 'numeric', month: 'short' })}${t.start ? ` ${t.start}` : ''}`, sort: `${t.date}${t.start ?? ''}` })),
      ...R.reminders.filter(r => !r.managed).map(r => ({ kind: 'rem', id: r.id, title: r.title, when: remDue(r) || r.list, sort: r.due ?? '9' })),
    ].sort((a, b) => a.sort.localeCompare(b.sort));
    const unplacedMins = plan.unplaced.reduce((a, u) => a + u.mins, 0);
    return `
      <section class="day-head card">
        ${ring({ value: pct * 100, color: 'var(--green)', display: `${plan.totals.done}/${plan.totals.count}`, sub: 'DONE', label: 'Plan done', size: 104 })}
        <div class="dh-main"><div class="kicker">${esc(fmt.date(date, { day: 'numeric', month: 'long' }))}${isToday ? ' · TODAY' : ''}</div><h1>${L.DAY_NAMES[plan.dow]}</h1>
          <p><span class="pill ${dtc}">${esc(dt)}</span>${isToday && mode[1] !== 'm' ? ` <span class="pill ${mode[1]}">${mode[0]}</span>` : ''} <span class="m">In bed by ${hm(plan.bed)}</span></p></div>
        ${isToday ? `<div class="nownext">${now ? `<div class="nn now" style="--k:${Plan.kindColor(now.kind)}"><small>NOW · ${now.end - nm} MIN LEFT</small><b>${esc(now.title)}</b>${['study', 'project', 'task'].includes(now.kind) ? `<button class="btn sm" data-focus="${esc(now.id)}">Start focus timer</button>` : ''}</div>` : ''}
          <div class="nn"><small>NEXT${next ? ` · ${hm(next.start)}` : ''}</small><b>${next ? esc(next.title) : 'Nothing else today'}</b></div></div>` : ''}
      </section>
      <div class="daystrip">${strip}</div>
      ${plan.low ? `<div class="alert"><div><b>Low recovery (${recOf(date)}%): lighter plan today</b><p>Training is swapped for mobility and easy cardio, and bedtime is 30 minutes earlier.</p></div></div>` : ''}
      <div class="cols today-cols">
        <section class="card"><div class="sec-h"><h3>Plan</h3><div class="sec-acts"><button class="btn sm" data-sheet="task:new">＋ Add</button><button class="btn sm ghost" data-sheet="routine">Edit routine</button></div></div>
          ${allDay.length ? `<div class="allday">${allDay.map(i => `<button class="ad-chip ${i.done ? 'done' : ''}" data-item="${esc(i.id)}" style="--k:${Plan.kindColor(i.kind)}">${i.done ? '✓ ' : ''}${esc(i.title)}${i.note ? ` <span class="m">· ${esc(i.note)}</span>` : ''}</button>`).join('')}</div>` : ''}
          ${past.length ? `<button class="past-toggle" data-act="togglePast">${S.showPast ? '▾ Hide earlier' : `▸ Earlier today · ${past.length} item${past.length > 1 ? 's' : ''}${missed.length ? ` · <span class="y">${missed.length} not ticked</span>` : ''}`}</button>` : ''}
          <div class="timeline">${shown.map(row).join('')}</div>
          <p class="note">Tap an item to move, shorten, skip or explain it. Built from your routine, your dates and your classes. <button class="link" data-sheet="sources">Sources</button></p></section>
        <div class="stack">
          ${card('To do', `${todos.length ? `<div class="rows">${todos.map(x => `<div class="crow"><button class="tick" ${x.kind === 'task' ? `data-task-done="${x.id}"` : `data-rem-tick="${esc(x.id)}"`} aria-label="Done">${chk(false)}</button><div data-sheet="${x.kind === 'task' ? `task:${x.id}` : `reminder:${esc(x.id)}`}" style="cursor:pointer"><div class="t">${esc(x.title)}</div><div class="s">${esc(x.when)}${x.kind === 'rem' ? ' · Reminders' : ''}</div></div><span></span></div>`).join('')}</div>`
            : '<p class="note" style="margin:0">Nothing to do. Add a task.</p>'}
            <p style="margin:10px 0 0;display:flex;gap:8px"><button class="btn sm" data-sheet="task:new">＋ Task</button>${S.life.settings.features?.reminders ? '<button class="btn sm ghost" data-sheet="reminder:new">＋ Reminder</button>' : ''}</p>`)}
          ${plan.unplaced.length ? `<details class="card fold"><summary><span>Didn’t fit ${isToday ? 'today' : ''}</span><span class="m">${fmt.hm(unplacedMins * 60_000)} · ${plan.unplaced.length} block${plan.unplaced.length > 1 ? 's' : ''}</span></summary>
            <div class="rows">${plan.unplaced.map(u => `<div class="vrow" style="cursor:default"><div><div class="t">${esc(u.title)}${u.partial ? ' (rest)' : ''}</div><div class="s">${u.mins} min</div></div>
              <span class="mini-acts"><button class="btn sm" data-defer="${esc(u.id)}" data-mins="${u.mins}" data-title="${esc(u.title)}">Tomorrow</button><button class="btn sm ghost" data-skip-un="${esc(u.id)}">Skip</button></span><span></span></div>`).join('')}</div></details>` : ''}
        </div>
      </div>`;
  },

  // Goals: a calm list on the left, everything about one goal on the right.
  goals() {
    const gs = L.goalStats(S.life), f = S.goalFilter ?? 'all';
    const pend = (S.data.suggestions ?? []).filter(x => x.status === 'pending');
    const show = g => f === 'all' || (f === 'open' ? g.status !== 'done' : g.status === f);
    const byCat = Object.keys(L.CAT_NAMES).map(c => [c, S.life.goals.filter(g => g.cat === c && show(g))]).filter(([, gl]) => gl.length);
    const dupes = duplicateGoals();
    const en = S.data.enrich ?? {};
    const sel = S.life.goals.find(g => g.id === S.goalOpen);
    const row = g => `<button class="gl-row ${g.status} ${S.goalOpen === g.id ? 'on' : ''}" data-goal-open="${g.id}">
        <span class="sdot ${g.status}" title="${STATUS_NAME[g.status]}"></span>
        <span class="gl-main"><span class="t">${esc(g.title)}</span><span class="s">${esc(g.ai?.next ? `Next: ${g.ai.next}` : g.note ?? '')}</span></span>
        <span class="gl-meta">${g.progress ? `<span class="minibar"><em style="width:${(g.progress[0] / g.progress[1]) * 100}%"></em></span><small>${g.progress[0]}/${g.progress[1]}</small>` : ''}${dueChip(g)}</span></button>`;
    return `<div class="sub" style="margin:4px 0 16px"><div class="seg"><a href="#goals" class="${S.tab === 'goals' ? 'on' : ''}">Goals</a><a href="#projects" class="${S.tab === 'projects' ? 'on' : ''}">Projects</a></div></div>
      <section class="card g-top">
        ${ring({ value: gs.pct * 100, color: 'var(--green)', display: `${gs.done}/${gs.total}`, sub: 'DONE', label: 'Goals done', size: 92 })}
        <div class="g-cats">${gs.cats.map(c => `<div><b>${c.done}<small>/${c.total}</small></b><span>${esc(c.name)}</span><i><em style="width:${(c.done / c.total) * 100}%"></em><em class="doing" style="width:${(c.doing / c.total) * 100}%"></em></i></div>`).join('')}</div>
        <div class="g-acts">
          ${pend.length ? `<button class="btn primary" data-sheet="updates">${pend.length} update${pend.length > 1 ? 's' : ''} to review</button>` : '<span class="note" style="margin:0">No updates waiting</span>'}
          <button class="btn" data-sheet="goal:new">＋ Goal</button>
        </div>
      </section>
      ${dupes.length ? `<div class="alert warn dupes"><div><b>These look like the same goal</b>${dupes.map(([a, b]) => `<p>“${esc(a.title)}” and “${esc(b.title)}” <button class="btn sm" data-merge="${a.id}:${b.id}">Merge</button></p>`).join('')}</div></div>` : ''}
      <div class="md ${sel ? 'open' : ''}">
        <div class="md-list">
          <div class="seg filt">${[['all', 'All'], ['doing', 'In progress'], ['todo', 'To do'], ['done', 'Done']].map(([k, l]) => `<button data-goal-filter="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          ${byCat.map(([c, gl]) => `<div class="gl-cat"><div class="kicker">${esc(L.CAT_NAMES[c])} · ${gl.filter(g => g.status === 'done').length}/${gl.length}</div>${gl.map(row).join('')}</div>`).join('') || '<p class="note">Nothing here.</p>'}
          <p class="note">${en.running ? 'JARVIS is writing up your goals…' : en.at ? `Write-ups by JARVIS, ${ago(Date.parse(en.at))} ago.` : ''} <button class="link" data-act="enrich">${en.running ? '' : 'Refresh write-ups'}</button></p>
        </div>
        <div class="md-detail">${sel ? goalDetail(sel) : goalsOverview()}</div>
      </div>`;
  },

  projects() {
    const P0 = S.life.projects, sel = P0.find(p => p.id === S.projOpen) ?? (matchMedia('(max-width: 900px)').matches ? null : P0[0]);
    const health = p => p.ai?.health ?? (p.status === 'finished' || p.status === 'published' ? 'done' : '');
    const stat = p => {
      const groups = (S.data.digests ?? []).filter(d => d.project === p.id);
      if (groups.length) return `${groups.length} group${groups.length > 1 ? 's' : ''} · ${groups.reduce((a, d) => a + d.count, 0)} messages in 2 weeks`;
      const n = p.next.length; return n ? `${n} next action${n > 1 ? 's' : ''}` : '';
    };
    return `<div class="sub" style="margin:4px 0 16px"><div class="seg"><a href="#goals" class="${S.tab === 'goals' ? 'on' : ''}">Goals</a><a href="#projects" class="${S.tab === 'projects' ? 'on' : ''}">Projects</a></div></div><div class="md ${S.projOpen ? 'open' : ''}">
      <div class="md-list">
        ${P0.map(p => `<button class="pj-row ${sel?.id === p.id ? 'on' : ''}" data-proj-open="${p.id}">
          <span class="hdot ${HEALTH[health(p)]?.[1] ?? 'm'}" title="${esc(health(p) || 'not assessed yet')}"></span>
          <span class="gl-main"><span class="t">${esc(p.name)} <small class="m">${esc(p.kind)}</small></span><span class="s">${esc(p.ai?.summary?.split(/(?<=\.)\s/)[0] ?? p.about)}</span>${stat(p) ? `<span class="pj-stat">${esc(stat(p))}</span>` : ''}</span>
          <span class="pill ${p.status === 'live' ? 'g' : /plan/i.test(p.status) ? 'm' : 'c'}">${esc(p.status)}</span></button>`).join('')}
        <p style="margin:12px 0 0;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-sheet="project:new">＋ Project</button><button class="btn sm ghost" data-act="enrich">Refresh write-ups</button></p>
      </div>
      <div class="md-detail">${sel ? projectDetail(sel) : '<p class="note">Pick a project.</p>'}</div>
    </div>`;
  },
});

const STATUS_NAME = { todo: 'To do', doing: 'In progress', done: 'Done' };
const HEALTH = { 'on track': ['On track', 'g'], 'needs attention': ['Needs attention', 'y'], stalled: ['Stalled', 'rd'], done: ['Done', 'c'] };
function goalDetail(g) {
  const ai = g.ai, pr = S.life.projects.find(p => p.id === g.project);
  const ms = ai?.milestones ?? [];
  return `<section class="card gd">
    <button class="back" data-goal-open="">‹ All goals</button>
    <div class="kicker">${esc(L.CAT_NAMES[g.cat] ?? g.cat)}${ai?.effort ? ` · ${esc(ai.effort)}` : ''}</div>
    <h2 class="gd-t">${esc(g.title)}</h2>
    <div class="gd-row"><div class="seg">${['todo', 'doing', 'done'].map(s => `<button data-goal-set="${g.id}:${s}" class="${g.status === s ? 'on' : ''}">${STATUS_NAME[s]}</button>`).join('')}</div>
      ${g.progress ? `<span class="step"><button data-goal-prog="${g.id}" data-dir="-1">−</button><b>${g.progress[0]}/${g.progress[1]}</b><button data-goal-prog="${g.id}" data-dir="1">+</button></span>` : ''}
      <label class="due-in ${g.due && g.due < L.localDate() && g.status !== 'done' ? 'rd' : ''}" title="Due date"><input type="date" value="${esc(g.due ?? '')}" data-goal-due="${g.id}">${g.due ? `Due ${esc(fmt.date(g.due, { day: 'numeric', month: 'short', year: 'numeric' }))}` : '＋ Due date'}</label></div>
    ${ai ? `<p class="gd-sum">${esc(ai.summary)}</p>${ai.why ? `<p class="gd-why"><b>Why it matters</b> ${esc(ai.why)}</p>` : ''}`
      : `<p class="note">${(S.data.enrich ?? {}).running ? 'JARVIS is writing this up…' : 'No write-up yet.'} <button class="link" data-act="enrich">Write it up</button></p>`}
    ${ai?.next ? `<div class="gd-next"><div><small>NEXT STEP</small><b>${esc(ai.next)}</b></div><button class="btn sm primary" data-task-from="${esc(ai.next)}" data-due="">＋ Add to my plan</button></div>` : ''}
    ${ms.length ? `<div class="gd-sec"><div class="kicker">Milestones · ${ms.filter(m => m.done).length}/${ms.length}</div>
      ${ms.map((m, k) => `<div class="ms ${m.done ? 'done' : ''}"><button class="tick" data-ms="${g.id}:${k}">${chk(m.done)}</button><span>${esc(m.text)}</span>${m.due ? `<span class="pill ${!m.done && m.due < L.localDate() ? 'rd' : 'm'}">${esc(fmt.date(m.due, { day: 'numeric', month: 'short' }))}</span>` : '<span></span>'}</div>`).join('')}</div>` : ''}
    ${ai?.evidence?.length ? `<div class="gd-sec"><div class="kicker">What JARVIS knows</div><ul class="gd-ev">${ai.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
    ${g.note ? `<div class="gd-sec"><div class="kicker">Your note</div><p class="gd-note">${esc(g.note)}</p></div>` : ''}
    ${pr ? `<div class="gd-sec"><div class="kicker">Project</div><button class="pj-link" data-proj-jump="${pr.id}">${esc(pr.name)} · ${esc(pr.status)} ›</button></div>` : ''}
    <div class="sheet-acts"><button class="btn" data-sheet="goal:${g.id}">Edit</button><button class="btn" data-ask="${esc(`Make me a realistic plan to finish my goal "${g.title}" around my routine: weekly time, the next 3 steps with dates, and what to cut if I fall behind.`)}">Plan it with JARVIS</button><button class="btn ghost" data-ask="${esc(`Explain my goal "${g.title}" in depth: what it involves, why it matters for what I'm working towards, and what a strong result looks like.`)}">Explain</button></div>
    ${ai ? `<p class="note">Written by JARVIS ${ago(Date.parse(ai.at))} ago from your notes${S.mail.accounts.length ? ', email and Drive' : ''}${(S.data.digests ?? []).length ? ', and chats' : ''}.</p>` : ''}
  </section>`;
}
function goalsOverview() {
  const up = L.upcoming(S.life, L.localDate(), 6);
  return `<div class="stack">
    ${card('Coming up', up.length ? `<div class="rows">${up.map(g => `<button class="vrow plain" data-goal-open="${g.id}"><div><div class="t">${esc(g.title)}</div><div class="s">${esc(L.CAT_NAMES[g.cat] ?? g.cat)}</div></div>${dueChip(g)}<span></span></button>`).join('')}</div>` : '<p class="note" style="margin:0">No dated goals. Open a goal to set a due date.</p>')}
    <p class="note">${S.life.goals.length ? 'Pick a goal on the left to see what it involves, milestones, evidence and the next step.' : 'Add your first goal with the button above. Small ones count.'}</p></div>`;
}
function projectDetail(p) {
  const ai = p.ai, dg = (S.data.digests ?? []).filter(d => d.project === p.id), drive = (S.data.drive?.files ?? []).filter(f => f.name.toLowerCase().includes(p.name.toLowerCase().split(' ')[0]));
  const goals = S.life.goals.filter(g => g.project === p.id);
  const h = HEALTH[ai?.health];
  const tab = S.projTab ?? 'overview';
  const tabs = [['overview', 'Overview'], ...(dg.length || drive.length ? [['insights', 'Insights']] : []), ['next', `Next actions${p.next.length ? ` · ${p.next.length}` : ''}`]];
  const nextRow = (n, k) => { n = projNext(n); const od = n.due && n.due < L.localDate(); return `<div class="crow"><button class="tick" data-proj-done="${p.id}:${k}" title="Done">${chk(false)}</button><div><div class="t" style="font-weight:500">${esc(n.text)}</div></div>
    <label class="due-in ${od ? 'rd' : ''}" title="Set a date"><input type="date" value="${esc(n.due ?? '')}" data-next-due="${p.id}:${k}">${n.due ? esc(fmt.date(n.due, { day: 'numeric', month: 'short' })) : '＋ date'}</label></div>`; };
  let body = '';
  if (tab === 'overview') body = `${ai ? `<p class="gd-sum">${esc(ai.summary)}</p>` : `<p class="gd-sum">${esc(p.about)}</p><p class="note">${(S.data.enrich ?? {}).running ? 'JARVIS is writing this up…' : ''}</p>`}
    ${ai?.next ? `<div class="gd-next"><div><small>MOST USEFUL NEXT STEP</small><b>${esc(ai.next)}</b></div><button class="btn sm primary" data-task-from="${esc(`${p.name}: ${ai.next}`)}" data-due="">＋ Add to my plan</button></div>` : ''}
    <div class="pj-cols">${ai?.highlights?.length ? `<div><div class="kicker">Going well</div><ul class="gd-ev">${ai.highlights.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${ai?.risks?.length ? `<div><div class="kicker">Watch out</div><ul class="gd-ev risk">${ai.risks.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}</div>
    ${goals.length ? `<div class="gd-sec"><div class="kicker">Goals it counts towards</div>${goals.map(g => `<button class="pj-link" data-goal-jump="${g.id}"><span class="sdot ${g.status}"></span> ${esc(g.title)} ›</button>`).join('')}</div>` : ''}`;
  if (tab === 'insights') body = `${dg.length ? `<div class="kicker" style="margin:14px 0 4px">WhatsApp groups · last 2 weeks</div>${dg.map(digestMini).join('')}` : ''}
    ${drive.length ? `<div class="kicker" style="margin:14px 0 6px">Recently edited in Drive</div>${drive.slice(0, 6).map(f => `<a class="file" href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)} <span class="m">· ${ago(Date.parse(f.modifiedTime))} ago${f.by ? ` by ${esc(f.by)}` : ''}</span></a>`).join('')}` : ''}`;
  if (tab === 'next') body = `<div class="rows">${p.next.map(nextRow).join('') || '<p class="note" style="margin:4px 0">Nothing queued.</p>'}</div>
    <div class="addrow sm3"><input id="na-${p.id}" placeholder="Add a next action"><input type="date" id="nd-${p.id}" title="Due date (optional)"><button class="btn" data-act="addAction" data-proj="${p.id}">Add</button></div>`;
  return `<section class="card gd">
    <button class="back" data-proj-open="">‹ All projects</button>
    <div class="kicker">${esc(p.kind)}${p.url ? ` · <a class="act-link" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\//, ''))} ↗</a>` : ''}</div>
    <h2 class="gd-t">${esc(p.name)} ${h ? `<span class="pill ${h[1]}">${h[0]}</span>` : ''}</h2>
    <div class="seg" style="margin:4px 0 14px">${tabs.map(([k, l]) => `<button data-proj-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${body}
    <div class="sheet-acts"><button class="btn" data-sheet="project:${p.id}">Edit</button><button class="btn" data-ask="${esc(`How is ${p.name} really doing and what should I do about it this week? Use its numbers, group chats and next actions.`)}">Ask JARVIS</button></div>
  </section>`;
}
// Pairs of goals that look like the same thing (same test the server uses before adding one).
function duplicateGoals() {
  const STOPW = new Set(['a', 'an', 'the', 'and', 'of', 'in', 'on', 'for', 'to', 'with', 'my', 'your', 'complete', 'finish', 'start', 'do', 'get', 'add', 'goal', 'project', 'mark', 'done', '2', '4', 'one', 'two', 'four']);
  const GEN = new Set(['competition', 'course', 'school', 'team', 'work', 'plan', 'test', 'class', 'study', 'month', 'week', 'year', 'new', 'first', 'next', 'paper', 'award', 'win', 'build', 'make']);
  const w = t => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).map(x => x.replace(/(ies)$/, 'y').replace(/s$/, '')).filter(x => x.length > 2 && !STOPW.has(x)));
  const out = [], gl = S.life.goals, dismissed = new Set(S.life.notDuplicates ?? []);
  for (let i = 0; i < gl.length; i++) for (let j = i + 1; j < gl.length; j++) {
    const x = w(gl[i].title), y = w(gl[j].title), shared = [...x].filter(v => y.has(v));
    if (shared.some(v => !GEN.has(v)) && shared.length / Math.min(x.size || 1, y.size || 1) >= 0.5 && !dismissed.has(`${gl[i].id}:${gl[j].id}`)) out.push([gl[i], gl[j]]);
  }
  return out.slice(0, 3);
}

function digestMini(d) {
  return `<div class="dg-mini"><div class="dg-h"><b>${esc(d.chat)}</b><span class="m">${d.count} msgs · ${ago(d.last)} ago</span></div><p>${esc(d.summary)}</p>
    ${d.important?.length ? `<ul>${d.important.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${d.actions?.length ? `<div class="dg-acts">${d.actions.map(a => `<button class="btn sm" data-task-from="${esc(a.text)}" data-due="${esc(a.due ?? '')}">＋ ${esc(a.text)}${a.due ? ` · ${esc(fmt.date(a.due, { day: 'numeric', month: 'short' }))}` : ''}</button>`).join('')}</div>` : ''}</div>`;
}
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
const gmailLink = m => `https://mail.google.com/mail/?authuser=${encodeURIComponent(m.account)}#all/${encodeURIComponent(m.threadId)}`;
const ACCT_COLORS = ['#59b8ff', '#16ec06', '#ffde00', '#a66bff', '#ff8a00'];
const acctColor = email => ACCT_COLORS[Math.max(0, S.mail.accounts.findIndex(a => a.email === email)) % ACCT_COLORS.length];

// ---------- training pick: on the Health page and the Coach page ----------
function trainingCard() {
  const date = L.localDate(), w = S.m.days.find(x => x.date === date);
  const tp = Plan.trainingPick(S.data.routine?.parsed ?? ROUTINE0, date, { recovery: w?.recovery ?? null, sleepPerf: w?.sleep?.perf ?? null, strap: S.m.days.length > 0 });
  const gym = dayPlan(date).items.find(i => i.kind === 'gym'), tgt = I.strainTarget(w?.recovery ?? null), zc = { green: 'g', yellow: 'y', red: 'rd', unknown: 'm' }[tp.zone];
  return card('Training today', `<div class="tr-row"><div><div class="tr-session">${esc(tp.session)}</div><div class="tr-meta">${esc(tp.intensity)}${gym ? ` · ${hm(gym.start)}–${hm(gym.end)}` : ''}${w?.recovery != null ? ` · aim for strain ${tgt.lo}–${tgt.hi}` : ''}</div></div><span class="pill ${zc}">${tp.recovery != null ? `Recovery ${tp.recovery}%` : S.m.days.length ? 'Recovery pending' : 'Today'}</span></div>
    <p class="tr-why">${esc(tp.why)}${tp.extras.length ? ` Add: ${esc(tp.extras.join(', '))}.` : ''}</p>`,
    { act: `<button class="act" data-ask="${esc(`Fine-tune today's training (${tp.session}, ${tp.intensity}) for me: exercises, sets and timing. Keep it short.`)}">Fine-tune</button>` });
}
// ---------- coach side panel: today's training ----------
function coachSide() {
  const date = L.localDate(), w = S.m.days.find(x => x.date === date);
  const tp = Plan.trainingPick(S.data.routine?.parsed ?? ROUTINE0, date, { recovery: w?.recovery ?? null, sleepPerf: w?.sleep?.perf ?? null, strap: S.m.days.length > 0 });
  const plan = dayPlan(date), gym = plan.items.find(i => i.kind === 'gym'), recItems = plan.items.filter(i => i.kind === 'recovery');
  const tgt = I.strainTarget(w?.recovery ?? null), zc = { green: 'g', yellow: 'y', red: 'rd', unknown: 'm' }[tp.zone];
  return `
    ${card('Training today', `<div class="tr-head"><span class="pill ${zc}">${tp.recovery != null ? `Recovery ${tp.recovery}%` : S.m.days.length ? 'Recovery pending' : 'Today'}</span>${gym ? `<span class="pill c">${hm(gym.start)}–${hm(gym.end)}</span>` : ''}</div>
      <div class="tr-session">${esc(tp.session)}</div>
      <div class="tr-meta">${esc(tp.intensity)}${w?.recovery != null ? ` · strain target ${tgt.lo}–${tgt.hi}` : ''}</div>
      <p class="tr-why">${esc(tp.why)}</p>
      ${tp.extras.length ? `<p class="note" style="margin:8px 0 0">Add: ${tp.extras.map(esc).join(', ')}</p>` : ''}
      ${recItems.length ? `<div class="kicker" style="margin:14px 0 4px">Recovery today</div><div class="rows">${recItems.map(i => `<div class="crow ${i.done ? 'done' : ''}" data-tick="${esc(i.id)}">${chk(i.done)}<div><div class="t">${esc(i.title)}</div></div><span class="mins">${i.allDay ? '' : hm(i.start)}</span></div>`).join('')}</div>` : ''}
      <p class="note">Picked from the training days in your routine${S.m.days.length ? ' and your WHOOP recovery' : ''}.</p>`,
      { act: `<button class="act" data-ask="${esc(`Explain why today's training pick is "${tp.session}" (${tp.intensity}) given how I slept and recovered, then fine-tune it: exercises, sets, intensity and timing.`)}">Fine-tune</button>` })}
`;
}

// ---------- inbox: email + chat digests ----------
VIEWS.inbox = () => {
  const n = (S.data.digests ?? []).length;
  if (!S.data.platform?.mac) return emailView();
  const sw = `<div class="sub"><div class="seg"><button data-inbox="chats" class="${S.inboxTab === 'chats' ? 'on' : ''}">Chats & SMS${n ? ` · ${n}` : ''}</button><button data-inbox="email" class="${S.inboxTab === 'email' ? 'on' : ''}">Email</button></div></div>`;
  return sw + (S.inboxTab === 'chats' ? chatsView() : emailView());
};
function chatsView() {
  if (!S.life.settings.features?.messages) return `<div style="max-width:760px">${card('Chats are off', '<p style="margin:0 0 12px;color:var(--text2)">JARVIS can read WhatsApp (the Mac app) and Messages on this Mac, read-only, and summarise the chats you pick. Turn it on in Settings › This Mac.</p><a class="btn primary" href="#settings">Open Settings</a>')}</div>`;
  const st = S.mac.status, watch = new Set((S.life.settings?.watchChats ?? []).map(x => x.toLowerCase()));
  const need = st.whatsapp === 'needs-full-disk-access' || st.imessage === 'needs-full-disk-access';
  const dg = S.data.digests ?? [];
  const dcard = d => `<section class="card dg ${d.watched ? 'watched' : ''}"><div class="sec-h"><h3 title="${esc(d.chat)}">${esc(d.chat)}</h3><div class="sec-acts">${d.project ? `<span class="pill c">${esc(d.project)}</span>` : ''}<span class="kicker">${d.app} · ${d.count} · ${d.days ?? 3}d</span></div></div>
    <p class="dg-sum">${esc(d.summary)}</p>
    ${d.important?.length ? `<ul class="dg-imp">${d.important.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${d.actions?.length ? `<div class="dg-acts">${d.actions.map(a => `<button class="btn sm" data-task-from="${esc(a.text)}" data-due="${esc(a.due ?? '')}">＋ ${esc(a.text)}${a.due ? ` · ${esc(fmt.date(a.due, { day: 'numeric', month: 'short' }))}` : ''}</button>`).join('')}</div>` : ''}
    <div class="dg-foot"><span class="m">${d.source === 'ai' ? 'Summarised by JARVIS' : 'Quick summary (AI summary pending)'} · ${ago(d.last)} ago</span><span><button class="act" data-ask="${esc(`Explain what's going on in my "${d.chat}" chat and what, if anything, I need to do. Summary so far: ${d.summary} ${d.important?.join('; ') ?? ''}`)}">Explain</button><button class="act" data-open-chat="${esc(d.key)}">${S.openChats.has(d.key) ? 'Hide messages' : 'Show messages'}</button></span></div>
    ${S.openChats.has(d.key) ? `<div class="rows" style="margin-top:8px">${S.chatRaw?.[d.key] ? chatRows(S.chatRaw[d.key]) : '<p class="note">Loading…</p>'}</div>` : ''}</section>`;
  return `<div class="inbox chats">
    <div class="stack">
      ${card('Chats JARVIS reads', need && !S.mac.chats.length ? `<p class="note" style="margin:0 0 6px">JARVIS reads WhatsApp (Mac app) and iMessage/SMS straight from your Mac, read-only. It needs Full Disk Access:</p>${FDA_HELP}<p style="margin:10px 0 0"><button class="btn primary" data-act="macSync">Sync Mac</button></p>`
        : `<p class="note" style="margin:0 0 8px">Ticked chats, your project groups and your texts get a summary instead of the raw messages. One-to-one chats you don’t tick are never read.</p>
        <details class="watch"><summary>Choose chats (${watch.size} ticked)</summary><div class="rows">${S.mac.chats.map(c => `<div class="crow" data-watch="${esc(c.chat)}">${chk(watch.has(c.chat.toLowerCase()))}<div><div class="t" style="font-weight:500">${esc(c.chat)}</div><div class="s" style="text-transform:none">${c.app} · ${c.count} msgs · ${ago(c.last)} ago</div></div><span></span></div>`).join('') || '<p class="note">No chats from the last 3 days yet.</p>'}</div></details>
        <p style="margin:12px 0 0"><button class="btn sm" data-act="digests">Refresh summaries</button></p>`)}
    </div>
    <div class="dg-list">${(() => {
      // Chats with nothing that needs you fold into one line.
      const quiet = d => /^nothing important/i.test(d.summary ?? '') && !d.actions?.length && !d.important?.length;
      const loud = dg.filter(d => !quiet(d)), calm = dg.filter(quiet);
      return (loud.map(dcard).join('') || '<section class="card"><p class="note" style="margin:0">Nothing needs you in your chats right now.</p></section>')
        + (calm.length ? `<details class="quiet-chats"><summary>${calm.length} chat${calm.length > 1 ? 's' : ''} with nothing important: ${calm.map(d => esc(d.chat)).join(', ')}</summary>${calm.map(dcard).join('')}</details>` : '');
    })()}</div>
  </div>`;
}

function emailView() {
  const { configured, accounts, messages } = S.mail;
  if (!configured) return `<section class="card" style="margin-top:12px;max-width:760px">
    <div class="sec-h"><h3>Connect Gmail</h3><span class="kicker">One-time setup · about 10 min</span></div>
    <p style="margin:0 0 14px;color:var(--text2)">JARVIS reads your inbox with <b>read-only</b> access: it can’t send, delete or change anything. You create a free Google “OAuth app” that only you use, then paste its two keys here.</p>
    <ol class="steps">
      <li>Open <a class="act-link" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud › New project</a>, name it <b>JARVIS</b>, Create.</li>
      <li>Open <a class="act-link" href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener">Gmail API</a> and click <b>Enable</b>.</li>
      <li>Open <a class="act-link" href="https://console.cloud.google.com/auth/branding" target="_blank" rel="noopener">Google Auth Platform</a> › <b>Get started</b>: app name JARVIS, your email, Audience <b>External</b>, Create.</li>
      <li>Under <b>Audience</b>, click <b>Publish app</b> (so the sign-in doesn’t expire every 7 days). Google will call it “unverified”: that’s normal for a personal app.</li>
      <li>Under <b>Clients</b> › <b>Create client</b>: type <b>Desktop app</b>, name JARVIS, Create. Copy the <b>Client ID</b> and <b>Client secret</b> below.</li>
    </ol>
    <div class="addrow" style="grid-template-columns:1fr 1fr auto;margin-top:14px"><input id="gcId" placeholder="Client ID (…apps.googleusercontent.com)" autocomplete="off"><input id="gcSecret" placeholder="Client secret" type="password" autocomplete="off"><button class="btn primary" data-act="saveGoogle">Save</button></div>
    <p class="note" id="gcState"></p></section>`;
  const list = messages.filter(m => (S.mailFilter === 'all' || m.attention) && (!S.mailAcct || m.account === S.mailAcct));
  const unread = accounts.map(a => [a, messages.filter(m => m.account === a.email && m.unread).length]);
  return `<div class="inbox">
    <div class="stack">
      ${card('Accounts', `<div class="rows">${accounts.map(a => `<div class="vrow" style="cursor:default"><div><div class="t"><i class="adot" style="background:${acctColor(a.email)}"></i>${esc(a.email)}</div>
          <div class="s">${a.error ? `<span class="rd">${esc(a.error)}</span>` : a.syncedAt ? `Synced ${ago(Date.parse(a.syncedAt))} ago` : 'Syncing…'}</div></div>
          <span class="v" style="font-size:15px">${unread.find(([x]) => x.email === a.email)?.[1] ?? 0}</span><button class="icon-btn" data-mail-remove="${esc(a.email)}" title="Disconnect"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15"/></svg></button></div>`).join('') || '<p class="note" style="margin:0">No accounts yet.</p>'}</div>
        <p style="margin:12px 0 0;display:flex;gap:8px;flex-wrap:wrap"><a class="btn primary" href="/google/login" data-google-login>Add Google account</a><button class="btn" data-act="mailSync">${S.data.mailSyncing ? 'Syncing…' : 'Sync now'}</button></p>
        <p class="note">Add your Google accounts one by one. A school or work account may be blocked by its admin.</p>`)}
    </div>
    <section class="card"><div class="sec-h"><h3>${S.mailFilter === 'attention' ? 'Needs you' : 'Inbox · 7 days'}</h3>
        <div class="seg"><button data-mail-filter="attention" class="${S.mailFilter === 'attention' ? 'on' : ''}">Needs you</button><button data-mail-filter="all" class="${S.mailFilter === 'all' ? 'on' : ''}">All</button></div></div>
      ${accounts.length > 1 ? `<div class="chips" style="margin-bottom:10px"><button data-mail-acct="" class="${S.mailAcct ? '' : 'on'}">All accounts</button>${accounts.map(a => `<button data-mail-acct="${esc(a.email)}" class="${S.mailAcct === a.email ? 'on' : ''}">${esc(a.email.split('@')[0])}</button>`).join('')}</div>` : ''}
      <div class="rows">${list.slice(0, 80).map(m => `<div class="mrow ${m.unread ? 'unread' : ''}"><i class="adot" style="background:${acctColor(m.account)}"></i>
        <div class="mbody"><div class="mtop"><b>${esc(m.fromName)}</b><span>${ago(m.date)}</span></div><div class="msub">${esc(m.subject)}</div><div class="msn">${esc(m.snippet)}</div></div>
        <div class="mact"><a class="btn" href="${gmailLink(m)}" target="_blank" rel="noopener">Open</a><button class="btn" data-ask="${esc(`Help me deal with this email in ${m.account} from ${m.fromName} <${m.from}>, subject "${m.subject}". Preview: ${m.snippet}. Tell me if it needs a reply, and draft one if so.`)}">Ask JARVIS</button></div></div>`).join('')
        || `<p class="note">${accounts.length ? (S.mailFilter === 'attention' ? 'Nothing from real people waiting on you. Inbox zero.' : 'No email in the last 7 days.') : 'Add an account to see mail here.'}</p>`}</div>
    </section></div>`;
}

const when = ms => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dueLabel = ms => { const d = Math.floor((ms - Date.now()) / 3600_000); return d < 0 ? (d > -24 ? `${-d}h overdue` : `${Math.round(-d / 24)}d overdue`) : d < 24 ? `in ${d}h` : `in ${Math.round(d / 24)}d`; };
const FDA_HELP = `<ol class="steps"><li>Open <b>System Settings › Privacy &amp; Security › Full Disk Access</b>.</li><li>Click <b>+</b>, press <b>⌘⇧G</b>, go to the <code>mac</code> folder inside your JARVIS folder and choose <b>JARVIS Helper</b>.</li><li>Turn it on, then press <b>Sync</b>.</li></ol>`;

function chatRows(list) {
  return list.map(m => `<div class="mrow"><i class="adot" style="background:${m.app === 'WhatsApp' ? '#25d366' : '#59b8ff'}"></i>
    <div class="mbody"><div class="mtop"><b>${esc(m.chat)}</b><span>${ago(m.at)}</span></div><div class="msn" style="-webkit-line-clamp:3;color:var(--text2)">${m.me ? '<span class="m">You: </span>' : m.from && m.from !== m.chat ? `<span class="m">${esc(m.from)}: </span>` : ''}${esc(m.text)}</div></div>
    <div class="mact"><button class="btn" data-ask="${esc(`This ${m.app} message in "${m.chat}" from ${m.me ? 'me' : m.from}: "${m.text.slice(0, 400)}". What do I need to do about it?`)}">Ask JARVIS</button></div></div>`).join('');
}

const EV_TONE = { exam: 'rd', closed: 'g', break: 'g', ptm: 'y', event: 'c', term: 'm', half: 'y' };
const kb = n => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
VIEWS.files = () => {
  const list = S.data.files ?? [], q = (S.fileQ ?? '').toLowerCase();
  const shown = list.filter(f => !q || f.name.toLowerCase().includes(q) || (f.preview ?? '').toLowerCase().includes(q));
  return `<section class="card drop-zone"><div class="dz"><span class="dz-i">⇪</span><div><b>Drop any file here</b><p class="note" style="margin:2px 0 0">PDFs, Word, Excel, PowerPoint, text, code, pictures, audio, video… up to 50 MB each. JARVIS reads what it can and can answer questions about them.</p></div><button class="btn primary" data-act="libAdd">Add files</button></div></section>
    ${list.length ? `<div class="files-bar"><input id="fileQ" placeholder="Search your files" value="${esc(S.fileQ ?? '')}" autocomplete="off"><span class="m">${list.length} file${list.length > 1 ? 's' : ''}</span></div>
    <div class="file-list">${shown.map(f => `<div class="file-row"><span class="fi">${f.kind === 'image' ? '🖼' : FILE_ICON[f.kind] ?? '📎'}</span>
      <div class="fm"><a href="/files/${f.id}" target="_blank" rel="noopener" class="fn">${esc(f.name)}</a><span class="m">${esc(f.kind)} · ${kb(f.size)} · ${esc(new Date(f.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}${f.chars ? ` · ${f.chars.toLocaleString()} characters read` : f.kind === 'image' ? '' : ' · contents not readable'}</span>${f.preview ? `<span class="fp">${esc(f.preview)}</span>` : ''}</div>
      <span class="mini-acts"><button class="btn sm" data-ask="${esc(`Look at my file "${f.name}" and give me a short summary of what's in it and anything I should do about it.`)}">Ask JARVIS</button><a class="btn sm ghost" href="/files/${f.id}" target="_blank" rel="noopener">Open</a><button class="icon-btn" data-file-del="${f.id}" title="Delete">✕</button></span></div>`).join('') || '<p class="note">No files match.</p>'}</div>`
      : '<p class="note" style="text-align:center;margin-top:24px">No files yet. Drop some above, or attach them in a chat with JARVIS.</p>'}`;
};
VIEWS.school = () => {
  const student = S.life.person.kind === 'student', cv = S.canvas, now = Date.now(), today = L.localDate();
  const open = (cv.tasks ?? []).filter(x => !x.done && x.due), overdue = open.filter(x => Date.parse(x.due) < now), soon = open.filter(x => Date.parse(x.due) >= now);
  const ev = S.mac.calendar.filter(e => Date.parse(e.end) > now).slice(0, 12);
  const cal = S.data.schoolCal ?? { events: [], terms: [] };
  const term = cal.terms.find(t => today >= t.start && today <= t.end);
  const upcoming = cal.events.filter(e => (e.end ?? e.start) >= today).slice(0, 14);
  const classDigests = (S.data.digests ?? []).filter(d => d.watched);
  const task = x => `<div class="mrow"><i class="adot" style="background:${x.missing || Date.parse(x.due) < now ? 'var(--red)' : Date.parse(x.due) - now < 2 * 86400_000 ? 'var(--yellow)' : 'var(--cyan)'}"></i>
    <div class="mbody"><div class="mtop"><b>${esc(x.title)}</b><span class="${Date.parse(x.due) < now ? 'rd' : ''}">${dueLabel(Date.parse(x.due))}</span></div><div class="msn">${esc(x.course)} · ${esc(x.type)} · due ${esc(when(Date.parse(x.due)))}${x.points ? ` · ${x.points} pts` : ''}${x.missing ? ' · <b class="rd">missing</b>' : ''}</div></div>
    <div class="mact">${x.url ? `<a class="btn sm" href="${esc(x.url)}" target="_blank" rel="noopener">Open</a>` : ''}<button class="btn sm" data-ask="${esc(`Plan how I'll finish "${x.title}" for ${x.course}, due ${when(Date.parse(x.due))}, around my routine.`)}">Plan it</button></div></div>`;
  const canvasCard = cv.configured ? card(`Canvas${cv.domain ? ` · ${esc(cv.domain)}` : ''}`, `${cv.error ? `<p class="note rd" style="margin:0 0 8px">${esc(cv.error)}</p>` : ''}
      ${overdue.length ? `<div class="kicker" style="margin-bottom:4px">Overdue or missing</div><div class="rows">${overdue.map(task).join('')}</div>` : ''}
      <div class="kicker" style="margin:${overdue.length ? '14px' : '0'} 0 4px">Coming up</div><div class="rows">${soon.slice(0, 20).map(task).join('') || '<p class="note">Nothing due in the next 45 days.</p>'}</div>`,
      { act: `<span class="kicker">${open.length} open</span>` })
    : card('Connect Canvas', `<ol class="steps"><li>Log in to Canvas on the web and open <b>Account › Settings</b>.</li><li>Under <b>Approved integrations</b>, click <b>+ New access token</b>, purpose “JARVIS”, Generate.</li><li>Copy the token and your Canvas address (the part before <code>/courses</code>, e.g. <code>school.instructure.com</code>).</li></ol>
      <div class="addrow" style="grid-template-columns:1fr 1fr auto;margin-top:12px"><input id="cvDomain" placeholder="school.instructure.com"><input id="cvToken" type="password" placeholder="Access token" autocomplete="off"><button class="btn primary" data-act="saveCanvas">Connect</button></div><p class="note" id="cvState">Read-only: JARVIS sees assignments, due dates and whether you’ve submitted. Due work lands in your Today plan automatically.</p>`);
  const tt = [1, 2, 3, 4, 5, 6, 0].map(d => [d, (S.life.lessons ?? []).filter(t => t.days.includes(d))]);
  return `<div class="cols" style="margin-top:12px">
    <div class="stack">
      ${card(student ? 'School dates' : 'Dates', `<p style="margin:-4px 0 10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-sheet="schoolcal">Edit dates</button>${S.life.settings.features?.calendar ? '<button class="btn sm ghost" data-sheet="event:new">＋ Calendar event</button>' : ''}</p><p class="note" style="margin:-4px 0 10px">${term ? `${esc(term.name)}: ${esc(fmt.date(term.start, { day: 'numeric', month: 'short' }))} – ${esc(fmt.date(term.end, { day: 'numeric', month: 'short', year: 'numeric' }))}. ` : ''}${cal.events.length ? '' : `No dates yet. Add ${student ? 'exams, holidays and deadlines' : 'days off and deadlines'}, or send JARVIS a photo or PDF of your calendar and ask it to add them.`}</p>
        <div class="rows">${upcoming.map(e => { const n = L.daysBetween(today, e.start); return `<div class="vrow" style="cursor:default"><div><div class="t">${esc(e.title)}</div><div class="s">${esc(fmt.date(e.start, { weekday: 'short', day: 'numeric', month: 'short' }))}${e.end ? ` – ${esc(fmt.date(e.end, { weekday: 'short', day: 'numeric', month: 'short' }))}` : ''}</div></div><span class="pill ${EV_TONE[e.type] ?? 'm'}">${n <= 0 ? 'now' : n === 1 ? 'tomorrow' : `${n}d`}</span><span></span></div>`; }).join('')}</div>`, { act: `<span class="kicker">${cal.events.length} dates</span>` })}
      ${card(student ? 'Classes outside school' : 'Classes', `<table class="t">${tt.filter(([, l]) => l.length).map(([d, l]) => `<tr><td>${L.DAY_NAMES[d]}</td><td>${l.map(t => `<b>${esc(t.start)}</b> ${esc(t.name)} <span class="m">· ${t.mins} min</span>`).join('<br>')}</td></tr>`).join('') || '<tr><td class="m">Anything at a fixed time each week, like guitar or a course.</td></tr>'}</table>`,
        { act: '<button class="act" data-sheet="classes">Edit</button>' })}
    </div>
    <div class="stack">
      ${student || cv.configured ? canvasCard : ''}
      ${classDigests.length ? card('Chats you follow', classDigests.map(digestMini).join(''), { act: '<a class="act" href="#inbox">All chats ›</a>' }) : ''}
      ${ev.length ? card('Calendar', `<div class="rows">${ev.map(e => `<div class="vrow" style="cursor:default"><div><div class="t">${esc(e.title)}</div><div class="s">${e.allDay ? 'All day' : `${new Date(e.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}–${new Date(e.end).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`} · ${esc(e.calendar)}${e.location ? ` · ${esc(e.location)}` : ''}</div></div><span class="kicker">${esc(new Date(e.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }))}</span><span></span></div>`).join('')}</div>`) : ''}
    </div></div>`;
};

// ---------- Body › Activities, WHOOP style: the week at a glance, then one card per activity ----------
function allActivities() {
  const whoop = S.m.workouts.map(w => ({ ...w, src: 'whoop', key: `w:${w.id}` }));
  const strava = (S.strava.activities ?? []).map(a => ({ src: 'strava', key: `s:${a.id}`, id: a.id, sport: a.type, name: a.name, date: (a.start ?? '').slice(0, 10), startMin: a.start ? new Date(a.start).getHours() * 60 + new Date(a.start).getMinutes() : null,
    duration: (a.moving ?? 0) * 1000, distance: a.distance, avgHr: a.avgHr ?? null, maxHr: a.maxHr ?? null, kcal: a.kcal ?? null, strain: null, zones: null }));
  return [...whoop, ...strava].sort((a, b) => `${b.date}${String(b.startMin ?? 0).padStart(4, '0')}`.localeCompare(`${a.date}${String(a.startMin ?? 0).padStart(4, '0')}`));
}
const SPORT_ICON = s => /run/i.test(s) ? '🏃' : /cycl|bik|ride/i.test(s) ? '🚴' : /swim/i.test(s) ? '🏊' : /cricket/i.test(s) ? '🏏' : /football|soccer/i.test(s) ? '⚽' : /walk|hik/i.test(s) ? '🚶' : /yoga|stretch|mobil/i.test(s) ? '🧘' : /tennis|badminton|squash/i.test(s) ? '🏸' : /weight|strength|functional|power|hiit|crossfit/i.test(s) ? '🏋️' : '⚡';
function activityCard(a) {
  const zones = a.zones && a.zones.some(Boolean) ? `<div class="zbar">${a.zones.map((v, k) => v ? `<span style="flex:${v};background:${ZONE_COLORS[k]}"></span>` : '').join('')}</div>` : '';
  return `<button class="act-card" data-sheet="activity:${esc(a.key)}">
    <div class="ac-ring">${a.strain != null ? ring({ value: a.strain, max: 21, color: 'var(--strain)', display: a.strain.toFixed(1), size: 58, stroke: 4.5, label: 'Strain' }) : `<span class="ac-emoji">${SPORT_ICON(a.sport)}</span>`}</div>
    <div class="ac-main"><div class="ac-t">${esc(a.name ?? fmt.sport(a.sport))}${a.src === 'strava' ? ' <span class="tag strava">STRAVA</span>' : ''}</div>
      <div class="ac-s">${a.startMin != null ? `${fmt.clock(a.startMin)} – ${fmt.clock(a.startMin + a.duration / 60000)}` : ''}</div>${zones}</div>
    <div class="ac-stats"><div><b>${fmt.hm(a.duration)}</b><small>TIME</small></div><div><b>${a.kcal != null ? fmt.int(a.kcal) : a.distance ? (a.distance / 1000).toFixed(1) : '—'}</b><small>${a.kcal != null ? 'KCAL' : a.distance ? 'KM' : 'KCAL'}</small></div><div><b>${a.avgHr ? Math.round(a.avgHr) : '—'}</b><small>AVG HR</small></div></div></button>`;
}
MORE.activities = () => {
  const all = allActivities();
  const end = new Date(`${L.localDate()}T12:00:00Z`); end.setUTCDate(end.getUTCDate() - ((end.getUTCDay() + 6) % 7) + 6 - S.actWeek * 7);
  const week = Array.from({ length: 7 }, (_, k) => { const x = new Date(end); x.setUTCDate(end.getUTCDate() - 6 + k); return x.toISOString().slice(0, 10); });
  const inWeek = all.filter(a => a.date >= week[0] && a.date <= week[6]);
  const dayStrain = week.map(ds => S.m.days.find(x => x.date === ds)?.strain ?? null);
  const tot = { n: inWeek.length, time: inWeek.reduce((s, a) => s + a.duration, 0), kcal: inWeek.reduce((s, a) => s + (a.kcal ?? 0), 0), strain: I.mean(inWeek.map(a => a.strain).filter(v => v != null)) };
  const zones = I.zoneTotals(inWeek.filter(a => a.zones));
  const chart = barChart({ labels: week.map(ds => fmt.date(ds, { weekday: 'short' }).slice(0, 2).toUpperCase()), yMax: 21, height: 150, every: 1,
    items: dayStrain.map((v, k) => ({ value: v, color: 'var(--strain)', tip: `${fmt.date(week[k])}\nDay strain ${fmt.n1(v)}\n${all.filter(a => a.date === week[k]).map(a => fmt.sport(a.sport)).join(', ') || 'No activities'}` })) });
  const byDay = [...new Set(all.slice(0, 40).map(a => a.date))].map(ds => [ds, all.filter(a => a.date === ds)]);
  const sports = I.sportStats(S.m.workouts.filter(w => w.date >= addDays(L.localDate(), -30)));
  return `<div class="cols act-top">
    <section class="card"><div class="sec-h"><h3>${S.actWeek === 0 ? 'This week' : `${fmt.date(week[0], { day: 'numeric', month: 'short' })} – ${fmt.date(week[6], { day: 'numeric', month: 'short' })}`}</h3>
      <div class="seg sm"><button data-act-week="1" aria-label="Previous week">‹</button><button data-act-week="-1" ${S.actWeek === 0 ? 'disabled' : ''} aria-label="Next week">›</button></div></div>
      <div class="wk-stats"><div><b>${tot.n}</b><small>ACTIVITIES</small></div><div><b>${fmt.hm(tot.time)}</b><small>TIME</small></div><div><b>${fmt.int(tot.kcal)}</b><small>KCAL</small></div><div><b>${fmt.n1(tot.strain)}</b><small>AVG STRAIN</small></div></div>
      <div class="kicker" style="margin:12px 0 4px">Day strain</div>${chart}
      ${zones.some(Boolean) ? `<div class="kicker" style="margin:12px 0 6px">Heart-rate zones this week</div>${stackBar(zones.map((v, k) => ({ value: v, color: ZONE_COLORS[k], label: `Zone ${k} · ${fmt.hm(v)}` })), { height: 10 })}${legend(zones.map((v, k) => [ZONE_COLORS[k], `Z${k} ${fmt.hm(v)}`]).filter((_, k) => zones[k]))}` : ''}</section>
    ${card('Last 30 days by sport', sports.length ? `<div class="rows">${sports.slice(0, 6).map(s => `<div class="vrow" style="cursor:default"><div><div class="t">${SPORT_ICON(s.sport)} ${esc(fmt.sport(s.sport))}</div><div class="s">${s.n} session${s.n > 1 ? 's' : ''} · ${fmt.hm(s.time)}</div></div><div class="v">${fmt.n1(s.avgStrain)}<small style="display:block;font:600 10px var(--num);color:var(--muted)">AVG STRAIN</small></div><span></span></div>`).join('')}</div>${sports.length > 6 ? `<p class="note">+ ${sports.length - 6} more sports</p>` : ''}` : '<p class="note">No WHOOP activities in the last 30 days.</p>')}
  </div>
  <div class="act-days">${byDay.map(([ds, list]) => `<div class="act-day"><div class="kicker">${esc(fmt.date(ds, { weekday: 'long', day: 'numeric', month: 'short' }))}</div>${list.map(activityCard).join('')}</div>`).join('') || '<p class="note">No activities yet.</p>'}</div>`;
};

function phoneCards() {
  const ph = S.phone, st = S.strava, days = Object.entries(S.health).sort().reverse();
  return `<div class="cols" style="margin-top:20px">
    ${card('Phone', `${ph.hasPin ? '<p style="margin:0 0 10px;color:var(--text2)">PIN is set. Change it here (this signs out every phone):</p>' : '<p style="margin:0 0 10px;color:var(--text2)">Set a PIN first. Your phone asks for it the first time it opens JARVIS.</p>'}
      <div class="addrow sm"><input id="pinIn" type="password" inputmode="numeric" placeholder="4–8 digit PIN"><button class="btn primary" data-act="setPin">${ph.hasPin ? 'Change PIN' : 'Set PIN'}</button></div><p class="note" id="pinState"></p>
      <div class="kicker" style="margin:14px 0 6px">Open JARVIS on your phone</div>
      <ol class="steps"><li>Install <b>Tailscale</b> on this computer and on your phone (free) and sign in to both with the same account.</li>
        <li>In a terminal here, run <code>tailscale serve --bg ${location.port || 7777}</code> (Mac App Store version: <code>/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg ${location.port || 7777}</code>). It prints your private address, like <code>https://my-laptop.tailnet-name.ts.net</code>.</li>
        <li>Open that address on your phone, enter your PIN, then add it to your home screen.</li></ol>
      <p class="note">Only your own devices on Tailscale can reach it. JARVIS has to be running here, so keep this computer awake.</p>`)}
    <div class="stack">
      ${card('Apple Health', `${days.length ? `<p style="margin:0 0 10px;color:var(--text2)">Last received ${esc(days[0][0])}: ${Object.entries(days[0][1]).filter(([k]) => k !== 'at').map(([k, v]) => `${esc(k)} ${Math.round(v * 10) / 10}`).join(', ')}.</p>` : ''}
        <p style="margin:0 0 8px;color:var(--text2)">Apple Health lives only on your iPhone, so a Shortcut sends it here each evening.</p>
        <ol class="steps"><li>Shortcuts › <b>Automation</b> › New › <b>Time of Day</b> 21:30, Daily, <b>Run Immediately</b>.</li>
          <li>Add <b>Find Health Samples</b> (Steps, today) › <b>Calculate Statistics</b> (Sum). Repeat for Active Energy, Exercise Minutes, Walking + Running Distance, Mindful Minutes; and Weight (latest).</li>
          <li>Add <b>Dictionary</b> with keys <code>steps</code>, <code>activeEnergy</code>, <code>exerciseMinutes</code>, <code>distanceKm</code>, <code>mindfulMinutes</code>, <code>weightKg</code> set to those results.</li>
          <li>Add <b>Get Contents of URL</b>: <code>https://&lt;your-tailscale-address&gt;/api/ingest/health</code>, Method <b>POST</b>, Header <code>X-JARVIS-Key</code> = <code>${esc(ph.ingestKey ?? '(open Settings on the computer JARVIS runs on)')}</code>, Request Body <b>JSON</b> = the Dictionary.</li></ol>`)}
      ${card('Strava', st.connected ? `<p style="margin:0;color:var(--text2)">Connected${st.athlete ? ` as <b>${esc(st.athlete)}</b>` : ''}. ${st.activities?.length ?? 0} activities in the last 60 days.${st.error ? ` <span class="rd">${esc(st.error)}</span>` : ''}</p><p style="margin:12px 0 0"><button class="btn" data-act="stravaRemove">Disconnect</button></p>`
        : st.configured ? `<p style="margin:0 0 12px;color:var(--text2)">App saved. Now approve access:</p><a class="btn primary" href="/strava/login">Connect Strava</a>`
        : `<ol class="steps"><li>Go to <a class="act-link" href="https://www.strava.com/settings/api" target="_blank" rel="noopener">strava.com/settings/api</a> and create an app (name JARVIS, website <code>http://127.0.0.1</code>, <b>Authorization Callback Domain</b> <code>127.0.0.1</code>).</li><li>Paste its Client ID and Client Secret:</li></ol>
          <div class="addrow" style="grid-template-columns:1fr 1fr auto"><input id="svId" placeholder="Client ID"><input id="svSecret" type="password" placeholder="Client Secret" autocomplete="off"><button class="btn primary" data-act="saveStrava">Save</button></div><p class="note" id="svState"></p>`)}
    </div></div>`;
}

// ---------- command-center HUD: clock + particle orb ----------
let hudRaf = null, hudClock = null;
function startHud() {
  cancelAnimationFrame(hudRaf); clearInterval(hudClock);
  const tick = () => { const el = $('#hudClock'); if (!el) { clearInterval(hudClock); return; } const n = new Date(); el.textContent = `${n.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · ${n.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
  tick(); hudClock = setInterval(tick, 1000);
  const cv = $('#hudOrb'); if (!cv) return;
  const size = cv.clientWidth || 320, dpr = devicePixelRatio || 1, ctx = cv.getContext('2d');
  cv.width = size * dpr; cv.height = size * dpr; ctx.scale(dpr, dpr);
  const N = 1100, pts = Array.from({ length: N }, (_, k) => { const y = 1 - (k / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = k * 2.399963; return [Math.cos(th) * r, y, Math.sin(th) * r]; });
  const rec = S.m.days.length ? day().recovery : null;
  // Jade orb, tinted by recovery: pink-red when low, amber in the middle.
  const col = rec == null ? '47,227,194' : rec < 34 ? '255,84,112' : rec < 67 ? '255,200,87' : '47,227,194';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let a = 0;
  const draw = () => {
    if (!cv.isConnected) return;
    const c = size / 2, R = size * 0.34;
    ctx.clearRect(0, 0, size, size);
    const g = ctx.createRadialGradient(c, c, 0, c, c, R * 1.25);
    g.addColorStop(0, `rgba(${col},.55)`); g.addColorStop(0.45, `rgba(${col},.12)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c, c, R * 1.25, 0, 7); ctx.fill();
    a += 0.0045;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(0.42), sb = Math.sin(0.42);
    ctx.fillStyle = `rgb(${col})`;
    for (const [x, y, z] of pts) {
      const x1 = x * ca - z * sa, z1 = x * sa + z * ca, y1 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
      ctx.globalAlpha = 0.12 + 0.8 * ((z2 + 1) / 2);
      const s = 0.8 + 1.1 * ((z2 + 1) / 2);
      ctx.fillRect(c + x1 * R, c + y1 * R, s, s);
    }
    ctx.globalAlpha = 1;
    if (!still) hudRaf = requestAnimationFrame(draw);
  };
  draw();
}

// ---------- home blocks ----------
function activityRow(w) {
  return `<div class="drow" data-sheet="strain"><div class="ic">${ring({ value: w.strain, max: 21, color: 'var(--strain)', display: w.strain != null ? w.strain.toFixed(1) : '–', size: 44, stroke: 3.5, label: 'Strain' })}</div>
    <div><div class="t">${esc(fmt.sport(w.sport))}</div><div class="s">${fmt.clock(w.startMin)} · ${fmt.hm(w.duration)}${w.avgHr ? ` · ${w.avgHr} bpm avg` : ''}</div></div>
    <div class="v">${w.kcal != null ? `${fmt.int(w.kcal)}<small>KCAL</small>` : '<small>NOT SCORED</small>'}</div></div>`;
}

function planBlock() {
  const d = day();
  const dt = new Date(`${d.date}T12:00:00Z`);
  const monday = new Date(dt); monday.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  const dates = Array.from({ length: 7 }, (_, k) => { const x = new Date(monday); x.setUTCDate(monday.getUTCDate() + k); return x.toISOString().slice(0, 10); });
  const byDate = new Map(S.m.days.map(x => [x.date, x]));
  const pips = test => dates.map(ds => {
    const x = byDate.get(ds);
    if (!x || ds > d.date) return `<i title="${ds}"></i>`;
    const r = test(x);
    return `<i class="${r == null ? '' : r ? 'on' : x.live ? '' : 'miss'}${ds === d.date ? ' today' : ''}" title="${ds}"></i>`;
  }).join('');
  const sleepHits = dates.filter(ds => { const x = byDate.get(ds); return x && ds <= d.date && x.sleep?.asleep >= P.plan.sleepH * H; }).length;
  const stepHits = dates.filter(ds => { const x = byDate.get(ds); return x && ds <= d.date && x.steps >= P.plan.steps; }).length;
  const wkCount = dates.reduce((a, ds) => { const x = byDate.get(ds); return a + (x && ds <= d.date ? x.workouts.filter(w => w.strain != null && w.duration >= 15 * 60_000).length : 0); }, 0);
  const wkPips = Array.from({ length: Math.max(P.plan.workouts, 1) }, (_, k) => `<i class="${k < wkCount ? 'on' : ''}"></i>`).join('');
  return `<div class="plan-row"><div class="plan-top"><b>Sleep ${P.plan.sleepH} h+</b><span>${sleepHits}<span class="m">/7</span></span></div><div class="pips">${pips(x => x.sleep?.asleep == null ? null : x.sleep.asleep >= P.plan.sleepH * H)}</div></div>
    <div class="plan-row"><div class="plan-top"><b>${fmt.int(P.plan.steps)} steps</b><span>${stepHits}<span class="m">/7</span></span></div><div class="pips">${pips(x => x.steps == null ? null : x.steps >= P.plan.steps)}</div></div>
    <div class="plan-row"><div class="plan-top"><b>Workouts</b><span>${wkCount}<span class="m">/${P.plan.workouts}</span></span></div><div class="pips" style="grid-template-columns:repeat(${Math.max(P.plan.workouts, 1)},1fr)">${wkPips}</div></div>`;
}

// ---------- My Dashboard tiles: tap to open a trend; one clear Customise sheet ----------
function tilesBlock() {
  return `<div class="tiles">${P.tiles.map(k => {
    const M = METRICS[k], d = day(), v = M.get(d), b = I.baseline(S.m.days, S.i, k);
    const diff = v != null && b ? v - b.mean : null, partial = d.live && CUMULATIVE.has(k), g = partial ? null : goodDir(k, diff);
    return `<button class="tile" data-sheet="trend:${k}"><span class="k">${esc(M.label.replace(' (est.)', ''))}</span><span class="v">${split(k, v)}</span>
      <span class="d">${b ? `${diff == null || partial || Math.abs(diff) < 1e-9 ? '' : `<span class="${g == null ? '' : g ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'}</span> `}${M.fmt(b.mean)} ${partial ? 'full-day avg' : '30d avg'}` : 'learning'}</span></button>`;
  }).join('')}</div>`;
}

function healthSnapshot() {
  const hm = I.healthMonitor(S.m, S.i), known = hm.filter(h => h.b && h.value != null);
  const ok = known.filter(h => !h.concern).length, concern = hm.filter(h => h.concern);
  return `<section class="card"><div class="sec-h"><h3>Health</h3><a class="act" data-more="health">Open${ICON.arrow}</a></div>
    <div class="rows">
      <a class="drow" data-more="health"><div class="ic"><span class="big" style="font-size:17px">${known.length ? `${ok}/${known.length}` : '–'}</span></div><div><div class="t">Health Monitor</div><div class="s">${concern.length ? `${concern.map(h => h.label).join(', ')} outside range` : known.length ? 'All vitals within your range' : 'Learning your ranges'}</div></div><span class="st ${concern.length ? 'bad' : 'ok'}">${concern.length ? '' : ICON.check}</span></a>
      <div class="drow" data-sheet="breathwork"><div class="ic"><span class="orb sm"></span></div><div><div class="t">Breathwork</div><div class="s">Guided breathing to bring your heart rate down</div></div><span class="m">${ICON.arrow.replace('<svg', '<svg style="width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2"')}</span></div>
    </div></section>`;
}

// ---------- sheets ----------
const SHEETS = {
  sleep() {
    const d = day(), s = d.sleep;
    if (!s) return '<div class="sh-head"><h2>Sleep</h2><p>No sleep recorded for this day.</p></div>';
    const plan = S.i === last() ? I.sleepPlanner(S.m, S.i) : null;
    const w = win(14);
    const chart = barChart({
      labels: w.map(short), yFmt: v => `${Math.round(v)}h`, height: 200, every: 2,
      items: w.map(x => ({
        stack: x.sleep?.scored ? [{ value: x.sleep.light / H, color: 'var(--light)' }, { value: x.sleep.sws / H, color: 'var(--sws)' }, { value: x.sleep.rem / H, color: 'var(--rem)' }] : [],
        mark: x.sleep?.need != null ? x.sleep.need / H : null,
        tip: x.sleep?.scored ? `${fmt.date(x.date)}\n${fmt.hm(x.sleep.asleep)} of ${fmt.hm(x.sleep.need)} needed · ${fmt.pct(x.sleep.perf)}` : fmt.date(x.date),
      })),
    });
    return `<div class="sh-head">${ring({ value: s.perf, color: 'var(--sleep)', display: s.perf ?? '—', unit: s.perf != null ? '%' : '', label: 'Sleep performance', size: 170 })}<h2>Sleep</h2>
        <p>You slept <b>${fmt.hm(s.asleep)}</b> of the <b>${fmt.hm(s.need)}</b> you needed, from ${fmt.clock(s.bedMin)} to ${fmt.clock(s.wakeMin)}.</p></div>
      <div class="sh-sec"><span class="kicker">Stages</span>${stackBar([{ value: s.awake, color: 'var(--awake)', label: `Awake ${fmt.hm(s.awake)}` }, { value: s.light, color: 'var(--light)', label: `Light ${fmt.hm(s.light)}` }, { value: s.sws, color: 'var(--sws)', label: `Deep ${fmt.hm(s.sws)}` }, { value: s.rem, color: 'var(--rem)', label: `REM ${fmt.hm(s.rem)}` }], { height: 12 })}
        ${legend([['var(--awake)', `Awake ${fmt.hm(s.awake)}`], ['var(--light)', `Light ${fmt.hm(s.light)}`], ['var(--sws)', `Deep ${fmt.hm(s.sws)}`], ['var(--rem)', `REM ${fmt.hm(s.rem)}`]])}</div>
      ${plan ? `<div class="sh-sec"><span class="kicker">Sleep planner · to wake at ${fmt.clock(plan.wake)}</span><div class="plan3">${plan.options.map(o => `<div><div class="n">${o.name}</div><div class="t">${fmt.clock(o.bed)}</div><div class="s">${fmt.hm(o.sleep)} sleep</div></div>`).join('')}</div></div>` : ''}
      <div class="sh-sec"><span class="kicker">Vs your 30-day average</span>${['sleepHours', 'restorative', 'sleepEff', 'sleepCons', 'resp'].map(k => cmpRow(k)).join('')}</div>
      <div class="sh-sec"><span class="kicker">Last 14 nights · line shows sleep needed</span>${chart}</div>`;
  },

  recovery() {
    const d = day(), tgt = I.strainTarget(d.recovery), w = win(30);
    const chart = barChart({ labels: w.map(short), yMax: 100, yFmt: v => `${Math.round(v)}%`, height: 200, every: 3,
      items: w.map(x => ({ value: x.recovery, color: zoneColor(x.recovery), tip: `${fmt.date(x.date)}\nRecovery ${fmt.pct(x.recovery)}` })) });
    return `<div class="sh-head">${ring({ value: d.recovery, color: zoneColor(d.recovery), display: d.recovery ?? '—', unit: d.recovery != null ? '%' : '', label: 'Recovery', size: 170 })}<h2>Recovery</h2>
        <p>${esc(tgt.text)}${d.calibrating ? ' WHOOP is still calibrating to you.' : ''}</p></div>
      <div class="sh-sec"><span class="kicker">What drove it · vs your 30-day average</span>${['hrv', 'rhr', 'resp', 'sleepPerf'].map(k => cmpRow(k)).join('')}</div>
      <div class="sh-sec"><span class="kicker">Last 30 days</span>${chart}</div>`;
  },

  strain() {
    const d = day(), tgt = I.strainTarget(d.recovery), w = win(30);
    const pos = v => `${(Math.min(21, Math.max(0, v)) / 21) * 100}%`;
    const zones = I.zoneTotals(d.workouts);
    const chart = barChart({ labels: w.map(short), yMax: 21, height: 200, every: 3,
      items: w.map(x => ({ value: x.strain, color: 'var(--strain)', tip: `${fmt.date(x.date)}\nStrain ${fmt.n1(x.strain)}` })) });
    return `<div class="sh-head">${ring({ value: d.strain, max: 21, color: 'var(--strain)', display: d.strain != null ? d.strain.toFixed(1) : '—', label: 'Strain', size: 170 })}<h2>Strain</h2>
        <p><b>${esc(tgt.label)}.</b> ${esc(tgt.text)}</p></div>
      <div class="sh-sec"><span class="kicker">Today’s target ${tgt.lo}–${tgt.hi}</span>
        <div class="gauge"><div class="tgt" style="left:${pos(tgt.lo)};width:calc(${pos(tgt.hi)} - ${pos(tgt.lo)})"></div>${d.strain != null ? `<div class="now" style="left:${pos(d.strain)}" data-v="${d.strain.toFixed(1)}"></div>` : ''}</div>
        <div class="gauge-scale"><span>0</span><span>7</span><span>14</span><span>21</span></div></div>
      ${d.workouts.length ? `<div class="sh-sec"><span class="kicker">Activities</span><div class="rows">${d.workouts.map(activityRow).join('').replaceAll('data-sheet="strain"', '')}</div>
        ${zones.some(Boolean) ? `<div style="margin-top:12px">${stackBar(zones.map((v, k) => ({ value: v, color: ZONE_COLORS[k], label: `Zone ${k} · ${fmt.hm(v)}` })), { height: 10 })}${legend(zones.map((v, k) => [ZONE_COLORS[k], `Z${k} ${fmt.hm(v)}`]).filter((_, k) => zones[k]))}</div>` : ''}</div>` : ''}
      <div class="sh-sec"><span class="kicker">Vs your 30-day average</span>${['kcal', 'steps', 'avgHr'].map(k => cmpRow(k)).join('')}</div>
      <div class="sh-sec"><span class="kicker">Last 30 days</span>${chart}</div>`;
  },

  breathwork() {
    return `<div class="sh-head"><h2>Breathwork</h2><p>Slow breathing lowers your heart rate and calms your nervous system.</p></div>
      <div class="breath"><div class="seg" id="bPattern">${Object.entries(BREATH).map(([k, b]) => `<button data-breath="${k}" class="${S.breath === k ? 'on' : ''}">${b.name}</button>`).join('')}</div>
        <div class="bcircle" id="bCircle"><span id="bLabel">Ready</span></div><div class="bcount" id="bCount">${BREATH[S.breath].desc}</div>
        <button class="btn primary" data-act="breathToggle" id="bBtn">Start · 3 min</button></div>`;
  },
};

function trendBlock(key) {
  const M = METRICS[key];
  const n = S.trendN === 0 ? S.m.days.length : S.trendN;
  const w = win(n), vals = w.map(M.get), f = vals.filter(v => v != null), avg = I.mean(vals);
  const chart = lineChart({ labels: w.map(short), height: 240, yMin: M.min, yMax: M.max, every: Math.ceil(w.length / 8),
    yFmt: v => HOURS.has(key) ? `${v.toFixed(1)}h` : Math.abs(v) >= 100 ? fmt.int(v) : Number.isInteger(v) ? v : v.toFixed(1),
    band: HM_KEYS.has(key) ? w.map(x => rangeAt(key, x.i)) : null,
    series: [{ values: vals, color: key === 'recovery' ? '#fff' : M.color, area: true, dotColor: key === 'recovery' ? v => zoneColor(v) : null, tips: w.map(x => `${fmt.date(x.date)}\n${M.fmt(M.get(x))}`) }],
    refs: avg != null ? [{ y: avg, label: `AVG ${M.fmt(avg)}`, color: 'rgba(255,255,255,.5)' }] : [] });
  const ranges = [[7, '1W'], [30, '1M'], [90, '3M'], [180, '6M'], [0, 'ALL']];
  return `<div style="display:flex;justify-content:space-between;align-items:end;gap:12px;flex-wrap:wrap;margin-bottom:10px">
      <div><div class="kicker">${esc(M.label)}</div><div class="big">${split(key, vals.at(-1))}</div><div class="note" style="margin:4px 0 0">${EXPLAIN[key] ?? ''}</div></div>
      <div class="seg">${ranges.map(([v, l]) => `<button data-range="${v}" class="${S.trendN === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${chart}${HM_KEYS.has(key) ? legend([['rgba(255,255,255,.2)', 'Your normal range']]) : ''}
    <div class="tiles" style="grid-template-columns:repeat(3,1fr);margin-top:14px">
      <div class="tile" style="cursor:default"><span class="k">Average</span><span class="v">${split(key, avg)}</span></div>
      <div class="tile" style="cursor:default"><span class="k">Low</span><span class="v">${split(key, f.length ? Math.min(...f) : null)}</span></div>
      <div class="tile" style="cursor:default"><span class="k">High</span><span class="v">${split(key, f.length ? Math.max(...f) : null)}</span></div></div>`;
}

SHEETS.activity = key => {
  const a = allActivities().find(x => x.key === key);
  if (!a) return '<div class="sh-head"><h2>Activity</h2><p>Not found.</p></div>';
  const same = S.m.workouts.filter(w => w.sport === a.sport && w.id !== a.id && w.strain != null);
  const avgStrain = I.mean(same.map(w => w.strain)), avgTime = I.mean(same.map(w => w.duration));
  const nextDay = S.m.days.find(d => d.date === addDays(a.date, 1));
  const z = a.zones && a.zones.some(Boolean) ? a.zones : null, ztot = z ? z.reduce((s, v) => s + v, 0) : 0;
  const stat = (k, v) => `<div class="mini-t"><span>${k}</span><b>${v}</b></div>`;
  return `<div class="sh-head">${a.strain != null ? ring({ value: a.strain, max: 21, color: 'var(--strain)', display: a.strain.toFixed(1), label: 'Strain', size: 150 }) : `<span class="ac-emoji big">${SPORT_ICON(a.sport)}</span>`}
      <h2>${esc(a.name ?? fmt.sport(a.sport))}</h2><p>${esc(fmt.date(a.date, { weekday: 'long', day: 'numeric', month: 'long' }))}${a.startMin != null ? ` · ${fmt.clock(a.startMin)} – ${fmt.clock(a.startMin + a.duration / 60000)}` : ''}${a.src === 'strava' ? ' · from Strava' : ''}</p></div>
    <div class="mini-tiles">${stat('Duration', fmt.hm(a.duration))}${stat('Calories', a.kcal != null ? `${fmt.int(a.kcal)} kcal` : '—')}${stat('Avg HR', a.avgHr ? `${Math.round(a.avgHr)} bpm` : '—')}${stat('Max HR', a.maxHr ? `${Math.round(a.maxHr)} bpm` : '—')}${a.distance ? stat('Distance', `${(a.distance / 1000).toFixed(2)} km`) : ''}${a.distance && a.duration ? stat('Pace', `${fmt.clock(a.duration / 60000 / (a.distance / 1000)).replace(/^00:/, '')} /km`) : ''}</div>
    ${z ? `<div class="sh-sec"><span class="kicker">Heart-rate zones</span><div class="zrows">${z.map((v, k) => `<div class="zrow"><span>Zone ${k}</span><i><em style="width:${ztot ? (v / ztot) * 100 : 0}%;background:${ZONE_COLORS[k]}"></em></i><b>${fmt.hm(v)}</b><small>${ztot ? Math.round((v / ztot) * 100) : 0}%</small></div>`).join('')}</div>
      <p class="note">Zones 1–3 build your aerobic base; zones 4–5 are hard efforts. Zone 0 is below 50% of max heart rate.</p></div>` : ''}
    ${same.length ? `<div class="sh-sec"><span class="kicker">Vs your other ${esc(fmt.sport(a.sport))} sessions (${same.length})</span>
      <div class="cmp"><div><div class="t">Strain</div></div><div class="v">${fmt.n1(a.strain)}</div><div class="a">${fmt.n1(avgStrain)}<br>your average</div></div>
      <div class="cmp"><div><div class="t">Duration</div></div><div class="v">${fmt.hm(a.duration)}</div><div class="a">${fmt.hm(avgTime)}<br>your average</div></div></div>` : ''}
    ${nextDay?.recovery != null ? `<div class="sh-sec"><span class="kicker">Next morning</span><p style="margin:0;color:var(--text2)">Recovery was <b style="color:${zoneColor(nextDay.recovery)}">${nextDay.recovery}%</b> the day after.</p></div>` : ''}`;
};

SHEETS.customize = () => `<div class="sh-head"><h2>Customise</h2><p>Switch on the numbers you want on My Dashboard. Drag the handle (or use the arrows) to change the order.</p></div>
  <div class="cust" id="cust">${[...P.tiles, ...TILE_CHOICES.filter(k => !P.tiles.includes(k))].map(k => { const on = P.tiles.includes(k); return `<div class="cust-row ${on ? 'on' : ''}" draggable="${on}" data-cust="${k}">
    <span class="grip" aria-hidden="true">⋮⋮</span><div><div class="t">${esc(METRICS[k].label)}</div><div class="s">${esc(EXPLAIN[k] ?? '')}</div></div>
    ${on ? `<span class="mini-acts"><button class="icon-btn" data-tile-move="${k}" data-dir="-1" aria-label="Move up">↑</button><button class="icon-btn" data-tile-move="${k}" data-dir="1" aria-label="Move down">↓</button></span>` : '<span></span>'}
    <button class="switch ${on ? 'on' : ''}" data-tile-toggle="${k}" role="switch" aria-checked="${on}" aria-label="Show ${esc(METRICS[k].label)}"><i></i></button></div>`; }).join('')}</div>
  <p style="margin:16px 0 0;display:flex;gap:8px;justify-content:space-between"><button class="btn ghost" data-act="resetTiles">Reset to default</button><button class="btn primary" data-close>Done</button></p>`;

// ---------- edit sheets ----------
const field = (label, input) => `<label class="ff"><span>${label}</span>${input}</label>`;
Object.assign(SHEETS, {
  more() {
    return `<div class="sh-head"><h2>All pages</h2></div><div class="more-grid">${NAV.flatMap(([, g]) => g).map(([k, l]) => `<a href="#${k}" class="${S.tab === k ? 'on' : ''}">${NAV_ICON[k]}<span>${l}</span></a>`).join('')}</div>`;
  },
  // One plan item: change its time or length today, skip it, or tick it.
  item(id) {
    const date = planDate(), plan = dayPlan(date), it = plan.items.find(i => i.id === id) ?? plan.unplaced.find(i => i.id === id);
    if (!it) return '<div class="sh-head"><h2>Not in this day’s plan</h2></div>';
    if (it.taskId) return SHEETS.task(it.taskId);
    const src = it.kind === 'lesson' ? 'From your classes' : it.id.startsWith('cal:') ? 'From your dates' : it.id.startsWith('ev:') ? 'From your calendar' : it.id.startsWith('canvas:') ? 'From Canvas' : 'From your routine';
    return `<div class="sh-head"><span class="kind-dot" style="--k:${Plan.kindColor(it.kind)}"></span><h2>${esc(it.title)}</h2><p>${esc(fmt.date(date, { weekday: 'long', day: 'numeric', month: 'short' }))}${it.allDay ? '' : ` · ${hm(it.start)}${it.mins ? `–${hm(it.end)}` : ''}`} · ${esc(src)}</p></div>
      ${it.allDay ? '' : `<div class="form2">${field('Start', `<input type="time" id="itStart" value="${hm(it.start)}">`)}${field('Minutes', `<input type="number" id="itMins" min="0" max="600" step="5" value="${it.mins}">`)}</div>`}
      <p class="note">Changes apply to this day only. To change it every week, edit ${it.kind === 'lesson' ? 'your classes' : 'your routine'}.</p>
      <div class="sheet-acts">${it.allDay ? '' : '<button class="btn primary" data-act="itemSave">Save</button>'}
        <button class="btn" data-act="itemDone">${it.done ? 'Mark not done' : 'Mark done'}</button>
        ${['study', 'project', 'task'].includes(it.kind) ? `<button class="btn" data-act="itemFocus">Start ${it.mins}-min focus timer</button>` : ''}
        <button class="btn ghost" data-ask="${esc(`Explain why "${it.title}" is in my plan ${it.allDay ? 'today' : `at ${hm(it.start)}`}${it.mins ? ` for ${it.mins} minutes` : ''}, what it does for me, and how to do it well.`)}">Explain</button>
        <button class="btn" data-act="itemTomorrow">Move to tomorrow</button>
        <button class="btn ghost" data-act="itemSkip">Skip this day</button>
        ${it.edited ? '<button class="btn ghost" data-act="itemReset">Undo my changes</button>' : ''}</div>`;
  },
  task(id) {
    const t = id === 'new' ? { title: '', date: planDate(), start: '', mins: 30, deadline: '', goalId: '', project: '' } : S.tasks.find(x => x.id === id);
    if (!t) return '<div class="sh-head"><h2>Task not found</h2></div>';
    return `<div class="sh-head"><h2>${id === 'new' ? 'New task' : 'Edit task'}</h2><p>Tasks go into that day’s plan at their time, or into the next free gap if you leave the time empty.</p></div>
      <div class="form2">${field('What', `<input id="tkTitle" value="${esc(t.title)}" placeholder="Return the library books">`)}
        ${field('Day', `<input type="date" id="tkDate" value="${esc(t.date)}">`)}${field('Time (optional)', `<input type="time" id="tkStart" value="${esc(t.start ?? '')}">`)}
        ${field('Minutes', `<input type="number" id="tkMins" min="5" max="600" step="5" value="${t.mins}">`)}${field('Deadline (optional)', `<input type="date" id="tkDeadline" value="${esc(t.deadline ?? '')}">`)}
        ${field('For goal', `<select id="tkGoal"><option value="">None</option>${S.life.goals.filter(g => g.status !== 'done').map(g => `<option value="${g.id}" ${g.id === t.goalId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select>`)}
        ${field('For project', `<select id="tkProject"><option value="">None</option>${S.life.projects.map(p => `<option value="${p.id}" ${p.id === t.project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}</div>
      <p class="note rd" id="tkState"></p>
      <div class="sheet-acts"><button class="btn primary" data-act="taskSave" data-id="${id}">Save</button>${id !== 'new' ? `<button class="btn" data-act="taskToggle" data-id="${id}">${t.done ? 'Mark not done' : 'Mark done'}</button><button class="btn ghost" data-act="taskDelete" data-id="${id}">Delete</button>` : ''}</div>`;
  },
  goal(id) {
    const g = id === 'new' ? { title: '', cat: 'life', status: 'todo', note: '' } : S.life.goals.find(x => x.id === id);
    if (!g) return '<div class="sh-head"><h2>Goal not found</h2></div>';
    return `<div class="sh-head"><h2>${id === 'new' ? 'New goal' : 'Edit goal'}</h2></div>
      <div class="form2">${field('Goal', `<input id="glTitle" value="${esc(g.title)}" placeholder="Run 5 km without stopping">`)}
        ${field('Category', `<select id="glCat">${Object.entries(L.CAT_NAMES).map(([k, v]) => `<option value="${k}" ${k === g.cat ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
        ${field('Status', `<select id="glStatus">${[['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']].map(([k, v]) => `<option value="${k}" ${k === g.status ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
        ${field('Start date', `<input type="date" id="glStart" value="${esc(g.start ?? '')}">`)}${field('Due date', `<input type="date" id="glDue" value="${esc(g.due ?? '')}">`)}
        ${field('Progress (done / total)', `<span class="pair"><input type="number" id="glP0" min="0" value="${g.progress?.[0] ?? ''}" placeholder="0"><input type="number" id="glP1" min="1" value="${g.progress?.[1] ?? ''}" placeholder="—"></span>`)}
        ${field('Note', `<textarea id="glNote" rows="3">${esc(g.note ?? '')}</textarea>`)}</div>
      <div class="sheet-acts"><button class="btn primary" data-act="goalSave" data-id="${id}">Save</button>${id !== 'new' ? `<button class="btn" data-act="goalTask" data-id="${id}">Plan time for it</button><button class="btn ghost" data-act="goalDelete" data-id="${id}">Delete</button>` : ''}</div>`;
  },
  project(id) {
    const p = id === 'new' ? { name: '', kind: 'Project', status: 'building', url: '', about: '' } : S.life.projects.find(x => x.id === id);
    if (!p) return '<div class="sh-head"><h2>Project not found</h2></div>';
    const groups = S.life.projectGroups?.[id] ?? [];
    return `<div class="sh-head"><h2>${id === 'new' ? 'New project' : `Edit ${esc(p.name)}`}</h2></div>
      <div class="form2">${field('Name', `<input id="pjName" value="${esc(p.name)}">`)}${field('Type', `<input id="pjKind" value="${esc(p.kind)}" placeholder="Club, side project, renovation…">`)}
        ${field('Status', `<input id="pjStatus" value="${esc(p.status)}" placeholder="live, building, planning…">`)}${field('Website', `<input id="pjUrl" value="${esc(p.url ?? '')}" placeholder="https://">`)}
        ${field('About', `<textarea id="pjAbout" rows="3">${esc(p.about ?? '')}</textarea>`)}
        ${S.life.settings.features?.messages ? field('WhatsApp groups to summarise (one per line, exact names)', `<textarea id="pjGroups" rows="3">${esc(groups.join('\n'))}</textarea>`) : ''}</div>
      <div class="sheet-acts"><button class="btn primary" data-act="projectSave" data-id="${id}">Save</button>${id !== 'new' ? `<button class="btn ghost" data-act="projectDelete" data-id="${id}">Delete</button>` : ''}</div>`;
  },
  classes() {
    const rows = S.life.lessons ?? [];
    const dayBoxes = (t, k) => [1, 2, 3, 4, 5, 6, 0].map(d => `<label class="dbox"><input type="checkbox" data-tu-day="${k}:${d}" ${t.days.includes(d) ? 'checked' : ''}><span>${L.DAY_NAMES[d].slice(0, 2)}</span></label>`).join('');
    return `<div class="sh-head"><h2>Classes</h2><p>Anything at the same time each week. These go into the plan; dinner and bedtime move around them.</p></div>
      <div class="tu-list">${rows.map((t, k) => `<div class="tu-row"><input data-tu="${k}:name" value="${esc(t.name)}" placeholder="Guitar lesson"><div class="dboxes">${dayBoxes(t, k)}</div>
        <input type="time" data-tu="${k}:start" value="${esc(t.start)}"><input type="number" data-tu="${k}:mins" value="${t.mins}" min="15" step="5" title="Minutes"><button class="icon-btn" data-tu-del="${k}" title="Remove">✕</button></div>`).join('')}</div>
      <div class="sheet-acts"><button class="btn" data-act="tuAdd">＋ Add a class</button><button class="btn primary" data-act="tuSave">Save</button></div>`;
  },
  // Messages and calls never go out without this screen.
  confirm() {
    const c = S.confirm;
    if (!c) return '';
    const a = c.action;
    return `<div class="sh-head"><span class="orb"></span><h2>${a.type === 'message' ? 'Send this message?' : 'Place this call?'}</h2>
      <p>${c.contact ? `To <b>${esc(c.contact.name)}</b> <span class="m">(${esc(c.contact.handle)})</span>` : `<span class="rd">I couldn’t find “${esc(a.to)}” in your contacts.</span>`}</p></div>
      ${a.type === 'message' ? `<textarea class="in" id="cfText" rows="3">${esc(a.text)}</textarea>` : ''}
      <div class="sheet-acts"><button class="btn primary" data-act="confirmGo" ${c.contact ? '' : 'disabled'}>${a.type === 'message' ? 'Send' : 'Call'}</button><button class="btn ghost" data-close>Cancel</button></div>`;
  },
});

// ---------- routine editor ----------
const SLOTS = [['morning', 'Morning'], ['after-meals', 'After meals'], ['after-gym', 'After gym'], ['evening', 'Evening'], ['blue-light', 'Wind-down'], ['warm-shower', 'Before bed'], ['bed', 'In bed'], ['allday', 'Any time']];
const slugId = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function startRoutineEdit() {
  const p = S.data.routine?.parsed ?? ROUTINE0;
  S.rEdit = structuredClone({ week: p.week, habits: p.habits, recovery: p.recovery, gym: p.gym });
  for (const d of [0, 1, 2, 3, 4, 5, 6]) S.rEdit.week[d] ??= { study: [], gym: '' };
  S.rTab ??= 'protocol';
}
const dayBoxes = (path, days) => [1, 2, 3, 4, 5, 6, 0].map(d => `<label class="dbox"><input type="checkbox" data-r-day="${path}:${d}" ${days.includes(d) ? 'checked' : ''}><span>${L.DAY_NAMES[d].slice(0, 2)}</span></label>`).join('');
const slotSel = (path, v) => `<select data-r="${path}:slot">${SLOTS.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const timingCells = (path, x) => `${slotSel(path, x.slot)}<input type="number" data-r="${path}:mins" value="${x.mins ?? ''}" min="0" max="240" step="5" title="Minutes" placeholder="min">
  <input type="time" data-r="${path}:time" value="${esc(x.time ?? '')}" title="Fixed time (optional)"><button class="switch ${x.off ? '' : 'on'}" data-r-toggle="${path}" role="switch" aria-checked="${!x.off}" title="${x.off ? 'Off' : 'On'}"><i></i></button>`;
SHEETS.routine = () => {
  if (!S.rEdit) startRoutineEdit();
  const R = S.rEdit, tab = S.rTab, rt = S.data.routine ?? {};
  const tabs = [['protocol', 'Daily protocol'], ['recovery', 'Recovery'], ['week', 'Focus and training'], ['gym', 'Training extras']];
  let body = '';
  if (tab === 'protocol') body = `<p class="note" style="margin:0 0 10px">Every day. Pick when each one happens and for how long; set a clock time to pin it exactly.</p>
    <div class="re-head"><span>Habit</span><span>When</span><span>Min</span><span>Fixed time</span><span>On</span><span></span></div>
    ${R.habits.map((h, k) => `<div class="re-row"><input data-r="habits:${k}:title" value="${esc(h.title)}">${timingCells(`habits:${k}`, h)}<button class="icon-btn" data-r-del="habits:${k}" title="Remove">✕</button></div>`).join('')}
    <button class="btn sm" data-r-add="habits">＋ Add a habit</button>`;
  if (tab === 'recovery') body = `<p class="note" style="margin:0 0 10px">Recovery on the days you choose. Items also in your daily list only show once.</p>
    ${R.recovery.map((h, k) => `<div class="re-card"><div class="re-row"><input data-r="recovery:${k}:title" value="${esc(h.title)}">${timingCells(`recovery:${k}`, h)}<button class="icon-btn" data-r-del="recovery:${k}" title="Remove">✕</button></div>
      <div class="dboxes">${dayBoxes(`recovery:${k}`, h.days)}<label class="either"><input type="checkbox" data-r-either="${k}" ${h.either ? 'checked' : ''}> either day</label></div></div>`).join('')}
    <button class="btn sm" data-r-add="recovery">＋ Add recovery</button>`;
  if (tab === 'week') body = [1, 2, 3, 4, 5, 6, 0].map(d => { const w = R.week[d]; return `<div class="re-card"><div class="re-day"><b>${L.DAY_NAMES[d]}</b><input data-r="week:${d}:gym" value="${esc(w.gym)}" placeholder="Training, e.g. Upper body or Rest"></div>
    ${w.study.map((x, k) => `<div class="re-study"><input data-r="week:${d}:study:${k}:subject" value="${esc(x.subject)}" placeholder="Subject"><input type="number" data-r="week:${d}:study:${k}:mins" value="${x.mins}" min="10" step="15"><span class="m">min</span><button class="icon-btn" data-r-del="week:${d}:study:${k}">✕</button></div>`).join('')}
    <button class="pill-btn" data-r-add="week:${d}:study">＋ focus block</button></div>`; }).join('');
  if (tab === 'gym') body = `<p class="note" style="margin:0 0 10px">Extras added to the training session on the days you pick.</p>
    ${R.gym.map((g, k) => `<div class="re-card"><div class="re-row g2"><input data-r="gym:${k}:title" value="${esc(g.title)}"><button class="icon-btn" data-r-del="gym:${k}" title="Remove">✕</button></div><div class="dboxes">${dayBoxes(`gym:${k}`, g.days)}</div></div>`).join('')}
    <button class="btn sm" data-r-add="gym">＋ Add an extra</button>`;
  return `<div class="sh-head"><h2>Edit routine</h2><p>Every plan follows this.${S.life.settings.features?.notes && rt.noteId ? ' Saving also updates your “Routine” note in Apple Notes.' : ''} The last 20 versions are kept in <code>data/routine-backups.json</code>.</p></div>
    <div class="seg" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button data-rt-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="re">${body}</div><p class="note rd" id="reState"></p>
    <div class="sheet-acts"><button class="btn primary" data-act="routineSave">Save routine</button><button class="btn ghost" data-act="routineDiscard">Discard changes</button></div>`;
};
function routineSet(path, value) {
  const parts = path.split(':'), field = parts.pop();
  let o = S.rEdit; for (const k of parts) o = o[k];
  o[field] = field === 'mins' ? (value === '' ? null : +value) : value;
}

// ---------- reminders: every list, editable ----------
const remDue = r => { if (!r.due) return ''; const [d, t] = r.due.split('T'); return `${fmt.date(d, { weekday: 'short', day: 'numeric', month: 'short' })}${t && t !== '00:00' ? ` ${t}` : ''}`; };
function remindersCard() {
  const R = S.data.reminders ?? { reminders: [], lists: [] }, today = L.localDate();
  const mine = R.reminders.filter(r => !r.managed).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
  const managed = R.reminders.filter(r => r.managed).length;
  const group = (label, list) => list.length ? `<div class="kicker" style="margin:8px 0 2px">${label}</div>${list.map(r => `<div class="crow"><button class="tick" data-rem-tick="${esc(r.id)}" aria-label="Complete">${chk(false)}</button>
    <div data-sheet="reminder:${esc(r.id)}" style="cursor:pointer"><div class="t">${esc(r.title)}</div><div class="s">${[remDue(r), r.list, r.notes].filter(Boolean).map(esc).join(' · ')}</div></div><span></span></div>`).join('')}` : '';
  return card('Reminders', `${R.error ? `<p class="note rd" style="margin:0 0 8px">${esc(R.error)}</p>` : ''}
    ${group('Overdue', mine.filter(r => r.due && r.due.slice(0, 10) < today))}${group('Today', mine.filter(r => r.due?.slice(0, 10) === today))}${group('Coming up', mine.filter(r => r.due && r.due.slice(0, 10) > today))}${group('No date', mine.filter(r => !r.due))}
    ${mine.length ? '' : '<p class="note" style="margin:0">No open reminders of your own.</p>'}
    <p class="note">${managed ? `${managed} more are today’s plan items in the JARVIS list (edit those in the timeline). ` : ''}Changes sync to your iPhone through iCloud.</p>`,
    { act: '<button class="act" data-sheet="reminder:new">＋ New</button>' });
}
SHEETS.reminder = id => {
  const R = S.data.reminders ?? { reminders: [], lists: [] };
  const r = id === 'new' ? { title: '', due: null, list: 'Reminders', notes: '' } : R.reminders.find(x => x.id === id);
  if (!r) return '<div class="sh-head"><h2>Reminder not found</h2><p>It may have been completed on another device.</p></div>';
  const [d, t] = (r.due ?? '').split('T');
  return `<div class="sh-head"><h2>${id === 'new' ? 'New reminder' : 'Edit reminder'}</h2></div>
    <div class="form2">${field('Reminder', `<input id="rmTitle" value="${esc(r.title)}" placeholder="Pay the phone bill">`)}
      ${field('Date', `<input type="date" id="rmDate" value="${esc(d ?? '')}">`)}${field('Time (alerts you)', `<input type="time" id="rmTime" value="${esc(t && t !== '00:00' ? t : '')}">`)}
      ${field('List', `<select id="rmList" ${id === 'new' ? '' : 'disabled'}>${(R.lists.length ? R.lists : ['Reminders']).map(l => `<option ${l === r.list ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${field('Notes', `<textarea id="rmNotes" rows="2">${esc(r.notes ?? '')}</textarea>`)}</div>
    <p class="note rd" id="rmState"></p>
    <div class="sheet-acts"><button class="btn primary" data-act="remSave" data-id="${esc(id)}">Save</button>${id !== 'new' ? `<button class="btn" data-act="remDone" data-id="${esc(id)}">Complete</button><button class="btn ghost" data-act="remDelete" data-id="${esc(id)}">Delete</button>` : ''}</div>`;
};

// ---------- "Explain": ask JARVIS about whatever is on screen ----------
const EXPLAIN_PAGE = {
  command: 'Explain my Command page right now: what each panel is telling me today and what I should do next.',
  today: 'Explain today’s plan: why it’s ordered and timed this way, what matters most, and what to drop if I run out of time.',
  coach: 'Explain today’s training pick: why this session and how hard to go.',
  school: 'Explain what dates and deadlines are coming up and how I should prepare.',
  goals: 'Explain where I stand on my goals, what the pending updates mean, and which goals need attention first.',
  projects: 'Explain how my projects are doing and the most useful next step for each.',
  inbox: 'Explain what in my email and chats actually needs me, and what I can ignore.',
  body: 'Explain the numbers on this page in plain words: what they mean, what’s good or worrying, and what to do.',
  settings: 'Explain what each connection and setting here does and which ones I still need to set up.',
};

SHEETS.updates = () => {
  const pend = (S.data.suggestions ?? []).filter(x => x.status === 'pending');
  return `<div class="sh-head"><h2>Updates to review</h2><p>JARVIS found these in the places you connected. Nothing changes until you approve it.</p></div>
    ${pend.length ? `<div class="sugs one">${pend.map(x => `<div class="sug"><div class="sug-top"><span class="src">${esc(x.source)}</span><b>${esc(x.title)}</b></div><p>${esc(x.evidence)}</p>
      <div class="sug-acts"><button class="btn primary sm" data-sug="${x.id}" data-ok="1">Approve</button><button class="btn sm ghost" data-sug="${x.id}" data-ok="0">Dismiss</button><button class="btn sm ghost" data-ask="${esc(`Explain this suggested update and whether I should approve it: "${x.title}". Evidence: ${x.evidence}`)}">Explain</button></div></div>`).join('')}</div>`
      : '<p class="note">All caught up.</p>'}
    <p style="margin:14px 0 0;display:flex;gap:8px"><button class="btn" data-act="scan">Check for more now</button></p>`;
};

// Where today's plan comes from (was a card on Today; now one tap away).
SHEETS.sources = () => {
  const rt = S.data.routine ?? {}, date = planDate(), plan = dayPlan(date), [dt] = dayType(plan), st = S.life.settings ?? {};
  const classes = (S.life.lessons ?? []).filter(t => t.days.includes(plan.dow)), place = Plan.placeWord(S.life);
  const row = (t, s, btn) => `<div class="vrow" style="cursor:default"><div><div class="t">${t}</div><div class="s">${s}</div></div>${btn}<span></span></div>`;
  return `<div class="sh-head"><h2>Where the plan comes from</h2></div><div class="rows">
    ${row('Routine', `${rt.error ? `<span class="rd">${esc(rt.error)}</span>` : st.features?.notes && rt.noteId ? '“Routine” in Apple Notes' : 'Kept in JARVIS'}${rt.modified ? ` · edited ${esc(new Date(rt.modified).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}` : ''}`, '<button class="btn sm" data-sheet="routine">Edit</button>')}
    ${row('Dates', `${esc(dt)}${plan.info.events.length ? ` · ${plan.info.events.map(e => esc(e.title)).join(', ')}` : ''}`, '<a class="btn sm" href="#school">View</a>')}
    ${row('Classes', classes.length ? classes.map(t => esc(`${t.name} ${t.start}`)).join(' · ') : 'None this day', '<button class="btn sm" data-sheet="classes">Edit</button>')}
    ${row('Your day', plan.info.school ? `Wake ${esc(st.wakeSchool)} · leave ${esc(st.leaveHome)} · ${place.toLowerCase()} ${esc(st.schoolStart)}–${esc(st.schoolEnd)} · home ${esc(st.homeBy)} · bed ${esc(st.bedtime)}` : `Wake ${esc(st.wakeOff)} · bed ${esc(st.bedtime)}`, '<a class="btn sm" href="#settings">Change</a>')}
    ${row('Training', `From your routine${S.m.days.length ? ' and WHOOP recovery' : ''}`, '<a class="btn sm" href="#body">View</a>')}
  </div>`;
};

// force=false (used by background redraws) leaves an open sheet alone so nothing you're typing is lost.
SHEETS.schoolcal = () => {
  const cal = S.data.schoolCal ?? { events: [] }, today = L.localDate();
  const list = cal.events.map((e, k) => [e, k]).filter(([e]) => (e.end ?? e.start) >= addDays(today, -30));
  const place = Plan.placeWord(S.life).toLowerCase();
  const types = [['event', 'Event'], ['exam', 'Exam'], ['closed', `Day off (no ${place})`], ['break', 'Holiday'], ['half', 'Half day'], ['ptm', 'Meeting']];
  return `<div class="sh-head"><h2>Dates</h2><p>Days off and holidays here change which days count as ${place} days in your plan.</p></div>
    <div class="form2">${field('Date', '<input type="date" id="scStart">')}${field('Until (optional)', '<input type="date" id="scEnd">')}${field('What', '<input id="scTitle" placeholder="Dentist, unit test, long weekend">')}${field('Type', `<select id="scType">${types.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}</div>
    <div class="sheet-acts" style="margin-top:10px"><button class="btn primary" data-act="scAdd">Add date</button></div>
    <div class="rows" style="margin-top:16px">${list.map(([e, k]) => `<div class="vrow" style="cursor:default"><div><div class="t">${esc(e.title)}</div><div class="s">${esc(fmt.date(e.start, { weekday: 'short', day: 'numeric', month: 'short' }))}${e.end ? ` – ${esc(fmt.date(e.end, { weekday: 'short', day: 'numeric', month: 'short' }))}` : ''} · ${esc(types.find(t => t[0] === e.type)?.[1] ?? e.type)}</div></div><span></span><button class="icon-btn" data-sc-del="${k}" title="Remove">✕</button></div>`).join('')}</div>`;
};
SHEETS.event = () => `<div class="sh-head"><h2>New calendar event</h2><p>Added to your Mac Calendar (and your iPhone through iCloud).</p></div>
  <div class="form2">${field('What', '<input id="evTitle" placeholder="Call with Sam">')}${field('Day', `<input type="date" id="evDate" value="${planDate()}">`)}${field('Starts', '<input type="time" id="evStart" value="17:00">')}${field('Ends', '<input type="time" id="evEnd" value="18:00">')}</div>
  <p class="note rd" id="evState"></p><div class="sheet-acts"><button class="btn primary" data-act="evSave">Add to Calendar</button></div>`;
SHEETS.profile = () => {
  const p = S.life.person;
  return `<div class="sh-head"><h2>About you</h2><p>JARVIS uses this in every answer and write-up.</p></div>
    <div class="form2">${field('Name', `<input id="pfName" value="${esc(p.name)}">`)}${field('What JARVIS calls you', `<input id="pfShort" value="${esc(p.short)}">`)}
      ${field('Most weekdays you', `<select id="pfKind">${[['student', 'Study'], ['work', 'Work'], ['other', 'Do something else']].map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field(p.kind === 'student' ? 'Year or course' : 'What you do', `<input id="pfStage" value="${esc(p.stage)}">`)}${field('Where', `<input id="pfPlace" value="${esc(p.place)}">`)}${field('City', `<input id="pfCity" value="${esc(p.city)}">`)}
      ${field('What you’re working towards', `<textarea id="pfMission" rows="3">${esc(p.mission)}</textarea>`)}</div>
    <div class="sheet-acts"><button class="btn primary" data-act="pfSave">Save</button></div>`;
};

function renderSheet(force = true) {
  const el = $('#sheet');
  if (!S.sheet) { el.hidden = true; el.dataset.open = ''; document.body.classList.remove('locked'); stopBreath(); return; }
  if (!force && !el.hidden && el.dataset.open === S.sheet) return;
  el.dataset.open = S.sheet;
  const k = S.sheet.indexOf(':'), name = k < 0 ? S.sheet : S.sheet.slice(0, k), arg = k < 0 ? null : S.sheet.slice(k + 1);
  const needsWhoop = ['sleep', 'recovery', 'strain', 'trend'].includes(name);
  let body = needsWhoop && !S.m?.days.length ? null : name === 'trend' && METRICS[arg] ? trendBlock(arg) : SHEETS[name]?.(arg);
  const what = name === 'trend' ? METRICS[arg]?.label : { sleep: 'my sleep', recovery: 'my recovery', strain: 'my strain' }[name];
  if (body && what) body += `<p style="margin:18px 0 0"><button class="btn" data-ask="${esc(`Explain ${what} on ${fmt.date(day().date, { weekday: 'long', day: 'numeric', month: 'short' })} in plain words: what the number means, how it compares with my normal, why it might be like this, and what to do about it.`)}">✦ Explain this</button></p>`;
  if (!body) { el.hidden = true; return; }
  $('#sheetBody').innerHTML = body;
  el.hidden = false;
  document.body.classList.add('locked');
}

// ---------- commands: voice, ⌘K and the command bar all land here ----------
function localInfo(topic) {
  const date = L.localDate(), plan = dayPlan(date), nm = nowMin();
  const d = S.m.days.find(x => x.date === date) ?? S.m.days.at(-1);
  switch (topic) {
    case 'time': return `It’s ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;
    case 'date': return `It’s ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.`;
    case 'weather': { const w = S.data.weather; if (!w) return 'I don’t have the weather yet.'; const t = w.today; return `${Math.round(w.now.temp)} degrees and ${w.now.text.toLowerCase()}${S.life.person.city ? ` in ${S.life.person.city}` : ''}. Today ${Math.round(t.lo)} to ${Math.round(t.hi)}, ${t.rain}% chance of rain${t.rainHours.length ? `, most likely from ${t.rainHours[0]}` : ''}.`; }
    case 'next': { const { now, next } = Plan.nowNext(plan, nm); return `${now ? `Now: ${now.title}, until ${hm(now.end)}. ` : ''}${next ? `Next at ${hm(next.start)}: ${next.title}${next.mins ? `, ${next.mins} minutes` : ''}.` : 'Nothing else is planned today.'}`; }
    case 'plan': case 'tomorrow': {
      const p = topic === 'plan' ? plan : dayPlan(addDays(date, 1));
      const key = p.items.filter(i => !i.allDay && ['school', 'exam', 'lesson', 'gym', 'study', 'task', 'event'].includes(i.kind) && (topic === 'tomorrow' || i.end > nm));
      return key.length ? `${topic === 'plan' ? 'Still today' : 'Tomorrow'}: ${key.slice(0, 8).map(i => `${hm(i.start)} ${i.title}`).join(', ')}.` : 'Nothing fixed is planned.';
    }
    case 'body': return d ? `Recovery ${d.recovery ?? 'is not scored yet'}${d.recovery != null ? '%' : ''}. You slept ${fmt.hm(d.sleep?.asleep)} of the ${fmt.hm(d.sleep?.need)} you needed. Strain so far ${fmt.n1(d.strain)}.` : 'No WHOOP data yet.';
    case 'brief': return S.brief ? S.brief.text.replace(/\*\*/g, '').replace(/^- /gm, '').split('\n').filter(Boolean).slice(0, 8).join('. ') : 'There’s no brief yet today. Say “run my brief” on the Command page.';
  }
  return '';
}
async function handleCommand(text, { voice = false } = {}) {
  closeSpot();
  const it = parseIntent(text);
  const say = msg => { if (voice) Voice.voiceReply(msg); else toast(msg); };
  try {
    switch (it.kind) {
      case 'nav': location.hash = it.tab; return say(`Opening ${TITLES[it.tab]}.`);
      case 'info': return say(localInfo(it.topic));
      case 'task': { S.tasks = (await post('/api/task', { task: it.task })).tasks; render(); return say(`Added “${it.task.title}” to ${it.task.date === L.localDate() ? 'today' : fmt.date(it.task.date)}${it.task.start ? ` at ${it.task.start}` : ''}.`); }
      case 'done': case 'skip': {
        const date = L.localDate(), x = matchItem(dayPlan(date).items, it.query);
        if (!x) return say(`I couldn’t find “${it.query}” in today’s plan.`);
        if (it.kind === 'done') await setDone(date, x, true); else S.overrides = (await post('/api/override', { date, id: x.id, skip: true })).overrides;
        render(); return say(it.kind === 'done' ? `Done: ${x.title}.` : `Skipped ${x.title} today.`);
      }
      case 'plan': {
        const r = await post('/api/action', { action: { type: 'app', kind: 'plan', item: it.item, ...(it.start ? { start: it.start } : {}), ...(it.mins ? { mins: it.mins } : {}), ...(it.tomorrow ? { tomorrow: true } : {}) } });
        await load({ background: true });
        if (r.error) return say(r.error);
        if (!voice) return toastUndo(r.message, r.undo);
        return say(r.message);
      }
      case 'focus': {
        const { now } = Plan.nowNext(dayPlan(), nowMin());
        const minutes = it.minutes ?? (now && ['study', 'project', 'task'].includes(now.kind) ? Math.max(5, now.end - nowMin()) : 25);
        const r = await post('/api/action', { action: { type: 'timer', minutes, label: now ? `Focus: ${now.title}` : 'Focus' } });
        return say(r.error ?? `Focus timer: ${minutes} minutes${now ? ` for ${now.title}` : ''}. I’ll ping you when it’s up.`);
      }
      case 'action':
        if (it.confirm) {
          // Texts and calls go straight out when the contact is clear; only an unclear name asks first.
          const r = await post('/api/action', { action: { ...it.action, confirmed: true, strict: true } });
          if (r.code !== 'ambiguous') return say(r.error ?? r.message);
          if (voice) Voice.hideVoice();
          S.confirm = { action: it.action, contact: (await post('/api/contact', { name: it.action.to })).contact };
          return openSheet('confirm');
        }
        { const r = await post('/api/action', { action: it.action }); return say(r.error ?? r.message); }
      default:
        if (voice) Voice.hideVoice();
        S.speakNext = voice;
        return askFromAnywhere(text);
    }
  } catch (e) { say(`Sorry, that didn’t work: ${e.message}`); }
}
async function setDone(date, item, on) {
  if (item.taskId) { const t = S.tasks.find(x => x.id === item.taskId); if (t) S.tasks = (await post('/api/task', { task: { ...t, done: on } })).tasks; }
  (S.log[date] ??= {})[item.id] = on; if (!on) delete S.log[date][item.id];
  S.log = (await post('/api/log', { date, key: item.id, value: on })).log ?? S.log;
}

// ---------- breathwork ----------
const BREATH = {
  resonance: { name: 'Resonance', desc: 'In 5.5 s · out 5.5 s', phases: [['Breathe in', 5.5, 1], ['Breathe out', 5.5, 0.55]] },
  box: { name: 'Box', desc: 'In 4 · hold 4 · out 4 · hold 4', phases: [['Breathe in', 4, 1], ['Hold', 4, 1], ['Breathe out', 4, 0.55], ['Hold', 4, 0.55]] },
  calm: { name: '4-7-8', desc: 'In 4 · hold 7 · out 8', phases: [['Breathe in', 4, 1], ['Hold', 7, 1], ['Breathe out', 8, 0.55]] },
};
S.breath = 'resonance';
let breathTimer = null;
function stopBreath() {
  clearTimeout(breathTimer); breathTimer = null;
  const c = $('#bCircle'); if (c) { c.style.setProperty('--dur', '0.8s'); c.style.setProperty('--s', '0.55'); }
  if ($('#bLabel')) $('#bLabel').textContent = 'Ready';
  if ($('#bBtn')) $('#bBtn').textContent = 'Start · 3 min';
}
function startBreath() {
  const pat = BREATH[S.breath], end = Date.now() + 3 * 60_000;
  let k = 0;
  const step = () => {
    if (Date.now() >= end) { stopBreath(); $('#bLabel').textContent = 'Done'; return; }
    const [label, secs, scale] = pat.phases[k % pat.phases.length];
    const c = $('#bCircle'); if (!c) return;
    c.style.setProperty('--dur', `${secs}s`); c.style.setProperty('--s', String(scale));
    $('#bLabel').textContent = label;
    $('#bCount').textContent = `${Math.ceil((end - Date.now()) / 60_000)} min left`;
    k++;
    breathTimer = setTimeout(step, secs * 1000);
  };
  $('#bBtn').textContent = 'Stop';
  step();
}

// ---------- health report (print to PDF) ----------
function printReport() {
  const m = S.m, i = last(), d30 = win(30, i);
  const keys = ['recovery', 'hrv', 'rhr', 'resp', 'spo2', 'skinTemp', 'vo2', 'sleepHours', 'sleepPerf', 'sleepCons', 'strain', 'steps', 'kcal'];
  const cmp = I.periodCompare(m, 30, i).filter(r => keys.includes(r.key));
  const vo2 = METRICS.vo2, vo2avg = I.mean(d30.map(vo2.get));
  const hm = I.healthMonitor(m, i);
  $('#report').innerHTML = `<h1>Health report</h1><div class="muted">${esc(`${m.profile.first_name ?? ''} ${m.profile.last_name ?? ''}`)} · ${esc(fmt.date(d30[0].date, { day: 'numeric', month: 'long', year: 'numeric' }))} to ${esc(fmt.date(d30.at(-1).date, { day: 'numeric', month: 'long', year: 'numeric' }))} · ${d30.length} days · generated from WHOOP data</div>
    <h2>30-day averages</h2><table><tr><th>Metric</th><th class="n">Last 30 days</th><th class="n">30 days before</th><th class="n">Change</th></tr>
    ${cmp.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${r.fmt(r.cur)}</td><td class="n">${r.fmt(r.prev)}</td><td class="n">${r.delta == null ? '—' : dfmt(r.key, r.delta)}</td></tr>`).join('')}
    <tr><td>VO₂ max (estimate)</td><td class="n">${vo2.fmt(vo2avg)}</td><td class="n">—</td><td class="n">—</td></tr></table>
    <h2>Latest vitals vs personal range</h2><table><tr><th>Vital</th><th class="n">Latest</th><th class="n">Personal range</th><th class="n">Status</th></tr>
    ${hm.map(h => `<tr><td>${esc(h.label)}</td><td class="n">${h.fmt(h.value)}</td><td class="n">${h.lo != null ? `${h.fmt(h.lo)} – ${h.fmt(h.hi)}` : '—'}</td><td class="n">${h.status === 'ok' ? 'Within range' : h.status === 'high' ? 'Above' : h.status === 'low' ? 'Below' : '—'}</td></tr>`).join('')}</table>
    <h2>Daily log</h2><table><tr><th>Date</th><th class="n">Recovery</th><th class="n">HRV</th><th class="n">RHR</th><th class="n">Sleep</th><th class="n">Sleep perf.</th><th class="n">Strain</th></tr>
    ${d30.slice().reverse().map(x => `<tr><td>${esc(fmt.date(x.date))}</td><td class="n">${fmt.pct(x.recovery)}</td><td class="n">${METRICS.hrv.fmt(x.hrv)}</td><td class="n">${METRICS.rhr.fmt(x.rhr)}</td><td class="n">${fmt.hm(x.sleep?.asleep)}</td><td class="n">${fmt.pct(x.sleep?.perf)}</td><td class="n">${fmt.n1(x.strain)}</td></tr>`).join('')}</table>
    <p class="muted" style="margin-top:6mm">Ranges are the person’s own 30-day mean ± 1.5 SD. VO₂ max is a population estimate (15.3 × max HR ÷ resting HR). Not a medical device report.</p>`;
  window.print();
}

// ---------- coach ----------
const SUGGESTIONS = ['What’s next?', 'What do I have tomorrow?', 'Move my training to 6pm', 'Remind me to stretch at 9', 'Add return the library books tomorrow at 6 to my plan', 'Start a focus session', 'What’s the weather?', 'Which goal needs attention first?'];
let chatSync = null;
const saveChat = () => {
  const keep = S.chat.filter(m => !m.pending).slice(-120);
  store.set('jarvis-chat', keep);
  clearTimeout(chatSync); chatSync = setTimeout(() => post('/api/chat-history', { chat: keep }).catch(() => {}), 800);
};
// On another device (or after clearing the browser), carry on with the newest copy of the chat.
async function pullChat() {
  try {
    const { chat } = await (await fetch('/api/chat-history')).json(), at = c => c?.findLast?.(m => m.at)?.at ?? '';
    if (!S.busy && Array.isArray(chat) && chat.length && (at(chat) > at(S.chat) || (!S.chat.length && chat.length))) { S.chat = chat; store.set('jarvis-chat', chat); repaintChats(); }
  } catch { /* offline: keep this device's copy */ }
}
// Each earlier message as the server needs it: for JARVIS's replies, what really changed (so a reply that only
// claimed a change can't mislead the next one); for yours, what was attached.
const chatForServer = m => ({ role: m.role, content: m.content,
  ...(m.role === 'assistant' ? { did: [...(m.applied?.results ?? []).map(r => `${r.ok ? '✓' : '✗'} ${r.text}`), ...(m.applied?.undone ? ['(the user pressed Undo, so those changes were reversed)'] : [])] } : {}),
  ...(m.imgs?.length || m.docs?.length ? { attached: [...(m.docs ?? []), ...(m.imgs?.length ? [`${m.imgs.length} picture${m.imgs.length > 1 ? 's' : ''}`] : [])].join(', ') } : {}) });

function md(text) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\n]+?)\*(?![\w*])/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = []; let list = null, table = null;
  const flushTable = () => { if (!table) return; const [head, ...rows] = table; out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); table = null; };
  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();
    const row = /^\s*\|(.+)\|\s*$/.exec(line);
    if (row) { if (!/^[\s|:-]+$/.test(row[1])) (table ??= []).push(row[1].split('|').map(c => c.trim())); continue; }
    flushTable();
    const li = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (li) { list ??= []; list.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    const hd = /^#{1,4}\s+(.*)$/.exec(line);
    if (hd) out.push(`<h4>${inline(hd[1])}</h4>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  flushTable();
  return out.join('');
}
// What JARVIS looked up and did for a reply, live while it works, then one quiet line.
const stepsHtml = m => (m.steps?.length ? `<div class="tsteps${m.pending ? ' live' : ''}">${m.steps.map((x, j) => `<span class="${m.pending && j === m.steps.length - 1 ? 'on' : ''}">${esc(x)}</span>`).join('')}</div>` : '');
const replyHtml = m => `${stepsHtml(m)}${m.content ? md(m.content) : m.steps?.length ? '' : '<p class="m">Thinking…</p>'}`;

function chatLogHtml() {
  if (!S.chat.length) {
    const name = S.life?.person.short;
    return `<div class="chat-empty"><span class="orb big" id="bigOrb"></span><h2>Hi${name ? ` ${esc(name)}` : ''}. Ask me anything.</h2>
      <p>${S.m?.days.length ? `I’ve read your ${S.m.days.length} days of WHOOP data.` : 'I know your plan, your routine and your goals.'}</p>
      <div class="sugg">${SUGGESTIONS.map(q => `<button data-ask="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>`;
  }
  return S.chat.map((m, k) => m.role === 'user'
    ? `<div class="msg user">${m.imgs?.length ? `<div class="msg-imgs">${m.imgs.map(u => `<img src="${u}" alt="">`).join('')}</div>` : ''}${m.docs?.length ? `<div class="msg-docs">${m.docs.map(d => `<span>${esc(d)}</span>`).join('')}</div>` : ''}${esc(m.content)}</div>`
    : `<div class="who-l"><span class="orb sm${m.pending ? ' thinking' : ''}"></span>JARVIS</div><div class="msg bot${m.error ? ' err' : ''}" data-msg="${k}">${replyHtml(m)}</div>${m.applied?.results?.length ? `<div class="applied ${m.applied.undone ? 'undone' : ''}">${m.applied.results.map(r => `<div class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : '⚠'} ${esc(r.text)}</div>`).join('')}${m.applied.undone ? '<div class="m">Undone.</div>' : m.applied.undo ? `<button class="btn sm ghost" data-undo="${m.applied.undo}">Undo</button>` : ''}</div>` : ''}${m.remembered?.length ? `<div class="remembered" title="${esc(m.remembered.join(' · '))}">Remembered: ${esc(m.remembered.join(' · '))}</div>` : ''}${m.actions?.length ? `<div class="acts">${m.actions.map((a, j) => `<button class="btn ${a.state === 'done' ? '' : 'primary'}" data-run="${k}:${j}" ${a.state !== 'pending' ? 'disabled' : ''}>${a.state === 'done' ? '✓ ' : ''}${esc(actionLabel(a))}${a.result ? ` · ${esc(a.result)}` : ''}</button>`).join('')}</div>` : ''}`).join('');
}

function actionLabel(a) {
  switch (a.type) {
    case 'timer': return `Start ${a.minutes}-min timer${a.label ? `: ${a.label}` : ''}`;
    case 'reminder': return `Remind me: ${a.title}${a.due ? ` (${when(Date.parse(a.due))})` : ''}`;
    case 'note': return `Save note: ${a.title}`;
    case 'event': return `Add to calendar: ${a.title}, ${when(Date.parse(a.start))}`;
    case 'open_app': return `Open ${a.name}`;
    case 'focus': return a.on ? 'Turn on Focus' : 'Turn off Focus';
    case 'alarm': return `Set alarm for ${a.time}`;
    case 'task': return `Add to plan: ${a.title}, ${fmt.date(a.date)}${a.start ? ` ${a.start}` : ''}`;
    case 'music': return { play: 'Play music', pause: 'Pause music', next: 'Next track', previous: 'Previous track', toggle: 'Play/pause' }[a.command];
    case 'volume': return a.level != null ? `Volume ${a.level}%` : `Volume ${a.change}`;
    case 'search': return `Search: ${a.query}`;
    case 'directions': return `Directions to ${a.to}`;
    case 'open_url': return `Open ${a.url.replace(/^https:\/\//, '').slice(0, 40)}`;
    case 'message': return `Text ${a.to}: “${a.text.slice(0, 60)}”`;
    case 'call': return `Call ${a.to}`;
    case 'appearance': return a.mode === 'toggle' ? 'Switch dark/light mode' : `${a.mode === 'dark' ? 'Dark' : 'Light'} mode`;
    case 'lock': return 'Lock the Mac';
    case 'app': return a.label ?? 'Make this change';
    default: return a.type;
  }
}
function offlineAnswer() {
  if (!S.m?.days.length) return '';
  const b = I.briefing(S.m, last());
  return `\n\nMeanwhile, here’s today from your data:\n${b.lines.map(l => `- ${l}`).join('\n')}`;
}

async function sendChat(text) {
  text = text.trim();
  const pics = S.pending ?? [];
  if ((!text && !pics.length) || S.busy) return;
  if (!text) text = pics.some(p => p.kind !== 'image') ? 'Have a look at this file.' : 'Take a look at this.';
  S.busy = true;
  S.pending = []; renderAttachments();
  S.chat.push({ role: 'user', content: text, at: new Date().toISOString(), ...(pics.length ? { imgs: pics.filter(p => p.thumb).map(p => p.thumb), docs: pics.filter(p => !p.thumb).map(p => `${FILE_ICON[p.kind] ?? '📎'} ${p.name}`) } : {}) });
  const reply = { role: 'assistant', content: '', pending: true, at: new Date().toISOString() };
  S.chat.push(reply);
  const k = S.chat.length - 1;
  const paint = repaintChats;
  const busyUi = on => { for (const c of document.querySelectorAll('.composer')) c.classList.toggle('on', on); for (const b of document.querySelectorAll('#sendBtn, #assistSend')) { b.classList.toggle('stop', on); b.setAttribute('aria-label', on ? 'Stop' : 'Send'); } };
  const ctl = S.abort = new AbortController();
  paint(); busyUi(true);
  try {
    const r = await fetch('/api/coach', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: S.chat.slice(0, -1).filter(m => !m.error).map(chatForServer), context: pageContext(), files: pics.map(p => ({ name: p.name, type: p.type, data: p.data })) }) });
    if (!r.ok) throw new Error(`Coach request failed (${r.status})`);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const ev = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
        if (ev.t === 'delta' || ev.t === 'step' || ev.t === 'reset') {
          if (ev.t === 'delta') reply.content += ev.text;
          else if (ev.t === 'reset') reply.content = '';
          else if (reply.steps?.at(-1) !== ev.text) (reply.steps ??= []).push(ev.text);
          for (const el of document.querySelectorAll(`[data-msg="${k}"]`)) { el.innerHTML = replyHtml(reply); const log = el.closest('.chat-log'); if (log) log.scrollTop = 1e9; }
        }
        else if (ev.t === 'actions') { reply.actions = ev.actions.map(a => ({ ...a, state: 'pending' })); }
        else if (ev.t === 'applied') { reply.applied = { results: ev.results, undo: ev.undo }; }
        else if (ev.t === 'remembered') { reply.remembered = ev.facts; S.memory = [...S.memory, ...ev.facts.map(text => ({ text, at: new Date().toISOString() }))]; }
        else if (ev.t === 'error') {
          reply.error = true;
          reply.content = ev.code === 'cancelled' ? (reply.content || 'Stopped.') : ev.code === 'setup' ? `**I don’t have an AI model yet.** Pick one in Settings › AI model, then ask me again.${offlineAnswer()}` : `**That didn’t work.** ${ev.message}${offlineAnswer()}`;
        }
      }
    }
  } catch (e) {
    if (ctl.signal.aborted) reply.content ||= 'Stopped.';
    else { reply.error = true; reply.content = `**I couldn’t reach JARVIS:** ${e.message}`; }
  } finally {
    reply.pending = false; S.busy = false; busyUi(false); paint(); saveChat();
    // Show the change everywhere straight away (Today, Goals…).
    if (reply.applied?.results?.some(r => r.ok)) load({ background: true });
    if (S.speakNext && !reply.error && reply.content) Voice.voiceReply(reply.content.replace(/\n+/g, ' ').slice(0, 700));
    S.speakNext = false;
  }
}

// Spotlight-style quick ask (⌘K).
let spotSel = -1;
function openSpot() { $('#spot').hidden = false; $('#spotInput').value = ''; spotSel = -1; renderSpot(); $('#spotInput').focus(); }
const closeSpot = () => { $('#spot').hidden = true; };
function renderSpot() {
  const q = $('#spotInput').value.trim().toLowerCase();
  const items = SUGGESTIONS.filter(s => !q || s.toLowerCase().includes(q));
  const it = q ? parseIntent(q) : null;
  const hint = it && it.kind !== 'ask' ? `<div class="spot-hint">↵ ${esc({ nav: 'Open page', action: 'Do it now', info: 'Answer', task: 'Add to plan', done: 'Mark done', skip: 'Skip today', focus: 'Start focus timer' }[it.kind] ?? 'Run')}</div>` : '';
  $('#spotSugg').innerHTML = hint + (items.map((s, k) => `<button data-cmd="${esc(s)}" class="${k === spotSel ? 'sel' : ''}">${esc(s)}</button>`).join('') || (hint ? '' : '<div class="note" style="padding:8px 12px;margin:0">Press Return to ask JARVIS</div>'));
}
// ---------- JARVIS on every page: a chat drawer that knows which page (and goal or project) you're looking at ----------
const ASSIST_CHIPS = {
  command: ['What’s next?', 'How’s my day looking?', 'What should I focus on this week?'],
  today: ['What’s next?', 'Move my study to after dinner', 'What can I drop today?'],
  school: ['What’s due soon?', 'How should I prepare for the next exam?'],
  goals: ['Which goal needs attention first?', 'Explain this goal in depth', 'Plan my week around my goals'],
  projects: ['How is this project doing?', 'What should I do next on it?', 'Summarise the team chats'],
  inbox: ['What actually needs me?', 'Draft replies for what needs one', 'Anything urgent in my chats?'],
  body: ['How hard should I train today?', 'How can I sleep better?'],
  settings: ['What can you do?', 'What do I still need to set up?'],
};
function pageContext() {
  const parts = [`the ${TITLES[S.tab] ?? S.tab} page of JARVIS`];
  if (S.tab === 'goals' && S.goalOpen) { const g = S.life.goals.find(x => x.id === S.goalOpen); if (g) parts.push(`goal "${g.title}" (${g.status}${g.due ? `, due ${g.due}` : ''})${g.ai?.summary ? `: ${g.ai.summary}` : ''}`); }
  if (S.tab === 'projects') { const p = S.life.projects.find(x => x.id === S.projOpen) ?? S.life.projects[0]; if (p) parts.push(`project "${p.name}" (${p.status})${p.ai?.summary ? `: ${p.ai.summary}` : ''}`); }
  if (S.tab === 'today') parts.push(`the plan for ${planDate()}`);
  if (S.tab === 'body' && S.m?.days.length) parts.push(`WHOOP ${S.bodyTab} for ${day().date}`);
  if (S.sheet) parts.push(`an open panel: ${S.sheet}`);
  return parts.join('; ');
}
function openAssist(focus = true) {
  const a = $('#assist');
  a.hidden = false; document.body.classList.add('assist-open');
  renderAssist();
  if (focus) setTimeout(() => $('#assistIn')?.focus(), 50);
}
function closeAssist() { $('#assist').hidden = true; document.body.classList.remove('assist-open'); }
// The side panel's welcome: a big orb, one question, and four starters.
function assistHero() {
  const starters = [
    ['✦', 'Explain this page', `What everything on ${TITLES[S.tab] ?? 'this page'} means`, 'q', '✦ Explain this page'],
    ['→', 'What’s next?', 'Right now and the rest of today', 'q', 'What’s next?'],
    ['✎', 'Change my plan', 'Move, add or skip anything', 'fill', 'Move my '],
    ['⇪', 'Read a file', 'PDF, Word, Excel, photos…', 'file', ''],
  ];
  return `<div class="as-hero"><div class="as-orb"><span class="orb big"></span></div>
    <p class="eyebrow">${esc(TITLES[S.tab] ?? 'JARVIS')} · ready</p>
    <h2>What can I <em>do</em> for you?</h2>
    <p class="as-sub">Ask anything, change your day, or drop in a file. I’ll do it straight away.</p>
    <div class="as-starters">${starters.map(([i, t, s, kind, v]) => `<button ${kind === 'q' ? `data-assist-q="${esc(v)}"` : kind === 'fill' ? `data-assist-fill="${esc(v)}"` : 'data-attach'}><span class="si">${i}</span><b>${esc(t)}</b><small>${esc(s)}</small></button>`).join('')}</div></div>`;
}
const assistLogHtml = () => (S.chat.length ? chatLogHtml() : assistHero());
function renderAssist() {
  if ($('#assist').hidden) return;
  $('#assistCtx').textContent = `On ${TITLES[S.tab] ?? 'JARVIS'}`;
  $('#assistLog').innerHTML = assistLogHtml();
  renderAttachments();
  $('#assistLog').scrollTop = 1e9;
  $('#assistChips').innerHTML = assistChipsHtml();
}
const assistChipsHtml = () => (S.chat.length && !S.busy ? ['✦ Explain this page', ...(ASSIST_CHIPS[S.tab] ?? [])].slice(0, 2).map(q => `<button data-assist-q="${esc(q)}">${esc(q)}</button>`).join('') : '');
// ---------- photos in chat: attach, paste or drop; shrunk on this device before sending ----------
// ---------- files in chat: any type. Pictures are shrunk on this device; everything else goes as it is. ----------
const FILE_ICON = { pdf: '📕', document: '📄', spreadsheet: '📊', slides: '📽', text: '📝', audio: '🎧', video: '🎬', archive: '🗜', other: '📎' };
const fileKind = f => /^image\//.test(f.type) ? 'image' : f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ? 'pdf' : /\.(docx?|rtf|odt|pages)$/i.test(f.name) ? 'document'
  : /\.(xlsx?|numbers|ods|csv)$/i.test(f.name) ? 'spreadsheet' : /\.(pptx?|key|odp)$/i.test(f.name) ? 'slides' : /^audio\//.test(f.type) ? 'audio' : /^video\//.test(f.type) ? 'video'
  : /^text\//.test(f.type) || /\.(txt|md|json|js|py|html?|css|java|c|cpp|ts|sql|tex)$/i.test(f.name) ? 'text' : 'other';
const readB64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = no; r.readAsDataURL(f); });
async function addFiles(files) {
  S.pending ??= [];
  for (const f of [...files].slice(0, 8 - S.pending.length)) {
    if (f.size > 50 * 1024 * 1024) { toast(`${f.name} is bigger than 50 MB.`, 'bad'); continue; }
    const kind = fileKind(f);
    if (kind === 'image' && !/gif|svg/.test(f.type)) {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(f); });
      const shrink = (max, q) => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
      S.pending.push({ kind, type: 'image/jpeg', data: shrink(1600, 0.85).split(',')[1], thumb: shrink(240, 0.7), name: f.name.replace(/\.\w+$/, '.jpg') });
    } else S.pending.push({ kind, type: f.type || 'application/octet-stream', data: await readB64(f), name: f.name, size: f.size });
  }
  renderAttachments();
  if (S.tab !== 'coach' && $('#assist').hidden) openAssist();
}
const addImages = addFiles;
// Keeps files in JARVIS (Files page) without starting a chat.
async function uploadToLibrary(list) {
  const files = [];
  for (const f of [...list].slice(0, 20)) { if (f.size > 50 * 1024 * 1024) { toast(`${f.name} is bigger than 50 MB.`, 'bad'); continue; } files.push({ name: f.name, type: f.type || 'application/octet-stream', data: await readB64(f) }); }
  if (!files.length) return;
  toast(`Adding ${files.length} file${files.length > 1 ? 's' : ''}…`);
  const r = await post('/api/files', { files });
  if (r.error) { toast(r.error, 'bad'); return; }
  S.data.files = r.files;
  toast(`${r.saved.length} file${r.saved.length === 1 ? '' : 's'} added to Files.${r.errors.length ? ` ${r.errors.join(' ')}` : ''}`);
  if (S.tab !== 'files') location.hash = 'files'; else render();
}
function renderAttachments() {
  for (const row of document.querySelectorAll('.att-row')) row.innerHTML = (S.pending ?? []).map((p, k) => `<span class="att ${p.thumb ? '' : 'doc'}">${p.thumb ? `<img src="${p.thumb}" alt="">` : `<span class="att-doc">${FILE_ICON[p.kind] ?? '📎'}<b>${esc(p.name)}</b></span>`}<button data-att-del="${k}" aria-label="Remove">✕</button></span>`).join('');
}

// Paints every open chat (the Coach page and the drawer share one conversation).
function repaintChats() {
  for (const log of document.querySelectorAll('.chat-log')) { log.innerHTML = log.id === 'assistLog' ? assistLogHtml() : chatLogHtml(); log.scrollTop = 1e9; }
  if (!$('#assist').hidden) $('#assistChips').innerHTML = assistChipsHtml();
}
function askFromAnywhere(text) {
  closeSpot();
  // On the Coach page the big chat answers; everywhere else the drawer opens over the page you're on.
  if (S.tab !== 'coach') openAssist(false);
  sendChat(text);
}

function speak() {
  const synth = window.speechSynthesis;
  if (!synth || !S.m?.days.length) return;
  if (synth.speaking) { synth.cancel(); return; }
  const u = new SpeechSynthesisUtterance(I.briefing(S.m, S.i).speech.replace(/(\d)%/g, '$1 percent').replace(/(\d)–(\d)/g, '$1 to $2'));
  const voices = synth.getVoices();
  u.voice = voices.find(v => /Daniel/.test(v.name)) ?? voices.find(v => v.lang === 'en-GB') ?? null;
  synth.speak(u);
}

// ---------- events ----------
function go(i) { S.i = Math.max(0, Math.min(last(), i)); render(); }
$('#prevDay').onclick = () => go(S.i - 1);
$('#nextDay').onclick = () => go(S.i + 1);
$('#todayBtn').onclick = () => go(last());
$('#syncBtn').onclick = () => doSync();
$('#searchBtn')?.addEventListener('click', () => openAssist());
$('#assistFab').onclick = () => ($('#assist').hidden ? openAssist() : closeAssist());
$('#assistClose').onclick = closeAssist;
$('#fileIn').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
$('#libIn').addEventListener('change', e => { uploadToLibrary(e.target.files); e.target.value = ''; });
document.addEventListener('paste', e => { const files = [...(e.clipboardData?.files ?? [])]; if (files.length && e.target.closest?.('#chatIn, #assistIn, #homeAsk, .composer')) { e.preventDefault(); addFiles(files); } });
// Drop files on a chat to send them, on the Files page to keep them, anywhere else to keep them too.
document.addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); document.body.classList.add('dropping'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', e => {
  document.body.classList.remove('dropping');
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  if (e.target.closest?.('.composer, .chat, .assist, .home-ask')) addFiles(e.dataTransfer.files); else uploadToLibrary(e.dataTransfer.files);
});
$('#assistNew').onclick = () => { if (!S.busy) { S.chat = []; saveChat(); repaintChats(); } };
$('#assistSend').onclick = () => { if (S.busy) { S.abort?.abort(); return; } const v = $('#assistIn').value.trim(); if (v) { $('#assistIn').value = ''; chatOrCommand(v); } };
$('#explainBtn')?.addEventListener('click', () => askFromAnywhere(EXPLAIN_PAGE[S.tab] ?? 'Explain what I’m looking at.'));
$('#assist').addEventListener('click', e => { const fill = e.target.closest('[data-assist-fill]')?.dataset.assistFill; if (fill) { const i = $('#assistIn'); i.value = fill; i.focus(); i.setSelectionRange(fill.length, fill.length); return; } const q = e.target.closest('[data-assist-q]')?.dataset.assistQ; if (q) { e.stopPropagation(); askFromAnywhere(q.startsWith('✦') ? (EXPLAIN_PAGE[S.tab] ?? 'Explain what I’m looking at.') : q); } });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); });
$('#spot').addEventListener('click', e => { if (e.target.id === 'spot') closeSpot(); });
$('#spotInput').addEventListener('input', () => { spotSel = -1; renderSpot(); });
$('#spotInput').addEventListener('keydown', e => {
  const items = [...document.querySelectorAll('#spotSugg button')];
  if (e.key === 'Escape') closeSpot();
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); spotSel = items.length ? (spotSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length : -1; renderSpot(); }
  else if (e.key === 'Enter') { const t = spotSel >= 0 ? items[spotSel]?.dataset.cmd : e.target.value; if (t?.trim()) handleCommand(t); }
});
window.addEventListener('hashchange', () => { const prevTab = S.tab; parseHash(); stopBreath(); render(); if (prevTab !== S.tab) window.scrollTo({ top: 0 }); });
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#assist').hidden ? openAssist() : closeAssist(); return; }
  if (e.key === '/' && !e.target.closest('input, textarea, select') && $('#assist').hidden) { e.preventDefault(); openAssist(); return; }
  if (e.target.id === 'assistIn' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value.trim(); if (v) { e.target.value = ''; chatOrCommand(v); } return; }
  if (e.key === 'Escape' && !$('#assist').hidden && !S.sheet) { closeAssist(); return; }
  if (e.target.id === 'homeAsk' && e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); if (v) { e.target.value = ''; chatOrCommand(v); } return; }
  if (e.target.id === 'cmdIn' && e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); if (v) { e.target.value = ''; handleCommand(v); } return; }
  if (e.target.id === 'chatIn' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value; e.target.value = ''; e.target.style.height = ''; chatOrCommand(v); return; }
  if (e.key === 'Escape' && S.sheet) { closeSheet(); return; }
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || S.tab !== 'body') return;
  if (e.key === 'ArrowLeft') go(S.i - 1);
  else if (e.key === 'ArrowRight') go(S.i + 1);
  else if (e.key === 't') go(last());
});
// In the coach, plain questions go to the chat; commands ("remind me…", "play music") run straight away.
function chatOrCommand(v) { if (S.pending?.length) return askFromAnywhere(v); const it = parseIntent(v); if (it.kind === 'ask') askFromAnywhere(v); else handleCommand(v); }
document.addEventListener('change', async e => {
  const d = e.target.dataset;
  if (d.goalDue) { const g = S.life.goals.find(x => x.id === d.goalDue); if (e.target.value) g.due = e.target.value; else delete g.due; render(); saveLife(); }
  if (d.nextDue) { const [pid, k] = d.nextDue.split(':'); const pr = S.life.projects.find(x => x.id === pid); pr.next[+k] = { ...projNext(pr.next[+k]), due: e.target.value || null }; render(); saveLife(); }
});
document.addEventListener('input', e => {
  if (e.target.dataset.r && S.rEdit) routineSet(e.target.dataset.r, e.target.value);
  if (e.target.id === 'fileQ') { S.fileQ = e.target.value; const pos = e.target.selectionStart; render(); const el = $('#fileQ'); el?.focus(); el?.setSelectionRange(pos, pos); }
});
document.addEventListener('change', e => {
  const d = e.target.dataset;
  if (d.r && S.rEdit) routineSet(d.r, e.target.value);
  if (d.rDay && S.rEdit) { const [sec, k, day] = d.rDay.split(':'); const x = S.rEdit[sec][+k]; x.days = e.target.checked ? [...new Set([...x.days, +day])] : x.days.filter(v => v !== +day); }
  if (d.rEither && S.rEdit) S.rEdit.recovery[+d.rEither].either = e.target.checked;
});
document.addEventListener('input', e => { if (e.target.id === 'chatIn') { e.target.style.height = 'auto'; e.target.style.height = `${e.target.scrollHeight}px`; } });

// Drag to reorder dashboard tiles in the Customise sheet.
let dragKey = null;
document.addEventListener('dragstart', e => { const r = e.target.closest?.('[data-cust]'); if (r) { dragKey = r.dataset.cust; r.classList.add('dragging'); } });
document.addEventListener('dragend', e => { e.target.closest?.('[data-cust]')?.classList.remove('dragging'); dragKey = null; });
document.addEventListener('dragover', e => { if (dragKey && e.target.closest?.('.cust-row.on')) e.preventDefault(); });
document.addEventListener('drop', e => {
  const r = e.target.closest?.('.cust-row.on'); if (!dragKey || !r) return;
  e.preventDefault();
  const from = P.tiles.indexOf(dragKey), to = P.tiles.indexOf(r.dataset.cust);
  if (from >= 0 && to >= 0 && from !== to) { P.tiles.splice(to, 0, P.tiles.splice(from, 1)[0]); savePrefs(); renderSheet(); render(); }
});

const val = id => $(`#${id}`)?.value?.trim() ?? '';
document.addEventListener('click', async e => {
  if (S.busy && e.target.closest('#sendBtn')) { S.abort?.abort(); return; }
  if (e.target.closest('#sendBtn')) { const inp = $('#chatIn'); const v = inp.value; inp.value = ''; inp.style.height = ''; chatOrCommand(v); return; }
  if (e.target.closest('[data-attach]')) { $('#fileIn').click(); return; }
  const del = e.target.closest('[data-att-del]'); if (del) { S.pending.splice(+del.dataset.attDel, 1); renderAttachments(); return; }
  const gl = e.target.closest('[data-google-login]');
  if (gl && S.phone.local) { e.preventDefault(); const r = await post('/api/google/open', {}); toast(r.error ?? 'Google sign-in opened in your browser. Finish there; JARVIS picks it up automatically.'); setTimeout(load, 60_000); return; }
  const t = e.target.closest('[data-sheet],[data-tab],[data-more],[data-act],[data-ask],[data-cmd],[data-range],[data-metric],[data-day],[data-tile-toggle],[data-tile-move],[data-breath],[data-tick],[data-item],[data-goal-status],[data-goal-prog],[data-proj-done],[data-forget],[data-mail-remove],[data-mail-filter],[data-mail-acct],[data-inbox],[data-watch],[data-run],[data-feature],[data-work-day],[data-plan-date],[data-sug],[data-defer],[data-skip-un],[data-focus],[data-task-from],[data-open-chat],[data-act-week],[data-tu-del],[data-rt-tab],[data-r-add],[data-r-del],[data-r-toggle],[data-rem-tick],[data-goal-open],[data-goal-filter],[data-goal-set],[data-ms],[data-merge],[data-proj-open],[data-proj-tab],[data-proj-jump],[data-goal-jump],[data-task-done],[data-undo],[data-sc-del],[data-home-q],[data-file-del]');
  if (!t || t === document.body || t === document.documentElement) return;
  if (!t) return;
  const ds = t.dataset;
  if (ds.ask) return askFromAnywhere(ds.ask);
  if (ds.cmd) return handleCommand(ds.cmd);
  if (ds.tick) { e.stopPropagation(); const date = planDate(), it = dayPlan(date).items.find(i => i.id === ds.tick); if (it) { await setDone(date, it, !it.done); render(); } return; }
  if (ds.sheet != null) { if (ds.sheet) openSheet(ds.sheet); return; }
  if (ds.item) { openSheet(`item:${ds.item}`); return; }
  if (ds.tab) { location.hash = ds.tab; return; }
  if (ds.more) { S.bodyTab = ds.more; if (S.tab !== 'body') location.hash = 'body'; else render(); return; }
  if (ds.range != null) { S.trendN = +ds.range; render(); return; }
  if (ds.metric) { S.trendKey = ds.metric; render(); return; }
  if (ds.day != null && ds.day !== '') { S.i = +ds.day; S.bodyTab = 'overview'; if (S.tab !== 'body') location.hash = 'body'; else render(); return; }
  if (ds.planDate) { S.planDate = ds.planDate === L.localDate() ? null : ds.planDate; render(); return; }
  if (ds.actWeek) { S.actWeek = Math.max(0, S.actWeek + +ds.actWeek); render(); return; }
  if (ds.goalStatus) { const g = S.life.goals.find(x => x.id === ds.goalStatus); g.status = { todo: 'doing', doing: 'done', done: 'todo' }[g.status] ?? 'todo'; render(); saveLife(); return; }
  if (ds.goalProg) { const g = S.life.goals.find(x => x.id === ds.goalProg); g.progress[0] = Math.max(0, Math.min(g.progress[1], g.progress[0] + +ds.dir)); if (g.progress[0] === g.progress[1]) g.status = 'done'; else if (g.progress[0] > 0 && g.status === 'todo') g.status = 'doing'; render(); saveLife(); return; }
  if (ds.projDone) { const [pid, k] = ds.projDone.split(':'); const pr = S.life.projects.find(x => x.id === pid); const done = projNext(pr.next.splice(+k, 1)[0]); render(); saveLife(); toast(`Done: ${done.text}`); return; }
  if (ds.sug) { t.disabled = true; const r = await post('/api/suggestion', { id: ds.sug, approve: ds.ok === '1' }); if (r.error) { toast(r.error, 'bad'); } else { toast(ds.ok === '1' ? 'Updated.' : 'Dismissed.'); } await load(); return; }
  if (ds.defer) { // move an unplaced block to tomorrow as a task
    const date = planDate(); S.tasks = (await post('/api/task', { task: { title: ds.title, date: addDays(date, 1), mins: +ds.mins } })).tasks;
    S.overrides = (await post('/api/override', { date, id: ds.defer, skip: true })).overrides; render(); toast(`Moved ${ds.title} to tomorrow.`); return;
  }
  if (ds.skipUn) { S.overrides = (await post('/api/override', { date: planDate(), id: ds.skipUn, skip: true })).overrides; render(); return; }
  if (ds.focus) { const it = dayPlan().items.find(i => i.id === ds.focus); const r = await post('/api/action', { action: { type: 'timer', minutes: Math.max(5, (it?.end ?? 0) - nowMin()), label: `Focus: ${it?.title ?? ''}` } }); toast(r.error ?? r.message); return; }
  if (ds.taskFrom) { S.tasks = (await post('/api/task', { task: { title: ds.taskFrom, date: ds.due && ds.due >= L.localDate() ? ds.due : L.localDate(), deadline: ds.due || null, mins: 30 } })).tasks; t.disabled = true; t.textContent = '✓ Added to your plan'; return; }
  if (ds.openChat) {
    const k = ds.openChat;
    if (S.openChats.has(k)) S.openChats.delete(k); else { S.openChats.add(k); if (!S.chatRaw?.[k]) post('/api/chat', { key: k }).then(r => { (S.chatRaw ??= {})[k] = r.messages ?? []; render(); }); }
    render(); return;
  }
  if (ds.tuDel != null) { classesFromForm(); S.life.lessons.splice(+ds.tuDel, 1); renderSheet(); return; }
  if (ds.rtTab) { S.rTab = ds.rtTab; renderSheet(); return; }
  if (ds.fileDel) { const f = (S.data.files ?? []).find(x => x.id === ds.fileDel); if (!confirm(`Delete “${f?.name}” from JARVIS?`)) return; S.data.files = (await post('/api/files/delete', { id: ds.fileDel })).files; render(); return; }
  if (ds.homeQ) { chatOrCommand(ds.homeQ); return; }
  if (ds.scDel != null) {
    const e = S.data.schoolCal.events[+ds.scDel]; if (!e || !confirm(`Remove “${e.title}” on ${e.start}?`)) return;
    const r = await post('/api/action', { action: { type: 'app', kind: 'school_event', op: 'remove', date: e.start, title: e.title } });
    await load({ background: true }); renderSheet(); toastUndo(r.error ?? r.message, r.undo); return;
  }
  if (ds.undo) {
    t.disabled = true; const r = await post('/api/undo', { id: ds.undo });
    for (const m of S.chat) if (m.applied?.undo === ds.undo) m.applied.undone = true;
    saveChat(); repaintChats(); await load({ background: true }); toast(r.error ?? r.message, r.error ? 'bad' : ''); return;
  }
  if (ds.taskDone) { const x = S.tasks.find(y => y.id === ds.taskDone); if (x) { S.tasks = (await post('/api/task', { task: { ...x, done: true } })).tasks; render(); toast(`Done: ${x.title}`); } return; }
  if (ds.goalOpen != null) { S.goalOpen = ds.goalOpen || null; render(); if (matchMedia('(max-width: 900px)').matches) window.scrollTo({ top: 0 }); return; }
  if (ds.goalFilter) { S.goalFilter = ds.goalFilter; render(); return; }
  if (ds.goalSet) { const [id, st] = ds.goalSet.split(':'); const g = S.life.goals.find(x => x.id === id); g.status = st; render(); saveLife(); return; }
  if (ds.ms) { const [id, k] = ds.ms.split(':'); const m = S.life.goals.find(x => x.id === id)?.ai?.milestones?.[+k]; if (m) { m.done = !m.done; render(); saveLife(); } return; }
  if (ds.merge) {
    const [a, b] = ds.merge.split(':').map(id => S.life.goals.find(x => x.id === id));
    if (!confirm(`Merge “${b.title}” into “${a.title}”? Notes, dates and progress are combined; you can rename it afterwards.`)) { if (confirm('Mark these as different goals so JARVIS stops asking?')) { (S.life.notDuplicates ??= []).push(`${a.id}:${b.id}`); render(); saveLife(); } return; }
    const rank = { todo: 0, doing: 1, done: 2 };
    a.note = [a.note, b.note].filter(Boolean).join(' · ');
    if (rank[b.status] > rank[a.status]) a.status = b.status;
    if (b.due && (!a.due || b.due < a.due)) a.due = b.due;
    if (b.progress && (!a.progress || b.progress[1] > a.progress[1])) a.progress = b.progress;
    a.project ??= b.project;
    S.life.goals = S.life.goals.filter(x => x.id !== b.id); S.goalOpen = a.id; render(); saveLife(); toast('Merged.'); return;
  }
  if (ds.projOpen != null) { S.projOpen = ds.projOpen || null; S.projTab = 'overview'; render(); if (matchMedia('(max-width: 900px)').matches) window.scrollTo({ top: 0 }); return; }
  if (ds.projTab) { S.projTab = ds.projTab; render(); return; }
  if (ds.projJump) { S.projOpen = ds.projJump; S.projTab = 'overview'; location.hash = 'projects'; return; }
  if (ds.goalJump) { S.goalOpen = ds.goalJump; location.hash = 'goals'; return; }
  if (ds.rAdd) {
    if (ds.rAdd === 'habits') S.rEdit.habits.push({ id: '', title: '', slot: 'evening', mins: 10 });
    else if (ds.rAdd === 'recovery') S.rEdit.recovery.push({ id: '', title: '', days: [0, 1, 2, 3, 4, 5, 6], slot: 'evening', mins: 15 });
    else if (ds.rAdd === 'gym') S.rEdit.gym.push({ id: '', title: '', days: [0, 1, 2, 3, 4, 5, 6] });
    else { const [, d] = ds.rAdd.split(':'); S.rEdit.week[d].study.push({ subject: '', mins: 60 }); }
    renderSheet(); return;
  }
  if (ds.rDel) { const parts = ds.rDel.split(':'), k = +parts.pop(); let o = S.rEdit; for (const x of parts) o = o[x]; o.splice(k, 1); renderSheet(); return; }
  if (ds.rToggle) { const [sec, k] = ds.rToggle.split(':'); const x = S.rEdit[sec][+k]; x.off = !x.off; renderSheet(); return; }
  if (ds.remTick) { t.disabled = true; const r = await post('/api/reminder', { id: ds.remTick, completed: true }); if (r.error) toast(r.error, 'bad'); else { S.data.reminders = r.reminders; toast('Completed.'); render(); } return; }
  if (ds.feature) {
    const on = !S.life.settings.features?.[ds.feature]; t.classList.toggle('on', on); t.setAttribute('aria-checked', on);
    const r = await post('/api/features', { [ds.feature]: on });
    if (r.error) { toast(r.error, 'bad'); t.classList.toggle('on', !on); return; }
    S.life = r.life; toast(on && ['calendar', 'reminders', 'notes', 'messages'].includes(ds.feature) ? 'On. Allow it if macOS asks.' : on ? 'On.' : 'Off.'); setTimeout(() => load({ background: true }), 4000); return;
  }
  if (ds.workDay != null) { t.classList.toggle('on'); t.setAttribute('aria-pressed', t.classList.contains('on')); return; }
  if (ds.inbox) { S.inboxTab = ds.inbox; if (S.tab !== 'inbox') location.hash = 'inbox'; else render(); return; }
  if (ds.watch) { const w = new Set(S.life.settings.watchChats ?? []); w.has(ds.watch) ? w.delete(ds.watch) : w.add(ds.watch); S.life.settings.watchChats = [...w]; render(); await saveLife(); await load(); return; }
  if (ds.run) {
    const [k, j] = ds.run.split(':').map(Number), a = S.chat[k]?.actions?.[j]; if (!a || a.state !== 'pending') return;
    if (a.type === 'message' || a.type === 'call') { S.confirm = { action: a, chatRef: [k, j], contact: (await post('/api/contact', { name: a.to })).contact }; openSheet('confirm'); return; }
    a.state = 'running'; repaintChats();
    const r = await post('/api/action', { action: a });
    if (r.tasks) S.tasks = r.tasks;
    if (a.type === 'app') { if (r.undo) S.chat[k].applied = { results: [{ ok: !r.error, text: r.error ?? r.message }], undo: r.undo }; load({ background: true }); }
    a.state = r.error ? 'pending' : 'done'; a.result = r.error ?? r.message; saveChat(); repaintChats(); return;
  }
  if (ds.mailFilter) { S.mailFilter = ds.mailFilter; render(); return; }
  if (ds.mailAcct != null) { S.mailAcct = ds.mailAcct; render(); return; }
  if (ds.mailRemove) { if (confirm(`Disconnect ${ds.mailRemove} from JARVIS?`)) { S.mail.accounts = (await post('/api/mail/account', { email: ds.mailRemove, remove: true })).accounts; await load(); } return; }
  if (ds.forget != null) { S.memory = (await post('/api/memory', { forget: +ds.forget })).memory; render(); return; }
  if (ds.breath) { stopBreath(); S.breath = ds.breath; renderSheet(); return; }
  if (ds.tileToggle) { const k = ds.tileToggle; P.tiles = P.tiles.includes(k) ? P.tiles.filter(x => x !== k) : [...P.tiles, k]; savePrefs(); renderSheet(); render(); return; }
  if (ds.tileMove) { const a = P.tiles.indexOf(ds.tileMove), b = a + +ds.dir; if (a >= 0 && b >= 0 && b < P.tiles.length) { [P.tiles[a], P.tiles[b]] = [P.tiles[b], P.tiles[a]]; savePrefs(); renderSheet(); render(); } return; }
  const sheetId = () => S.sheet?.slice(S.sheet.indexOf(':') + 1);
  const busy = label => { t.disabled = true; t.textContent = label; };
  switch (ds.act) {
    case 'sync': doSync(); break;
    case 'fullSync': doSync(true); break;
    case 'report': printReport(); break;
    case 'speak': speak(); break;
    case 'speakBrief': Voice.speak(S.brief?.text ?? localInfo('brief')); break;
    case 'resetTiles': P.tiles = [...DEFAULT_TILES]; savePrefs(); renderSheet(); render(); break;
    case 'breathToggle': breathTimer ? stopBreath() : startBreath(); break;
    case 'newChat': if (!S.busy) { S.chat = []; saveChat(); repaintChats(); } break;
    case 'savePlan':
      P.plan = { sleepH: +$('#pSleep').value || 7.5, steps: +$('#pSteps').value || 8000, workouts: Math.max(1, Math.round(+$('#pWorkouts').value || 4)) };
      savePrefs(); $('#planState').textContent = 'Saved'; break;
    case 'saveGoogle': {
      const r = await post('/api/google/client', { client_id: $('#gcId').value, client_secret: $('#gcSecret').value });
      if (r.error) { $('#gcState').textContent = r.error; break; }
      await load(); break;
    }
    case 'setPin': { const r = await post('/api/phone/pin', { pin: $('#pinIn').value }); $('#pinState').textContent = r.error ?? 'PIN saved.'; if (!r.error) await load(); break; }
    case 'saveStrava': { const r = await post('/api/strava', { client_id: $('#svId').value, client_secret: $('#svSecret').value }); if (r.error) { $('#svState').textContent = r.error; break; } await load(); break; }
    case 'stravaRemove': if (confirm('Disconnect Strava?')) { await post('/api/strava', { remove: true }); await load(); } break;
    case 'saveWhoop': { const r = await post('/api/whoop', { id: $('#whId').value, secret: $('#whSecret').value }); if (r.error) { $('#whState').textContent = r.error; break; } await load(); break; }
    case 'removeWhoop': if (confirm('Disconnect WHOOP and delete the history JARVIS saved from it?')) { await post('/api/whoop', { remove: true }); S.i = null; await load(); } break;
    case 'saveWeb': { const r = await post('/api/web', { searx: $('#sxUrl').value }); $('#sxState').textContent = r.error ?? 'Saved.'; if (!r.error) S.data.web = r.web; break; }
    case 'buildHelper': { busy('Building… (about a minute)'); const r = await post('/api/helper/build', {}); if (r.error) { $('#helperState').textContent = r.error; t.disabled = false; t.textContent = 'Build the helper'; break; } toast('Helper built.'); await load(); break; }
    case 'saveCanvas': {
      $('#cvState').textContent = 'Connecting…';
      const r = await post('/api/canvas', { domain: $('#cvDomain').value, token: $('#cvToken').value });
      if (r.error) { $('#cvState').textContent = r.error; break; }
      await load(); break;
    }
    case 'macSync': busy('Syncing… (allow any macOS prompts)'); await post('/api/mac/sync', {}); await load(); break;
    case 'mailSync': busy('Syncing…'); await post('/api/mail/sync', {}); await load(); break;
    case 'routineSync': busy('Reading…'); await post('/api/routine/sync', {}); await load(); toast('Re-read your routine.'); break;
    case 'driveSync': busy('Syncing…'); { const r = await post('/api/drive/sync', {}); toast(r.error ?? `${r.files?.length ?? 0} recent Drive files.`); } await load(); break;
    case 'digests': busy('Summarising… (about a minute)'); await post('/api/digests', {}); await load(); break;
    case 'scan': busy('Checking…'); { const r = await post('/api/suggestions/scan', {}); toast(r.error ? `Couldn’t check: ${r.error}` : r.added ? `${r.added} new update${r.added > 1 ? 's' : ''} to review.` : 'Nothing new.'); } await load(); break;
    case 'saveSettings': {
      const set = { ...S.life.settings };
      for (const [k, id] of Object.entries({ wakeSchool: 'sWake', wakeOff: 'sWakeOff', leaveHome: 'sLeave', schoolStart: 'sSchool', schoolEnd: 'sSchoolEnd', homeBy: 'sHome', gymSchool: 'sGym', gymOff: 'sGymOff', dinner: 'sDinner', bedtime: 'sBed', briefTime: 'sBrief' })) if (val(id)) set[k] = val(id);
      set.workDays = [...document.querySelectorAll('#sDays .on')].map(x => +x.dataset.workDay);
      const redrawDay = !set.workDays.length !== !S.life.settings.workDays.length;
      S.life.settings = set;
      await saveLife(); if (redrawDay) render(); $('#setState').textContent = 'Saved. Your plan uses these times now.'; break;
    }
    case 'brief': { busy('Thinking…'); S.brief = (await post('/api/brief', {})).brief; render(); break; }
    case 'addAction': {
      const pr = S.life.projects.find(x => x.id === ds.proj), v = val(`na-${pr.id}`); if (!v) break;
      pr.next.push({ text: v, due: val(`nd-${pr.id}`) || null }); render(); saveLife(); break;
    }
    case 'cmd': { const v = $('#cmdIn').value.trim(); if (v) { $('#cmdIn').value = ''; handleCommand(v); } break; }
    case 'saveGoals': {
      const r = await fetch('/api/goals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goals: $('#goalsIn').value }) });
      S.goals = (await r.json()).goals; $('#goalsState').textContent = r.ok ? 'Saved' : 'Could not save'; break;
    }
    // plan item sheet
    case 'itemSave': { S.overrides = (await post('/api/override', { date: planDate(), id: sheetId(), start: val('itStart'), mins: +val('itMins') })).overrides; closeSheet(); render(); break; }
    case 'itemSkip': { S.overrides = (await post('/api/override', { date: planDate(), id: sheetId(), skip: true })).overrides; closeSheet(); render(); toast('Skipped for this day.'); break; }
    case 'itemReset': { S.overrides = (await post('/api/override', { date: planDate(), id: sheetId(), clear: true })).overrides; closeSheet(); render(); break; }
    case 'itemDone': { const date = planDate(), it = dayPlan(date).items.find(i => i.id === sheetId()); if (it) await setDone(date, it, !it.done); closeSheet(); render(); break; }
    case 'itemFocus': { const it = dayPlan().items.find(i => i.id === sheetId()); const r = await post('/api/action', { action: { type: 'timer', minutes: it?.mins || 25, label: `Focus: ${it?.title ?? ''}` } }); toast(r.error ?? r.message); closeSheet(); break; }
    case 'itemTomorrow': {
      const date = planDate(), plan = dayPlan(date), it = plan.items.find(i => i.id === sheetId()) ?? plan.unplaced.find(i => i.id === sheetId());
      if (!it) break;
      S.tasks = (await post('/api/task', { task: { title: it.title, date: addDays(date, 1), start: it.allDay ? null : hm(it.start), mins: it.mins || 30 } })).tasks;
      S.overrides = (await post('/api/override', { date, id: it.id, skip: true })).overrides; closeSheet(); render(); toast(`Moved ${it.title} to tomorrow.`); break;
    }
    // tasks
    case 'taskSave': {
      const id = ds.id, old = S.tasks.find(x => x.id === id) ?? {};
      const r = await post('/api/task', { task: { ...old, id: id === 'new' ? undefined : id, title: val('tkTitle'), date: val('tkDate'), start: val('tkStart') || null, mins: +val('tkMins') || 30, deadline: val('tkDeadline') || null, goalId: val('tkGoal') || null, project: val('tkProject') || null } });
      if (r.error) { $('#tkState').textContent = r.error; break; }
      S.tasks = r.tasks; closeSheet(); render(); toast('Saved. It’s in your plan.'); break;
    }
    case 'taskToggle': { const x = S.tasks.find(y => y.id === ds.id); S.tasks = (await post('/api/task', { task: { ...x, done: !x.done } })).tasks; closeSheet(); render(); break; }
    case 'taskDelete': if (confirm('Delete this task?')) { S.tasks = (await post('/api/task', { delete: ds.id })).tasks; closeSheet(); render(); } break;
    // goals
    case 'goalSave': {
      const title = val('glTitle'); if (!title) break;
      const p0 = val('glP0'), p1 = val('glP1');
      const g = ds.id === 'new' ? (S.life.goals.push({ id: `g${Date.now().toString(36)}` }), S.life.goals.at(-1)) : S.life.goals.find(x => x.id === ds.id);
      Object.assign(g, { title, cat: val('glCat'), status: val('glStatus'), note: val('glNote') });
      for (const [k, v] of [['start', val('glStart')], ['due', val('glDue')]]) if (v) g[k] = v; else delete g[k];
      if (p1) g.progress = [Math.min(+p0 || 0, +p1), +p1]; else delete g.progress;
      await saveLife(); closeSheet(); render(); break;
    }
    case 'goalDelete': if (confirm('Delete this goal?')) { S.life.goals = S.life.goals.filter(x => x.id !== ds.id); await saveLife(); closeSheet(); render(); } break;
    case 'goalTask': { const g = S.life.goals.find(x => x.id === ds.id); location.hash = `today/${encodeURIComponent('task:new')}`; setTimeout(() => { $('#tkTitle').value = `Work on: ${g.title}`; $('#tkGoal').value = g.id; }, 50); break; }
    // projects
    case 'projectSave': {
      const name = val('pjName'); if (!name) break;
      const p = ds.id === 'new' ? (S.life.projects.push({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || `p${Date.now().toString(36)}`, next: [] }), S.life.projects.at(-1)) : S.life.projects.find(x => x.id === ds.id);
      Object.assign(p, { name, kind: val('pjKind') || 'Project', status: val('pjStatus') || 'building', url: val('pjUrl'), about: val('pjAbout') });
      if ($('#pjGroups')) {
        const groups = val('pjGroups').split('\n').map(x => x.trim()).filter(Boolean);
        S.life.projectGroups = { ...(S.life.projectGroups ?? {}), [p.id]: groups };
        if (!groups.length) delete S.life.projectGroups[p.id];
      }
      await saveLife(); closeSheet(); render(); break;
    }
    case 'projectDelete': if (confirm('Delete this project?')) { S.life.projects = S.life.projects.filter(x => x.id !== ds.id); await saveLife(); closeSheet(); render(); } break;
    // routine editor
    case 'routineSave': {
      const R = S.rEdit; if (!R) break;
      const keep = (list, pre) => list.filter(x => x.title?.trim()).map(x => ({ ...x, title: x.title.trim(), id: `${pre}:${slugId(x.title)}` }));
      const routine = { week: Object.fromEntries(Object.entries(R.week).map(([d, w]) => [d, { ...w, study: w.study.filter(x => x.subject?.trim() && x.mins > 0) }])), habits: keep(R.habits, 'habit'), recovery: keep(R.recovery, 'rec'), gym: keep(R.gym, 'gym') };
      const prefs = Object.fromEntries([...routine.habits, ...routine.recovery].map(x => [x.id, { slot: x.slot, mins: x.mins, time: x.time, off: x.off }]));
      busy('Saving…');
      const r = await post('/api/routine', { routine, prefs });
      if (r.error) { $('#reState').textContent = r.error; t.disabled = false; t.textContent = 'Save routine'; break; }
      S.data.routine = r.routine; S.rEdit = null; S.sheet = null; history.replaceState(null, '', `#${S.tab}`); renderSheet(); await load(); toast('Routine saved. Your plan is updated.'); break;
    }
    case 'routineDiscard': closeSheet(); break;
    case 'togglePast': S.showPast = !S.showPast; render(); break;
    case 'libAdd': $('#libIn').click(); break;
    case 'homeAsk': { const v = val('homeAsk'); if (v) { $('#homeAsk').value = ''; chatOrCommand(v); } break; }
    case 'scAdd': {
      const date = val('scStart'), title = val('scTitle'); if (!date || !title) { toast('Pick a date and type what it is.'); break; }
      const r = await post('/api/action', { action: { type: 'app', kind: 'school_event', op: 'add', date, end: val('scEnd') || null, title, eventType: val('scType') } });
      await load({ background: true }); renderSheet(); toastUndo(r.error ?? r.message, r.undo); break;
    }
    case 'evSave': {
      const d = val('evDate'), title = val('evTitle'); if (!title || !d) { $('#evState').textContent = 'Add a title and a day.'; break; }
      busy('Adding…'); const r = await post('/api/action', { action: { type: 'event', title, start: new Date(`${d}T${val('evStart') || '09:00'}`).toISOString(), end: new Date(`${d}T${val('evEnd') || '10:00'}`).toISOString() } });
      if (r.error) { $('#evState').textContent = r.error; t.disabled = false; t.textContent = 'Add to Calendar'; break; }
      closeSheet(); post('/api/mac/sync', {}).then(() => load({ background: true })); toast(r.message); break;
    }
    case 'pfSave': Object.assign(S.life.person, { name: val('pfName'), short: val('pfShort'), kind: val('pfKind'), stage: val('pfStage'), place: val('pfPlace'), city: val('pfCity'), mission: val('pfMission') }); nameSchoolPage(); await saveLife(); closeSheet(); render(); toast('Saved.'); break;
    case 'enrich': { await post('/api/enrich', {}); S.data.enrich = { ...(S.data.enrich ?? {}), running: true }; render(); toast('JARVIS is writing up your goals and projects. This takes a couple of minutes.');
      const poll = setInterval(async () => { await load({ background: true }); if (!S.data.enrich?.running) { clearInterval(poll); toast(S.data.enrich?.error ? `Write-ups failed: ${S.data.enrich.error}` : 'Write-ups updated.'); } }, 15_000); break; }
    // reminders
    case 'remSave': {
      const date = val('rmDate'), time = val('rmTime');
      const body = { ...(ds.id === 'new' ? { list: val('rmList') } : { id: ds.id }), title: val('rmTitle'), notes: val('rmNotes'), ...(date ? { due: time ? `${date}T${time}` : date } : {}) };
      if (!body.title) { $('#rmState').textContent = 'Give it a title.'; break; }
      busy('Saving…'); const r = await post('/api/reminder', body);
      if (r.error) { $('#rmState').textContent = r.error; t.disabled = false; t.textContent = 'Save'; break; }
      S.data.reminders = r.reminders; closeSheet(); render(); toast('Saved to Reminders.'); break;
    }
    case 'remDone': { busy('…'); const r = await post('/api/reminder', { id: ds.id, completed: true }); if (!r.error) S.data.reminders = r.reminders; closeSheet(); render(); break; }
    case 'remDelete': if (confirm('Delete this reminder from Reminders on all your devices?')) { busy('Deleting…'); const r = await post('/api/reminder', { id: ds.id, delete: true }); if (!r.error) S.data.reminders = r.reminders; closeSheet(); render(); } break;
    // classes
    case 'tuAdd': classesFromForm(); S.life.lessons.push({ id: `t${Date.now().toString(36)}`, name: '', days: [], start: '19:00', mins: 60 }); renderSheet(); break;
    case 'tuSave': classesFromForm(); S.life.lessons = S.life.lessons.filter(x => x.name && x.days.length); await saveLife(); closeSheet(); render(); toast('Saved. Your plans include them.'); break;
    // message / call confirmation
    case 'confirmGo': {
      const c = S.confirm; if (!c?.contact) break;
      const action = { ...c.action, ...(c.action.type === 'message' ? { text: $('#cfText').value } : {}), confirmed: true };
      busy(action.type === 'message' ? 'Sending…' : 'Calling…');
      const r = await post('/api/action', { action });
      if (c.chatRef) { const a = S.chat[c.chatRef[0]]?.actions?.[c.chatRef[1]]; if (a) { a.state = r.error ? 'pending' : 'done'; a.result = r.error ?? r.message; saveChat(); } }
      S.confirm = null; closeSheet(); toast(r.error ?? r.message, r.error ? 'bad' : ''); repaintChats(); break;
    }
  }
});
function classesFromForm() {
  S.life.lessons ??= [];
  document.querySelectorAll('[data-tu]').forEach(el => { const [k, f] = el.dataset.tu.split(':'); const t = S.life.lessons[+k]; if (t) t[f] = f === 'mins' ? +el.value || 60 : el.value.trim(); });
  S.life.lessons.forEach((t, k) => { t.days = [...document.querySelectorAll(`[data-tu-day^="${k}:"]`)].filter(x => x.checked).map(x => +x.dataset.tuDay.split(':')[1]); });
}
const tipEl = $('#tip');
document.addEventListener('mousemove', e => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tipEl.classList.remove('on'); return; }
  tipEl.textContent = t.dataset.tip; tipEl.classList.add('on');
  tipEl.style.left = `${Math.min(e.clientX + 14, innerWidth - tipEl.offsetWidth - 8)}px`;
  tipEl.style.top = `${Math.min(e.clientY + 14, innerHeight - tipEl.offsetHeight - 8)}px`;
});

// ---------- start ----------
document.addEventListener('jarvis:setup', () => render());
document.addEventListener('jarvis:ready', async () => { location.hash = 'command'; await load(); });
document.addEventListener('jarvis:ai', e => { S.data.ai = e.detail; if (!S.data.setup) renderChrome(); });
Voice.initVoice(text => handleCommand(text, { voice: true }));
Voice.bindMic($('#railMic'));
Voice.bindMic($('#spotMic'));
Voice.bindMic($('#assistMic'));
// Mic buttons inside pages are re-drawn on every render, so bind them as they appear.
new MutationObserver(() => { for (const id of ['coreMic', 'cmdMic', 'chatMic', 'homeMic']) { const el = document.getElementById(id); if (el && !el.dataset.bound) { el.dataset.bound = '1'; Voice.bindMic(el); } } }).observe($('#view'), { childList: true, subtree: true });
setInterval(() => { const el = $('#railClock'); if (el) el.textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }, 1000);
(async () => {
  parseHash();
  const sv = new URLSearchParams(location.search).get('strava');
  if (sv) { history.replaceState(null, '', `/${location.hash}`); S.notice = sv === 'ok' ? 'Strava connected. Pulling your activities…' : `Strava: ${sv}`; setTimeout(() => { S.notice = null; load(); }, 6000); }
  const mailMsg = new URLSearchParams(location.search).get('mail');
  if (mailMsg) { history.replaceState(null, '', `/${location.hash}`); S.notice = mailMsg.startsWith('connected:') ? `Connected ${mailMsg.slice(10)}. Reading your inbox and Drive…` : `Google sign-in failed: ${mailMsg.replace(/^error:/, '')}`; setTimeout(() => { S.notice = null; load(); }, 8000); }
  const login = new URLSearchParams(location.search).get('login');
  if (login) { history.replaceState(null, '', `/${location.hash}`); S.notice = login === 'ok' ? 'WHOOP connected. Pulling your history now…' : `WHOOP login did not complete: ${login}`; }
  S.goals = await fetch('/api/goals').then(r => r.json()).then(j => j.goals).catch(() => '');
  await load();
  if (login === 'ok') { await doSync(); S.notice = null; render(); }
  // Refresh data every 5 minutes, and the Now/Next view every minute.
  setInterval(() => load({ background: true }), 5 * 60_000);
  // Coming back to the tab refreshes straight away (and picks up a new JARVIS version).
  window.addEventListener('focus', () => { load({ background: true }); pullChat(); });
  pullChat();
  setInterval(() => { if (['command', 'today'].includes(S.tab) && !S.sheet) render({ background: true }); }, 60_000);
})();
