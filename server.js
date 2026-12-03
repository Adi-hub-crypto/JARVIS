// JARVIS: a personal planner and assistant. One local server on 127.0.0.1, no dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT } from './lib/store.js';
import * as Whoop from './lib/whoop.js';
import { NotConnected, isConnected, startLogin, sync, readCache } from './lib/whoop.js';
import { ask, answer, readGoals, saveGoals, makeBrief, planFor } from './lib/coach.js';
import { readLife, saveLife, readLog, setLog, readBriefs, saveBrief, readMemory, forget, readHealth, ingestHealth, feature } from './lib/life.js';
import { localDate } from './public/life.js';
import * as Gmail from './lib/gmail.js';
import * as Mac from './lib/mac.js';
import * as Canvas from './lib/canvas.js';
import * as Auth from './lib/auth.js';
import * as Strava from './lib/strava.js';
import * as Src from './lib/sources.js';
import * as Digests from './lib/digests.js';
import * as Suggest from './lib/suggest.js';
import * as Weather from './lib/weather.js';
import * as llm from './lib/llm.js';
import * as Web from './lib/web.js';
import { finishSetup, setupChoices } from './lib/setup.js';
import { isMac, openUrl, notify, notices } from './lib/desktop.js';
import * as Enrich from './lib/enrich.js';
import * as AppEdit from './lib/appedit.js';
import * as Files from './lib/files.js';
import * as I from './public/insights.js';
import * as L from './public/life.js';
import * as Plan from './public/planner.js';
import { parseIntent, matchItem } from './public/intents.js';

const PORT = Number(process.env.PORT) || 7777;
const HOST = '127.0.0.1';
const ORIGIN = `http://${HOST}:${PORT}`;
const PUBLIC = path.join(ROOT, 'public');
const SYNC_EVERY = 15 * 60_000;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// Newest change to the page's files; an open page reloads itself when this moves on.
const build = () => Math.max(...fs.readdirSync(PUBLIC).filter(f => /\.(js|css|html)$/.test(f)).map(f => fs.statSync(path.join(PUBLIC, f)).mtimeMs));
const status = { syncing: false, lastError: null, briefing: false, mailSyncing: false };
const GOOGLE_REDIRECT = `http://${HOST}:${PORT}/`;
let mailRun = null;
function syncMail() {
  if (mailRun || !Gmail.accounts().length) return mailRun;
  status.mailSyncing = true;
  mailRun = Gmail.syncAll().catch(e => console.error('[mail]', e.message)).finally(() => { status.mailSyncing = false; mailRun = null; });
  return mailRun;
}
let running = null;

function runSync(opts) {
  if (running) return running;
  status.syncing = true;
  running = sync(opts)
    .then(() => { status.lastError = null; })
    .catch(e => { status.lastError = e instanceof NotConnected ? 'not-connected' : e.message; console.error('[sync]', e.message); })
    .finally(() => { status.syncing = false; running = null; });
  return running;
}

// Morning brief: written once a day after the brief time, or on demand. Shows a notification.
let briefing = null;
function runBrief({ notify = false } = {}) {
  if (briefing) return briefing;
  status.briefing = true;
  briefing = (async () => {
    await Promise.all([isConnected() ? runSync() : null, syncMail()]);
    const b = await makeBrief();
    saveBrief(b.date, b);
    if (notify) {
      const first = b.text.split('\n').find(l => l.startsWith('- '))?.slice(2) ?? 'Your brief is ready.';
      notify('JARVIS morning brief', first.replace(/\*\*/g, '').slice(0, 180));
    }
    return b;
  })().finally(() => { status.briefing = false; briefing = null; });
  return briefing;
}
// ---------- timers ----------
const every = (ms, fn) => { const run = () => fn().catch(e => console.error('[sync]', e.message)); setTimeout(run, 3_000); setInterval(run, ms); };
let remTimer = null;
async function syncReminders() {
  if (!isMac || !feature('reminders')) return;
  const life = readLife(), date = localDate();
  const plan = planFor(date);
  // Everything with a time except waking, meals and school itself; alerts only on the items that matter.
  const items = plan.items.filter(i => !i.allDay && i.id !== 'wake' && !['meal', 'school'].includes(i.kind))
    .map(i => ({ id: i.id, title: i.title, start: i.start, mins: i.mins, done: i.done, note: i.note, alarm: Plan.wantsAlert(i) }));
  const goals = life.goals.filter(g => g.due && g.status !== 'done' && L.daysBetween(date, g.due) >= 0 && L.daysBetween(date, g.due) <= 7);
  await Mac.syncReminders({
    date, items, goals,
    onBlockDone: id => { setLog(date, id, true); const t = id.startsWith('task:') && Src.readTasks().find(x => x.id === id.slice(5)); if (t) Src.saveTask({ ...t, done: true }); },
    onGoalDone: id => { const l = readLife(), g = l.goals.find(x => x.id === id); if (g) { g.status = 'done'; saveLife(l); } },
  });
}
// Each source runs on its own timer, only when you've turned it on, and never blocks a page load.
const thinking = () => feature('background') && !!llm.config().model;
const chatsAndDigests = async () => { if (!isMac || !feature('messages')) return; await Mac.syncChats(72, Object.values(readLife().projectGroups ?? {}).flat()); if (thinking()) await Digests.refreshDigests(readLife()); };
const syncCalendar = async () => { if (isMac && feature('calendar')) await Mac.syncCalendar(); };
const syncNotes = async () => { if (isMac && feature('notes')) { await Src.syncRoutine(); await Mac.readNotes(); } };
const syncAllReminders = async () => { if (isMac && feature('reminders')) await Mac.syncAllReminders(); };
const syncDrive = () => (Gmail.accounts().some(a => a.drive) ? Gmail.syncDrive() : Promise.resolve());

// What JARVIS can say without asking the model (voice and the Siri Shortcut).
function infoAnswer(topic) {
  const now = new Date(), date = localDate(), plan = planFor(date), mins = now.getHours() * 60 + now.getMinutes();
  const at = i => Plan.toHHMM(i.start);
  switch (topic) {
    case 'time': return `It's ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;
    case 'date': return `It's ${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.`;
    case 'weather': return Weather.weatherLine();
    case 'next': {
      const { now: cur, next } = Plan.nowNext(plan, mins);
      return `${cur ? `Now: ${cur.title} until ${Plan.toHHMM(cur.end)}. ` : ''}${next ? `Next at ${at(next)}: ${next.title}${next.mins ? ` for ${next.mins} minutes` : ''}.` : 'Nothing else is planned today.'}`;
    }
    case 'plan': case 'tomorrow': {
      const p = topic === 'plan' ? plan : planFor(new Date(Date.parse(`${date}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10));
      const key = p.items.filter(i => !i.allDay && ['school', 'exam', 'lesson', 'gym', 'study', 'task', 'event', 'project'].includes(i.kind) && (topic === 'tomorrow' || i.end > mins));
      return key.length ? `${topic === 'plan' ? 'Still today' : 'Tomorrow'}: ${key.slice(0, 8).map(i => `${at(i)} ${i.title}`).join(', ')}.` : 'Nothing fixed is planned.';
    }
    case 'body': {
      const m = I.buildModel(readCache()), d = m.days.at(-1);
      return d ? `Recovery ${d.recovery ?? 'not scored yet'}${d.recovery != null ? '%' : ''}. You slept ${I.fmt.hm(d.sleep?.asleep)} of ${I.fmt.hm(d.sleep?.need)} needed. Strain so far ${I.fmt.n1(d.strain)}.` : 'No health data yet.';
    }
    case 'brief': { const b = readBriefs()[date]; return b ? b.text.replace(/\*\*/g, '').replace(/^- /gm, '').split('\n').filter(Boolean).slice(0, 8).join('. ') : 'No brief yet today.'; }
  }
  return '';
}
// Things that are broken right now, with where they come from.
function problems() {
  const out = [], add = (name, error) => { if (error && error !== 'ok') out.push({ name, error: String(error).replace(/-/g, ' ') }); };
  const f = readLife().settings.features;
  if (isMac && (f.calendar || f.reminders || f.notes || f.messages)) {
    if (!Mac.helperBuilt()) add('JARVIS Helper', 'It isn’t built yet. Build it in Settings › This Mac.');
    else {
      const on = { calendar: f.calendar, reminders: f.reminders, notes: f.notes, imessage: f.messages, whatsapp: f.messages };
      for (const [k, v] of Object.entries(Mac.macStatus())) if (on[k]) add({ calendar: 'Calendar', reminders: 'Reminders sync', notes: 'Notes', imessage: 'iMessage', whatsapp: 'WhatsApp' }[k] ?? k, v);
      if (f.notes) add('Routine note', Src.readRoutine().error);
      if (f.reminders) add('Reminders (all lists)', Mac.readAllReminders().error);
    }
  }
  if (isConnected()) add('WHOOP sync', status.lastError === 'not-connected' ? 'WHOOP is not connected' : status.lastError);
  add('AI model', llm.aiStatus().problem);
  add('Weather', weatherError);
  add('Canvas', Canvas.readCanvas().error); add('Strava', Strava.stravaStatus().error);
  for (const a of Gmail.accounts()) add(`Gmail ${a.email}`, a.error);
  for (const [k, v] of Object.entries(Gmail.readDrive().errors ?? {})) add(`Drive ${k}`, v);
  return out;
}
let weatherError = null;
const syncWeather = () => Weather.syncWeather().then(() => { weatherError = null; }, e => { weatherError = e.message; });

// The Siri Shortcut: runs safe commands, answers questions, and leaves messages and calls for you to confirm on screen.
async function siri(text) {
  const it = parseIntent(text);
  if (it.kind === 'info') return infoAnswer(it.topic);
  if (it.kind === 'action' && it.confirm) return 'For safety, I only send messages and place calls after you confirm in JARVIS. Say it to JARVIS on your computer or phone instead.';
  if (it.kind === 'action') return Mac.runAction(it.action);
  if (it.kind === 'task') { const t = Src.saveTask(it.task); soonReminders(); return `Added ${t.title} to ${t.date === localDate() ? 'today' : t.date}${t.start ? ` at ${t.start}` : ''}.`; }
  if (it.kind === 'done' || it.kind === 'skip') {
    const date = localDate(), x = matchItem(planFor(date).items, it.query);
    if (!x) return `I couldn't find ${it.query} in today's plan.`;
    if (it.kind === 'done') setLog(date, x.id, true); else Src.setOverride(date, x.id, { skip: true });
    soonReminders();
    return it.kind === 'done' ? `Marked ${x.title} done.` : `Skipped ${x.title} today.`;
  }
  if (it.kind === 'focus') return Mac.runAction({ type: 'timer', minutes: it.minutes ?? 25, label: 'Focus' });
  if (it.kind === 'nav') return 'Open JARVIS to see that.';
  return answer(text);
}
const soonReminders = () => { clearTimeout(remTimer); remTimer = setTimeout(() => syncReminders().catch(() => {}), 4_000); };

function scheduler() {
  const life = readLife(), now = new Date(), today = localDate(now);
  if (!life.setUp) return;
  const [hh, mm] = (life.settings.briefTime ?? '07:00').split(':').map(Number);
  const after = now.getHours() * 60 + now.getMinutes() >= hh * 60 + mm;
  if (after && !readBriefs()[today]) runBrief({ notify: true }).catch(e => console.error('[brief]', e.message));
  if (!thinking()) return;
  const ago = t => (t ? Date.now() - Date.parse(t) : Infinity);
  // Once a day, look for goal and project updates (they wait for your approval).
  const { at: scanned, lastTry } = Suggest.scanStatus();
  if (after && ago(scanned) > 20 * 3.6e6 && ago(lastTry) > 3 * 3.6e6) syncDrive().catch(() => {}).then(() => Suggest.scan({ drive: Gmail.readDrive() })).catch(e => console.error('[suggest]', e.message));
  // Write-ups for goals and projects: when any are missing, then every 3 days.
  const en = Enrich.enrichStatus(), missing = life.goals.some(g => !g.ai && g.status !== 'done') || life.projects.some(p => !p.ai);
  if (!Enrich.enriching() && (life.goals.length || life.projects.length) && ago(en.triedAt) > 6 * 3.6e6 && (missing ? ago(en.at) > 3.6e6 : ago(en.at) > 3 * 86400_000)) Enrich.enrich().catch(e => console.error('[enrich]', e.message));
}

const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
// Writes only accept JSON from this page itself: other sites can't send JSON cross-origin without a preflight we never answer.
const sameOriginJson = req => req.method === 'POST' && /^application\/json/.test(req.headers['content-type'] ?? '')
  && (!req.headers.origin || (() => { try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; } })());

const PIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#05070f">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="icon" href="/icon-192.png"><title>JARVIS</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#05070f;color:#eaf2ff;font:16px -apple-system,system-ui,sans-serif}
form{display:grid;gap:16px;justify-items:center;padding:24px}.o{width:84px;height:84px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#c9fff4,#2fe3c2 45%,#0c6d63 78%);box-shadow:0 0 50px rgba(47,227,194,.45)}
h1{margin:6px 0 0;font:700 22px -apple-system,system-ui;letter-spacing:.3em}input{width:200px;text-align:center;font:600 28px ui-monospace,Menlo,monospace;letter-spacing:.4em;padding:12px;border-radius:14px;border:0;background:#111726;color:#fff}
button{border:0;border-radius:999px;padding:12px 28px;background:#ff3fa4;color:#fff;font:600 16px -apple-system,system-ui}p{color:#ff5a6e;min-height:1.2em;margin:0}</style></head>
<body><form id="f"><div class="o"></div><h1>JARVIS</h1><input id="p" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN" autofocus><button>Unlock</button><p id="e"></p></form>
<script>f.onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/pin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:p.value})});const j=await r.json();if(r.ok)location.href='/';else{document.getElementById('e').textContent=j.error;p.value=''}}</script></body></html>`;
function readBody(req, limit = 512_000) {
  return new Promise((ok, fail) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > limit) { fail(new Error('Body too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch (e) { fail(e); } });
    req.on('error', fail);
  });
}

const server = http.createServer(async (req, res) => {
  // Only answer to our own address (or your Tailscale name, proxied locally by `tailscale serve`),
  // so other websites can't read personal data via DNS rebinding.
  const host = req.headers.host ?? '';
  const local = Auth.LOCAL_HOSTS(PORT).includes(host);
  const viaLoopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (!local && !(Auth.isTailnetHost(host) && viaLoopback)) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, ORIGIN);
  const p = url.pathname;
  try {
    // Phone (Tailscale) requests: Health ingest uses its key; the PIN page is open; everything else needs a PIN session.
    if (p === '/api/ingest/health' && req.method === 'POST') {
      if (!Auth.validIngestKey(req.headers['x-jarvis-key'] ?? url.searchParams.get('key'))) return json(res, 401, { error: 'bad key' });
      return json(res, 200, ingestHealth(await readBody(req)));
    }
    if (p === '/api/ask' && req.method === 'POST' && (req.headers['x-jarvis-key'] || !local)) {
      if (!Auth.validIngestKey(req.headers['x-jarvis-key'] ?? '')) return json(res, 401, { error: 'bad key' });
      const b = await readBody(req);
      const text = String(b.text ?? b.question ?? '').trim();
      if (!text) return json(res, 400, { speech: 'I didn’t catch that.' });
      try { return json(res, 200, { speech: String(await siri(text)) }); } catch (e) { return json(res, 200, { speech: `Sorry, ${e.message}` }); }
    }
    if (!local) {
      if (p === '/api/pin' && req.method === 'POST') {
        try {
          const token = Auth.login((await readBody(req)).pin);
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `jarvis_s=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${30 * 86400}` });
          return res.end('{"ok":true}');
        } catch (e) { return json(res, 401, { error: e.message }); }
      }
      const open = ['/manifest.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon.svg'].includes(p);
      if (!open && !Auth.validSession(req.headers.cookie)) {
        if (p.startsWith('/api/')) return json(res, 401, { error: 'locked' });
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); return res.end(PIN_PAGE);
      }
    }
    if (p === '/api/data') {
      return json(res, 200, { ai: llm.aiStatus(), notices: notices(), platform: { mac: isMac, helper: Mac.helperBuilt() }, whoop: { app: Whoop.hasCredentials(), redirect: Whoop.REDIRECT_URI }, web: Web.webConfig(), setup: readLife().setUp ? null : setupChoices(), problems: problems(), build: build(), connected: isConnected(), ...status, cache: readCache(), life: readLife(), log: readLog(), brief: readBriefs()[localDate()] ?? null, memory: readMemory(),
        mail: { configured: !!Gmail.client(), accounts: Gmail.accounts(), messages: Gmail.readMail() },
        mac: { status: Mac.macStatus(), calendar: Mac.readCalendar().events, notes: Mac.readNotesCache().notes.map(n => n.title), chats: Mac.chatList(),
          important: Mac.importantChats(readLife().settings?.watchChats ?? []).slice(0, 80) },
        canvas: Canvas.readCanvas(),
        strava: { ...Strava.stravaStatus(), activities: Strava.readStrava().activities },
        health: readHealth(),
        routine: (({ text, ...r }) => r)(Src.readRoutine()), schoolCal: Src.readSchoolCalendar(), tasks: Src.readTasks(), overrides: Src.readOverrides(),
        suggestions: Suggest.readSuggestions().filter(x => x.status === 'pending' || Date.now() - Date.parse(x.decidedAt ?? x.at) < 3 * 86400_000), scan: Suggest.scanStatus(),
        enrich: { ...Enrich.enrichStatus(), running: Enrich.enriching() },
        files: Files.fileSummaries().slice(0, 200),
        reminders: Mac.readAllReminders(), digests: Digests.readDigests(), drive: (({ docs, ...d }) => d)(Gmail.readDrive()), weather: Weather.readWeather(),
        phone: { hasPin: Auth.hasPin(), local, ...(local ? { ingestKey: Auth.ingestKey() } : {}) } });
    }
    if (p.startsWith('/api/') && req.method === 'POST' && !sameOriginJson(req) && p !== '/api/sync') return json(res, 403, { error: 'forbidden' });
    // ---------- setup, model and features (this computer only) ----------
    if (['/api/setup', '/api/ai', '/api/ai/pull', '/api/ai/test', '/api/features', '/api/whoop', '/api/web', '/api/helper/build'].includes(p) && !local) return json(res, 403, { error: 'Change this on the computer JARVIS runs on.' });
    if (p === '/api/setup' && req.method === 'POST') {
      if (readLife().setUp) return json(res, 400, { error: 'JARVIS is already set up. Change things in Settings.' });
      const life = finishSetup(await readBody(req));
      syncWeather(); runBrief().catch(() => {});
      return json(res, 200, { life });
    }
    if (p === '/api/ai' && req.method === 'GET') {
      const st = llm.aiStatus(); let models = [], error = null;
      try { models = await llm.listModels(); } catch (e) { error = e.message; }
      const { ctx, think, vision } = llm.config();
      return json(res, 200, { ...st, ctx, think, vision, models, error, recommended: llm.RECOMMENDED, suggested: llm.suggestedModel(), pull: llm.pullStatus() });
    }
    if (p === '/api/ai' && req.method === 'POST') { llm.saveConfig(await readBody(req)); return json(res, 200, { ai: llm.aiStatus() }); }
    if (p === '/api/ai/pull' && req.method === 'GET') return json(res, 200, { pull: llm.pullStatus() });
    if (p === '/api/ai/pull' && req.method === 'POST') { const b = await readBody(req); if (b.stop) llm.cancelPull(); else llm.pull(String(b.model ?? '')); return json(res, 200, { pull: llm.pullStatus() }); }
    if (p === '/api/ai/test' && req.method === 'POST') return json(res, 200, await llm.test());
    if (p === '/api/features' && req.method === 'POST') {
      const b = await readBody(req), life = readLife();
      for (const k of ['calendar', 'reminders', 'notes', 'messages', 'web', 'background']) if (typeof b[k] === 'boolean') life.settings.features[k] = b[k];
      saveLife(life);
      // Turning a source on reads it at once, which is when macOS asks for permission.
      if (b.calendar) syncCalendar().catch(() => {});
      if (b.reminders) syncReminders().then(syncAllReminders).catch(() => {});
      if (b.notes) syncNotes().catch(() => {});
      if (b.messages) chatsAndDigests().catch(() => {});
      return json(res, 200, { life: readLife() });
    }
    if (p === '/api/whoop' && req.method === 'POST') { const b = await readBody(req); if (b.remove) Whoop.disconnect(); else Whoop.saveCredentials(b); return json(res, 200, { app: Whoop.hasCredentials() }); }
    if (p === '/api/web' && req.method === 'POST') { Web.saveWeb(await readBody(req)); return json(res, 200, { web: Web.webConfig() }); }
    if (p === '/api/helper/build' && req.method === 'POST') {
      if (!isMac) return json(res, 400, { error: 'The helper is for Macs.' });
      const msg = await new Promise((ok, no) => execFile('/bin/zsh', [path.join(ROOT, 'mac', 'build.sh')], { timeout: 180_000 }, (e, out, err) => (e ? no(new Error((String(err) || String(out) || e.message).trim().split('\n').at(-1).slice(0, 300))) : ok(String(out).trim()))));
      return json(res, 200, { message: msg });
    }
    if (p === '/api/sync' && req.method === 'POST') {
      await runSync({ full: url.searchParams.has('full') });
      return json(res, 200, { connected: isConnected(), ...status });
    }
    if (p === '/api/google/client' && req.method === 'POST') { Gmail.saveClient(await readBody(req)); return json(res, 200, { ok: true }); }
    if (p === '/api/mail/sync' && req.method === 'POST') { await syncMail(); return json(res, 200, { ok: true }); }
    if (p === '/api/mail/account' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.remove) Gmail.removeAccount(String(b.email)); else if (b.label != null) Gmail.setLabel(String(b.email), b.label);
      return json(res, 200, { accounts: Gmail.accounts() });
    }
    if (p === '/strava/login') { res.writeHead(302, { Location: Strava.startLogin(`${ORIGIN}/strava/callback`) }).end(); return; }
    if (p === '/strava/callback') {
      let msg = 'ok'; try { await Strava.finishLogin(url.searchParams); Strava.syncStrava(); } catch (e) { msg = e.message; }
      res.writeHead(302, { Location: `/?strava=${encodeURIComponent(msg)}#settings` }).end(); return;
    }
    if (p === '/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
      return res.end(JSON.stringify({ name: 'JARVIS', short_name: 'JARVIS', start_url: '/#command', display: 'standalone', background_color: '#05070f', theme_color: '#05070f', icons: [{ src: '/icon-180.png', sizes: '180x180', type: 'image/png' }, { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] }));
    }
    // Google blocks sign-in inside embedded browsers, so open it in your default one.
    if (p === '/api/google/open' && req.method === 'POST') { if (!local) return json(res, 403, { error: 'Do this on the computer JARVIS runs on.' }); await openUrl(Gmail.startLogin(GOOGLE_REDIRECT, (await readBody(req)).hint ?? '')); return json(res, 200, { ok: true }); }
    if (p === '/google/login') { res.writeHead(302, { Location: Gmail.startLogin(GOOGLE_REDIRECT, url.searchParams.get('hint') ?? '') }).end(); return; }
    // Google sends the browser back to "/" with ?state&code after sign-in.
    if (p === '/' && url.searchParams.has('state') && Gmail.isPendingState(url.searchParams.get('state'))) {
      let msg;
      try { msg = `connected:${await Gmail.finishLogin(url.searchParams, GOOGLE_REDIRECT)}`; syncMail(); } catch (e) { msg = `error:${e.message}`; }
      res.writeHead(302, { Location: `/?mail=${encodeURIComponent(msg)}#inbox` }).end();
      return;
    }
    if (p === '/api/life' && req.method === 'POST') { saveLife(await readBody(req)); soonReminders(); return json(res, 200, { ok: true }); }
    if (p === '/api/log' && req.method === 'POST') { const b = await readBody(req); const log = setLog(b.date, b.key, !!b.value); soonReminders(); return json(res, 200, { log }); }
    if (p === '/api/phone/pin' && req.method === 'POST') { if (!local) return json(res, 403, { error: 'Set the PIN on the computer JARVIS runs on.' }); Auth.setPin((await readBody(req)).pin); return json(res, 200, { ok: true }); }
    if (p === '/api/phone/signout' && req.method === 'POST') { if (!local) return json(res, 403, { error: 'Do this on the computer JARVIS runs on.' }); Auth.signOutAll(); return json(res, 200, { ok: true }); }
    if (p === '/api/strava' && req.method === 'POST') { const b = await readBody(req); if (b.remove) Strava.removeStrava(); else Strava.saveStrava(b); return json(res, 200, { strava: Strava.stravaStatus() }); }
    if (p === '/api/action' && req.method === 'POST') {
      const a = (await readBody(req)).action;
      if (a?.type === 'app') { const r = await AppEdit.applyEdits([a], planFor); soonReminders(); return json(res, 200, { message: r.results.map(x => x.text).join(' '), error: r.results.every(x => !x.ok) ? r.results[0]?.text : undefined, undo: r.undo }); }
      if (a?.type === 'task') { const t = Src.saveTask(a); soonReminders(); return json(res, 200, { message: `Added ${t.title} to ${t.date === localDate() ? 'today' : t.date}${t.start ? ` at ${t.start}` : ''}.`, tasks: Src.readTasks() }); }
      return json(res, 200, { message: await Mac.runAction(a) });
    }
    if (p === '/api/task' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.delete) Src.deleteTask(String(b.delete)); else Src.saveTask(b.task);
      soonReminders();
      return json(res, 200, { tasks: Src.readTasks() });
    }
    if (p === '/api/override' && req.method === 'POST') {
      const b = await readBody(req);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') || typeof b.id !== 'string') return json(res, 400, { error: 'bad override' });
      if (b.start && !/^\d{2}:\d{2}$/.test(b.start)) return json(res, 400, { error: 'Time must look like 17:30.' });
      const overrides = Src.setOverride(b.date, b.id, b.clear ? null : { start: b.start, mins: b.mins, skip: b.skip });
      soonReminders();
      return json(res, 200, { overrides });
    }
    if (p === '/api/suggestion' && req.method === 'POST') { const b = await readBody(req); Suggest.decide(String(b.id), !!b.approve); soonReminders(); return json(res, 200, { life: readLife(), tasks: Src.readTasks() }); }
    if (p === '/api/suggestions/scan' && req.method === 'POST') { await syncDrive().catch(() => {}); return json(res, 200, { added: await Suggest.scan({ drive: Gmail.readDrive() }) }); }
    if (p === '/api/digests' && req.method === 'POST') { if (!feature('messages')) return json(res, 400, { error: 'Turn on Messages in Settings first.' }); await Mac.syncChats(72, Object.values(readLife().projectGroups ?? {}).flat()); await Digests.refreshDigests(readLife(), { force: true }); return json(res, 200, { digests: Digests.readDigests() }); }
    // The chat lives on the server too, so the computer and the phone share it.
    if (p === '/api/chat-history' && req.method === 'POST') { const c = (await readBody(req, 4 << 20)).chat; if (Array.isArray(c)) Src.write('chat-history.json', c.slice(-300)); return json(res, 200, { ok: true }); }
    if (p === '/api/chat-history') return json(res, 200, { chat: Src.read('chat-history.json', []) });
    // One chat reply can make several changes: Undo reverses them all, newest first.
    if (p === '/api/undo' && req.method === 'POST') {
      const ids = String((await readBody(req)).id ?? '').split(',').filter(Boolean).reverse(), labels = [];
      for (const id of ids) labels.push(await AppEdit.undoEdit(id));
      soonReminders(); return json(res, 200, { message: `Undone: ${labels.reverse().join('; ')}` });
    }
    if (p === '/api/enrich' && req.method === 'POST') { Enrich.enrich().catch(e => console.error('[enrich]', e.message)); return json(res, 200, { running: true }); }
    if (p === '/api/files' && req.method === 'POST') {
      const b = await readBody(req, 160 << 20), saved = [], errors = [];
      for (const f of (b.files ?? []).slice(0, 20)) { try { saved.push((({ text, ...x }) => x)(await Files.saveFile(f))); } catch (e) { errors.push(e.message); } }
      return json(res, 200, { saved, errors, files: Files.fileSummaries().slice(0, 200) });
    }
    if (p === '/api/files/delete' && req.method === 'POST') { Files.deleteFile(String((await readBody(req)).id)); return json(res, 200, { files: Files.fileSummaries().slice(0, 200) }); }
    if (p.startsWith('/files/') && req.method === 'GET') {
      const f = Files.filePath(decodeURIComponent(p.slice(7)));
      if (!f || !fs.existsSync(f.path)) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': f.type, 'Content-Disposition': `inline; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" });
      fs.createReadStream(f.path).pipe(res); return;
    }
    if (p === '/api/routine' && req.method === 'POST') { const r = await Src.saveRoutine(await readBody(req)); soonReminders(); return json(res, 200, { routine: (({ text, ...x }) => x)(r) }); }
    if (p === '/api/reminder' && req.method === 'POST') { if (!feature('reminders')) return json(res, 400, { error: 'Turn on Reminders in Settings first.' }); return json(res, 200, { reminders: await Mac.saveReminder(await readBody(req)) }); }
    if (p === '/api/reminders/sync' && req.method === 'POST') { await syncAllReminders(); return json(res, 200, { reminders: Mac.readAllReminders() }); }
    if (p === '/api/routine/sync' && req.method === 'POST') { await Src.syncRoutine(); soonReminders(); return json(res, 200, { routine: Src.readRoutine() }); }
    if (p === '/api/drive/sync' && req.method === 'POST') { return json(res, 200, await Gmail.syncDrive()); }
    if (p === '/api/chat' && req.method === 'POST') {
      const key = String((await readBody(req)).key ?? ''), t = Digests.targets(readLife()).find(x => x.key === key);
      return json(res, 200, { messages: (t?.messages ?? []).slice(-40).reverse() });
    }
    if (p === '/api/contact' && req.method === 'POST') { return json(res, 200, { contact: await Mac.findContact((await readBody(req)).name) }); }
    if (p === '/api/canvas' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.remove) Canvas.removeCanvas(); else { Canvas.saveCanvas(b); await Canvas.syncCanvas(); }
      return json(res, 200, { canvas: Canvas.readCanvas() });
    }
    if (p === '/api/mac/sync' && req.method === 'POST') {
      await Promise.allSettled([syncCalendar(), syncNotes(), chatsAndDigests(), Canvas.syncCanvas(), Strava.syncStrava(), syncWeather()]);
      await syncReminders().catch(() => {});
      await syncAllReminders().catch(() => {});
      return json(res, 200, { ok: true });
    }
    if (p === '/api/brief' && req.method === 'POST') { return json(res, 200, { brief: await runBrief() }); }
    if (p === '/api/memory' && req.method === 'POST') { const b = await readBody(req); return json(res, 200, { memory: forget(Number(b.forget)) }); }
    if (p === '/api/goals') {
      if (req.method === 'GET') return json(res, 200, { goals: readGoals() });
      saveGoals((await readBody(req)).goals ?? '');
      return json(res, 200, { goals: readGoals() });
    }
    if (p === '/api/coach' && req.method === 'POST') {
      const body = await readBody(req, 160 << 20);
      const messages = Array.isArray(body?.messages) ? body.messages.filter(m => m && typeof m.content === 'string') : [];
      if (!messages.length) return json(res, 400, { error: 'no message' });
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      // Attached files are saved to Files first. Pictures go to the model as pictures; other files as their text.
      const blocks = Array.isArray(body.images) ? body.images : [], texts = [];
      for (const f of (Array.isArray(body.files) ? body.files : []).slice(0, 8)) {
        try {
          const rec = await Files.saveFile(f);
          if (rec.kind === 'image') blocks.push({ type: f.type, data: f.data });
          else if (rec.text) texts.push(`--- Attached file "${rec.name}" (${rec.kind}) ---\n${rec.text.slice(0, 30_000)}`);
          else texts.push(`(Attached "${rec.name}", a ${rec.kind} file whose contents JARVIS can't read. It is saved in Files.)`);
        } catch (e) { texts.push(`(Couldn't attach "${f?.name}": ${e.message})`); }
      }
      const cancel = ask(messages, ev => { res.write(`${JSON.stringify(ev)}\n`); if (ev.t === 'applied') soonReminders(); if (ev.t === 'done' || ev.t === 'error') res.end(); }, typeof body.context === 'string' ? body.context : '', blocks, texts.join('\n\n'));
      res.on('close', cancel);
      return;
    }
    if (p === '/login') {
      res.writeHead(302, { Location: startLogin(`${ORIGIN}/`) }).end();
      return;
    }
  } catch (e) {
    return json(res, 400, { error: e.message, ...(e.code ? { code: e.code } : {}) });
  }

  const file = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : p));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

const openBrowser = () => { if (!process.argv.includes('--no-open')) openUrl(ORIGIN).catch(() => {}); };

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`JARVIS is already running at ${ORIGIN}`); openBrowser(); process.exit(0); }
  throw e;
});

server.listen(PORT, HOST, () => {
  console.log(`JARVIS is running at ${ORIGIN}  (Ctrl+C to stop)`);
  if (isConnected()) runSync();
  setInterval(() => { if (isConnected()) runSync(); syncMail(); }, SYNC_EVERY);
  syncMail();
  setInterval(scheduler, 60_000);
  every(15 * 60_000, syncCalendar);
  every(10 * 60_000, () => syncReminders().then(syncAllReminders));
  every(10 * 60_000, syncNotes);
  every(10 * 60_000, chatsAndDigests);
  every(30 * 60_000, syncWeather);
  every(2 * 3.6e6, syncDrive);
  every(30 * 60_000, () => Canvas.syncCanvas());
  every(30 * 60_000, () => Strava.syncStrava());
  setTimeout(scheduler, 5_000);
  openBrowser();
});
