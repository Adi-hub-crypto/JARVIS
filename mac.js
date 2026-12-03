// macOS bridge. Everything goes through "JARVIS Helper.app" (built by mac/build.sh) so macOS permissions (Calendars,
// Reminders, Automation, Full Disk Access) belong to that one small app, not to Terminal or node.
// On other systems every call fails with a plain message and the rest of JARVIS carries on.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { ROOT, read, write } from './store.js';
import { feature, readLife } from './life.js';
import { saveTask } from './sources.js';
import { isMac, openUrl, notify } from './desktop.js';

const APP = path.join(ROOT, 'mac', 'JARVIS Helper.app');
export const helperBuilt = () => isMac && fs.existsSync(APP);

// Runs one helper command. `open` can return before the app finishes, so wait for complete JSON output.
let queue = Promise.resolve();
export function helper(args, input = '', timeout = 90_000) {
  if (!isMac) return Promise.reject(new Error('That needs a Mac.'));
  if (!helperBuilt()) return Promise.reject(new Error('Build the JARVIS Helper first: run mac/build.sh.'));
  const run = () => new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-'));
    const out = path.join(dir, 'out.json'), inp = path.join(dir, 'in');
    fs.writeFileSync(inp, input);
    fs.writeFileSync(out, '');
    const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
    execFile('open', ['-n', '-g', '-a', APP, '--stdin', inp, '--stdout', out, '--stderr', '/dev/null', '--args', ...args], err => {
      if (err) { cleanup(); reject(new Error(`Could not start JARVIS Helper: ${err.message}`)); }
    });
    const start = Date.now();
    const poll = setInterval(() => {
      let txt = '';
      try { txt = fs.readFileSync(out, 'utf8'); } catch { /* not yet */ }
      if (txt) {
        try {
          const j = JSON.parse(txt);
          clearInterval(poll); cleanup();
          return j.error ? reject(Object.assign(new Error(j.error), { code: j.error })) : resolve(j);
        } catch { /* still writing */ }
      }
      if (Date.now() - start > timeout) { clearInterval(poll); cleanup(); reject(new Error('JARVIS Helper timed out (is a permission dialog waiting?)')); }
    }, 120);
  });
  // One at a time: permission dialogs and EventKit don't like parallel callers.
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

const status = read('mac-status.json', {});
const setStatus = (k, v) => { status[k] = v; write('mac-status.json', status); };
export const macStatus = () => ({ ...status });

// ---------- Calendar ----------
export async function syncCalendar(days = 14) {
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + days * 86400_000);
  try {
    const { events } = await helper(['events', from.toISOString().replace(/\.\d+Z$/, 'Z'), to.toISOString().replace(/\.\d+Z$/, 'Z')]);
    // Public-holiday calendars are left out; the same event can sit in several calendars, so keep one.
    const seen = new Set();
    const uniq = events.filter(e => !HOLIDAY_CAL.test(e.calendar)).filter(e => { const k = `${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}|${e.start.slice(0, 10)}`; return !seen.has(k) && seen.add(k); });
    write('calendar.json', { at: new Date().toISOString(), events: uniq.sort((a, b) => a.start.localeCompare(b.start)) });
    setStatus('calendar', 'ok');
  } catch (e) { setStatus('calendar', e.code ?? e.message); }
}
export const HOLIDAY_CAL = /holiday/i;
export const readCalendar = () => { const c = read('calendar.json', { events: [] }); return { ...c, events: c.events.filter(e => !HOLIDAY_CAL.test(e.calendar)) }; };

// ---------- Reminders (two-way) ----------
// Pushes today's timed plan and near deadlines into a "JARVIS" list (iCloud → iPhone), each at its time,
// with an alert on the ones that matter. Ticks on the phone flow back into JARVIS; ticks in JARVIS complete the reminder.
let remRunning = null;
export function syncReminders(opts) {
  remRunning ??= doSyncReminders(opts).finally(() => { remRunning = null; });
  return remRunning;
}
// Every synced reminder carries "jarvis:<key>" in its notes, so a lost map or a double run adopts instead of duplicating.
const TAG = /(?:^|\n)jarvis:(\S+)\s*$/;
async function doSyncReminders({ date, items, goals, onBlockDone, onGoalDone }) {
  const map = read('reminders-map.json', {});
  let existing;
  try { existing = (await helper(['reminders', 'JARVIS'])).reminders; }
  catch (e) { setStatus('reminders', e.code ?? e.message); return; }
  const byId = new Map(existing.map(r => [r.id, r]));
  // Adopt tagged reminders and drop extra copies of the same key.
  const dupes = [];
  for (const r of existing) {
    const key = TAG.exec(r.notes ?? '')?.[1];
    if (!key) continue;
    const ent = map[key];
    if (!ent || !byId.has(ent.id)) map[key] = { id: r.id, completed: r.completed };
    else if (ent.id !== r.id) dupes.push(r.completed && !byId.get(ent.id).completed ? (map[key] = { id: r.id, completed: true }, ent.id) : r.id);
  }

  // Pull: completed on the phone.
  for (const [key, ent] of Object.entries(map)) {
    const r = byId.get(ent.id);
    if (!r) { delete map[key]; continue; }
    if (r.completed && !ent.completed) {
      ent.completed = true;
      if (key.startsWith(`block:${date}:`)) onBlockDone(key.slice(`block:${date}:`.length));
      if (key.startsWith('goal:')) onGoalDone(key.split(':')[1]);
    }
  }

  // Push: what should exist now.
  const want = [];
  for (const b of items) {
    const at = new Date(`${date}T00:00:00`); at.setHours(0, b.start, 0, 0);
    want.push({ key: `block:${date}:${b.id}`, title: `${b.title}${b.mins ? ` · ${b.mins} min` : ''}`, due: at.toISOString().replace(/\.\d+Z$/, 'Z'), alarm: !!b.alarm, completed: b.done, notes: `From JARVIS: today’s plan${b.note ? `\n${b.note}` : ''}` });
  }
  for (const g of goals) {
    const at = new Date(`${g.due}T09:00:00`);
    want.push({ key: `goal:${g.id}:${g.due}`, title: `Due: ${g.title}`, due: at.toISOString().replace(/\.\d+Z$/, 'Z'), alarm: true, completed: g.status === 'done' });
  }

  const push = [], keys = [];
  for (const w of want) {
    const ent = map[w.key];
    if (ent && byId.get(ent.id)?.completed) continue;   // ticked on the phone: never re-open it
    push.push({ ...(ent ? { id: ent.id } : {}), title: w.title, notes: `${w.notes ?? ''}\n\njarvis:${w.key}`.trimStart(), ...(w.due ? { due: w.due, alarm: w.alarm } : { day: w.day }), completed: !!w.completed });
    keys.push(w.key);
  }
  // Clean up yesterday's unfinished blocks and old bedtimes.
  const wantKeys = new Set(want.map(w => w.key));
  const del = [...dupes, ...Object.entries(map).filter(([k, e]) => !wantKeys.has(k) && (k.startsWith('block:') || k.startsWith('bed:')) && !e.completed).map(([k, e]) => { delete map[k]; return e.id; })];

  try {
    const { ids } = await helper(['upsert'], JSON.stringify({ list: 'JARVIS', items: push, delete: del }));
    ids.forEach((id, k) => { map[keys[k]] = { id, completed: push[k].completed }; });
    write('reminders-map.json', map);
    setStatus('reminders', 'ok');
  } catch (e) { setStatus('reminders', e.code ?? e.message); }
}

// ---------- All your Reminders lists (read and edit from JARVIS, through Reminders' AppleScript) ----------
const REMINDERS_READ = `on pad(n)
	return text -2 thru -1 of ("0" & (n as integer))
end pad
on iso(d)
	if d is missing value then return ""
	return ((year of d) as integer as text) & "-" & my pad(month of d as integer) & "-" & my pad(day of d) & "T" & my pad(hours of d) & ":" & my pad(minutes of d)
end iso
with timeout of 60 seconds
	tell application "Reminders"
		set out to ""
		repeat with l in lists
			set ln to name of l
			set rs to (reminders of l whose completed is false)
			if (count of rs) > 0 then
				set ids to id of (reminders of l whose completed is false)
				set nms to name of (reminders of l whose completed is false)
				set dds to due date of (reminders of l whose completed is false)
				set bds to body of (reminders of l whose completed is false)
				repeat with i from 1 to count of ids
					set b to item i of bds
					if b is missing value then set b to ""
					set out to out & (item i of ids) & (character id 31) & (item i of nms) & (character id 31) & my iso(item i of dds) & (character id 31) & ln & (character id 31) & b & (character id 30)
				end repeat
			end if
		end repeat
		set out to out & (character id 29)
		repeat with l in lists
			set out to out & (name of l) & (character id 31)
		end repeat
		return out
	end tell
end timeout
`;
export async function syncAllReminders() {
  try {
    const { result } = await helper(['applescript'], REMINDERS_READ, 90_000);
    const [items, lists] = result.split('\u001D');
    const reminders = items.split('\u001E').filter(Boolean).map(x => x.split('\u001F')).map(([id, title, due, list, notes]) => ({
      id, title, due: due || null, list, notes: (notes ?? '').replace(/(?:^|\n)jarvis:\S+\s*$/, '').trim(),
      // Plan items are rewritten by the plan sync, so they're edited from Today instead.
      managed: /jarvis:(block|goal|bed):/.test(notes ?? ''),
    }));
    write('reminders-all.json', { at: new Date().toISOString(), lists: (lists ?? '').split('\u001F').filter(Boolean), reminders, error: null });
  } catch (e) { write('reminders-all.json', { ...read('reminders-all.json', { lists: [], reminders: [] }), error: /-1743|not allowed|authoriz/i.test(e.message) ? 'Allow JARVIS Helper to control Reminders (System Settings › Privacy & Security › Automation).' : e.message }); }
}
export const readAllReminders = () => read('reminders-all.json', { lists: [], reminders: [] });
// Add, edit, complete or delete one reminder. due is "YYYY-MM-DD" (all day) or "YYYY-MM-DDTHH:MM" (with an alert).
export async function saveReminder(r) {
  const setDate = (v, target) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v); if (!m) return ''; return `set d to current date
  set day of d to 1
  set year of d to ${+m[1]}
  set month of d to ${+m[2]}
  set day of d to ${+m[3]}
  set hours of d to ${+(m[4] ?? 9)}
  set minutes of d to ${+(m[5] ?? 0)}
  set seconds of d to 0
  ${m[4] ? `set due date of ${target} to d
  set remind me date of ${target} to d` : `set allday due date of ${target} to d`}`; };
  if (r.id && !/^x-apple-reminder:\/\/[\w-]+$/.test(r.id)) throw new Error('Bad reminder id.');
  const target = r.id ? `(reminder id ${asq(r.id)})` : 'nr';
  const lines = [];
  if (!r.id) {
    if (!r.title?.trim()) throw new Error('A reminder needs a title.');
    lines.push(`set nr to make new reminder at end of list ${asq(r.list || 'Reminders')} with properties {name:${asq(r.title.trim().slice(0, 300))}}`);
  } else if (r.delete) lines.push(`delete ${target}`);
  else {
    if (r.title != null) lines.push(`set name of ${target} to ${asq(String(r.title).trim().slice(0, 300))}`);
    if (r.completed != null) lines.push(`set completed of ${target} to ${!!r.completed}`);
    if (r.notes != null) lines.push(`set body of ${target} to ${asq(String(r.notes).slice(0, 2000))}`);
  }
  if (!r.delete && r.due) lines.push(setDate(r.due, target));
  await helper(['applescript'], `with timeout of 40 seconds
tell application "Reminders"
  ${lines.join('\n  ')}
end tell
end timeout
return "ok"`, 60_000);
  await syncAllReminders();
  return readAllReminders();
}

// ---------- Notes ----------
const asq = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const html = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split('\n').map(l => `<div>${l || '<br>'}</div>`).join('');
export async function createNote(title, body) {
  const script = `tell application "Notes"
    if not (exists folder "JARVIS") then make new folder with properties {name:"JARVIS"}
    make new note at folder "JARVIS" with properties {body:${asq(`<h1>${html(title)}</h1>${html(body)}`)}}
    return "ok"
  end tell`;
  await helper(['applescript'], script);
}
export async function readNotes() {
  const script = `set out to ""
  tell application "Notes"
    if not (exists folder "JARVIS") then return ""
    repeat with n in (notes of folder "JARVIS")
      set out to out & (name of n) & (character id 31) & (plaintext of n) & (character id 30)
    end repeat
  end tell
  return out`;
  try {
    const { result } = await helper(['applescript'], script);
    const notes = result.split('\u001E').filter(Boolean).slice(0, 30).map(x => { const [title, text] = x.split('\u001F'); return { title, text: (text ?? '').slice(0, 1500) }; });
    write('notes.json', { at: new Date().toISOString(), notes });
    setStatus('notes', 'ok');
  } catch (e) { setStatus('notes', e.code ?? e.message); }
}
export const readNotesCache = () => read('notes.json', { notes: [] });

// ---------- Messages + WhatsApp (read-only, needs Full Disk Access for JARVIS Helper) ----------
const APPLE_EPOCH = 978307200;
// iMessage stores newer text in an NSAttributedString blob; pull the plain string out of it.
function attributedText(b64) {
  if (!b64) return '';
  const buf = Buffer.from(b64, 'base64');
  const i = buf.indexOf('NSString');
  if (i < 0) return '';
  let p = i + 'NSString'.length + 5;
  let len = buf[p];
  if (len === 0x81) { len = buf.readUInt16LE(p + 1); p += 3; } else if (len === 0x82) { len = buf.readUInt32LE(p + 1); p += 5; } else p += 1;
  return buf.slice(p, p + len).toString('utf8');
}
const digits = s => String(s ?? '').replace(/\D/g, '').slice(-10);

async function contactNames() {
  const base = path.join(os.homedir(), 'Library', 'Application Support', 'AddressBook');
  const dbs = [path.join(base, 'AddressBook-v22.abcddb')];
  try { for (const d of fs.readdirSync(path.join(base, 'Sources'))) dbs.push(path.join(base, 'Sources', d, 'AddressBook-v22.abcddb')); } catch { /* none */ }
  const names = new Map();
  for (const db of dbs.filter(f => fs.existsSync(f))) {
    try {
      const { rows } = await helper(['query', `contacts:${db}`], `select trim(coalesce(r.ZFIRSTNAME,'')||' '||coalesce(r.ZLASTNAME,'')) name, p.ZFULLNUMBER v from ZABCDRECORD r join ZABCDPHONENUMBER p on p.ZOWNER=r.Z_PK
        union all select trim(coalesce(r.ZFIRSTNAME,'')||' '||coalesce(r.ZLASTNAME,'')), e.ZADDRESS from ZABCDRECORD r join ZABCDEMAILADDRESS e on e.ZOWNER=r.Z_PK`);
      for (const r of rows) if (r.name) names.set(r.v.includes('@') ? r.v.toLowerCase() : digits(r.v), r.name);
    } catch { /* skip */ }
  }
  return names;
}

// Last 3 days of every chat, plus the last 2 weeks of the groups you linked to a project.
export async function syncChats(hours = 72, projectNames = []) {
  const since = Math.floor(Date.now() / 1000) - hours * 3600;
  const out = { at: new Date().toISOString(), imessage: [], whatsapp: [], projects: [] };
  let names = new Map();
  try { names = await contactNames(); } catch { /* names optional */ }
  try {
    const { rows } = await helper(['query', 'messages'], `select m.ROWID id, m.date, m.is_from_me me, m.text, m.attributedBody body, h.id handle, c.display_name chat, c.chat_identifier cid
      from message m left join handle h on h.ROWID=m.handle_id left join chat_message_join j on j.message_id=m.ROWID left join chat c on c.ROWID=j.chat_id
      where m.date > ${(since - APPLE_EPOCH)}000000000 and m.associated_message_type = 0 order by m.date desc limit 600`);
    out.imessage = rows.map(r => {
      const who = r.handle ?? '';
      return { id: r.id, at: (Number(r.date) / 1e9 + APPLE_EPOCH) * 1000, me: !!r.me, text: (r.text || attributedText(r.body)).trim(),
        chat: r.chat || names.get(who.includes('@') ? who.toLowerCase() : digits(who)) || who, from: r.me ? 'Me' : (names.get(who.includes('@') ? who.toLowerCase() : digits(who)) || who) };
    }).filter(m => m.text);
    setStatus('imessage', 'ok');
  } catch (e) { setStatus('imessage', /authorization|unable to open/i.test(e.message) ? 'needs-full-disk-access' : e.message); }
  try {
    // Text and link messages only (types 0 and 7; type 6 is group events). Names: your contact name, else the sender's WhatsApp profile name.
    const { rows } = await helper(['query', 'whatsapp'], `select m.Z_PK id, m.ZMESSAGEDATE date, m.ZISFROMME me, m.ZTEXT text, s.ZPARTNERNAME chat, s.ZSESSIONTYPE type,
        coalesce(nullif(g.ZCONTACTNAME, ''), nullif(g.ZFIRSTNAME, ''), pg.ZPUSHNAME, pd.ZPUSHNAME) sender
      from ZWAMESSAGE m join ZWACHATSESSION s on s.Z_PK = m.ZCHATSESSION
      left join ZWAGROUPMEMBER g on g.Z_PK = m.ZGROUPMEMBER
      left join ZWAPROFILEPUSHNAME pg on pg.ZJID = g.ZMEMBERJID
      left join ZWAPROFILEPUSHNAME pd on pd.ZJID = m.ZFROMJID and s.ZSESSIONTYPE = 0
      where m.ZMESSAGEDATE > ${since - APPLE_EPOCH} and m.ZMESSAGETYPE in (0, 7) and m.ZTEXT is not null
      order by m.ZMESSAGEDATE desc limit 800`);
    out.whatsapp = rows.map(r => ({ id: r.id, at: (Number(r.date) + APPLE_EPOCH) * 1000, me: !!r.me, text: String(r.text).trim(), chat: r.chat ?? 'WhatsApp',
      group: r.type === 1, from: r.me ? 'Me' : (r.sender || (r.type === 1 ? 'Someone' : r.chat) || '') })).filter(m => m.text && !/^[\d@lid;,.\s]+$/.test(m.text));
    if (projectNames.length) {
      const since14 = Math.floor(Date.now() / 1000) - 14 * 86400;
      const { rows: pr } = await helper(['query', 'whatsapp'], `select m.Z_PK id, m.ZMESSAGEDATE date, m.ZISFROMME me, m.ZTEXT text, s.ZPARTNERNAME chat,
          coalesce(nullif(g.ZCONTACTNAME, ''), nullif(g.ZFIRSTNAME, ''), pg.ZPUSHNAME) sender
        from ZWAMESSAGE m join ZWACHATSESSION s on s.Z_PK = m.ZCHATSESSION
        left join ZWAGROUPMEMBER g on g.Z_PK = m.ZGROUPMEMBER left join ZWAPROFILEPUSHNAME pg on pg.ZJID = g.ZMEMBERJID
        where s.ZPARTNERNAME in (${projectNames.map(n => `'${String(n).replace(/'/g, "''")}'`).join(',')}) and m.ZMESSAGEDATE > ${since14 - APPLE_EPOCH}
          and m.ZMESSAGETYPE in (0, 7) and m.ZTEXT is not null order by m.ZMESSAGEDATE desc limit 1500`);
      out.projects = pr.map(r => ({ id: r.id, at: (Number(r.date) + APPLE_EPOCH) * 1000, me: !!r.me, text: String(r.text).trim(), chat: r.chat, group: true, from: r.me ? 'Me' : (r.sender || 'Someone') })).filter(m => m.text);
    }
    setStatus('whatsapp', 'ok');
  } catch (e) { setStatus('whatsapp', /authorization|unable to open/i.test(e.message) ? 'needs-full-disk-access' : /no such table/i.test(e.message) ? 'unsupported-whatsapp-version' : e.message); }
  write('chats.json', out);
}
export const readChats = () => ({ projects: [], ...read('chats.json', { imessage: [], whatsapp: [] }) });

// Chats JARVIS pays attention to: the ones you picked, plus school-word messages in group chats.
export const SCHOOL_WORDS = /\b(class(es)?|lecture|assignment|homework|hw|test|exam|quiz|deadline|submit|submission|canvas|syllabus|worksheet|teacher|timetable|reschedul\w*|cancel(l?ed)?|mock|practice paper|past paper|counsel(l)?ing|application|essay)\b/i;
export function importantChats(watch = []) {
  const { imessage, whatsapp } = readChats();
  const all = [...imessage.map(m => ({ ...m, app: 'iMessage' })), ...whatsapp.map(m => ({ ...m, app: 'WhatsApp' }))];
  const watched = new Set(watch.map(s => s.toLowerCase()));
  // Watched chats in full; elsewhere only school-word messages in WhatsApp groups (never one-to-one chats you didn't tick).
  return all.filter(m => watched.has(String(m.chat).toLowerCase()) || (!m.me && m.group && SCHOOL_WORDS.test(m.text))).sort((a, b) => b.at - a.at);
}
export function chatList() {
  const { imessage, whatsapp } = readChats();
  const m = new Map();
  for (const x of [...imessage.map(v => ({ ...v, app: 'iMessage' })), ...whatsapp.map(v => ({ ...v, app: 'WhatsApp' }))]) {
    const k = `${x.app}:${x.chat}`, e = m.get(k) ?? { app: x.app, chat: x.chat, last: 0, count: 0 };
    e.last = Math.max(e.last, x.at); e.count++; m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.last - a.last).slice(0, 60);
}

// ---------- contacts (for "text Mum…" / "call Sam") ----------
const ADDRESS_BOOK = path.join(os.homedir(), 'Library', 'Application Support', 'AddressBook');
async function contactRows() {
  const dbs = [path.join(ADDRESS_BOOK, 'AddressBook-v22.abcddb')];
  try { for (const d of fs.readdirSync(path.join(ADDRESS_BOOK, 'Sources'))) dbs.push(path.join(ADDRESS_BOOK, 'Sources', d, 'AddressBook-v22.abcddb')); } catch { /* none */ }
  const rows = [];
  for (const db of dbs.filter(f => fs.existsSync(f))) {
    try {
      rows.push(...(await helper(['query', `contacts:${db}`], `select trim(coalesce(r.ZFIRSTNAME,'')||' '||coalesce(r.ZLASTNAME,'')) name, coalesce(r.ZNICKNAME,'') nick, p.ZFULLNUMBER v from ZABCDRECORD r join ZABCDPHONENUMBER p on p.ZOWNER=r.Z_PK
        union all select trim(coalesce(r.ZFIRSTNAME,'')||' '||coalesce(r.ZLASTNAME,'')), coalesce(r.ZNICKNAME,''), e.ZADDRESS from ZABCDRECORD r join ZABCDEMAILADDRESS e on e.ZOWNER=r.Z_PK`)).rows);
    } catch { /* skip */ }
  }
  return rows;
}
// Best match for a spoken name: exact name or nickname, then first name, then a partial match. Phones before emails.
export async function findContact(query, { phoneOnly = false } = {}) {
  const q = String(query ?? '').trim().toLowerCase().replace(/^(my|to)\s+/, '');
  if (!q) return null;
  if (/^\+?[\d\s-]{7,}$/.test(q)) return { name: query, handle: phoneHandle(q) };
  const rows = (await contactRows()).filter(r => r.name || r.nick).filter(r => !phoneOnly || !r.v.includes('@'));
  const score = r => { const n = r.name.toLowerCase(), k = r.nick.toLowerCase(); return n === q || k === q ? 4 : n.split(' ')[0] === q ? 3 : n.startsWith(q) ? 2 : n.includes(q) || (k && k.includes(q)) ? 1 : 0; };
  const best = rows.map(r => ({ r, s: score(r) + (r.v.includes('@') ? 0 : 0.5) })).filter(x => x.s >= 1).sort((a, b) => b.s - a.s)[0];
  // sure = an exact name, nickname or first-name match with no other person matching as well.
  const rivals = rows.filter(r => score(r) >= 3 && (r.name || r.nick) !== (best?.r.name || best?.r.nick));
  return best ? { name: best.r.name || best.r.nick, handle: best.r.v.includes('@') ? best.r.v.toLowerCase() : phoneHandle(best.r.v), sure: score(best.r) >= 3 && !rivals.length } : null;
}
// Numbers saved without a country code get the one from Settings, if you set it.
const phoneHandle = v => {
  const d = String(v).replace(/[^\d+]/g, ''), code = String(readLife().settings.phoneCode ?? '').replace(/\D/g, '');
  return d.startsWith('+') || !code ? d : d.startsWith('00') ? `+${d.slice(2)}` : `+${code}${d.replace(/^0/, '')}`;
};

// ---------- Mac actions (run only after you click "Do it" or ask by voice) ----------
const COMMANDS = { play: 'play', pause: 'pause', toggle: 'playpause', next: 'next track', previous: 'previous track' };
export const ACTIONS = {
  timer: a => Number.isFinite(+a.minutes) && +a.minutes > 0 && +a.minutes <= 240,
  alarm: a => /^\d{2}:\d{2}$/.test(a.time ?? ''),
  reminder: a => typeof a.title === 'string' && a.title.length <= 200,
  note: a => typeof a.title === 'string' && typeof a.body === 'string',
  event: a => typeof a.title === 'string' && !Number.isNaN(Date.parse(a.start)) && !Number.isNaN(Date.parse(a.end)),
  open_app: a => /^[\w .&'-]{1,40}$/.test(a.name ?? ''),
  focus: a => typeof a.on === 'boolean',
  music: a => !!COMMANDS[a.command],
  volume: a => (a.level != null && Number.isFinite(+a.level) && +a.level >= 0 && +a.level <= 100) || ['up', 'down', 'mute', 'unmute'].includes(a.change),
  open_url: a => /^https:\/\/\S+$/i.test(a.url ?? '') && a.url.length < 2000,
  search: a => typeof a.query === 'string' && a.query.trim().length > 0 && a.query.length <= 300,
  directions: a => typeof a.to === 'string' && a.to.trim().length > 0 && a.to.length <= 200,
  appearance: a => ['dark', 'light', 'toggle'].includes(a.mode),
  lock: () => true,
  // Messages and calls go out only after you confirm the recipient and text on screen.
  message: a => typeof a.to === 'string' && typeof a.text === 'string' && a.text.trim().length > 0 && a.text.length <= 1000 && a.confirmed === true,
  call: a => typeof a.to === 'string' && a.confirmed === true,
};
const run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 20_000 }, (e, out) => (e ? no(e) : ok(String(out)))));
const needMac = what => { if (!isMac) throw new Error(`${what} works on a Mac only.`); };
const need = (f, what) => { needMac(what); if (!feature(f)) throw new Error(`${what} is off. Turn it on in Settings › This Mac.`); };
const osa = async script => (await helper(['applescript'], script)).result;
const isoZ = d => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z');
export async function runAction(a) {
  if (!ACTIONS[a?.type]?.(a)) throw new Error('That action isn’t allowed.');
  switch (a.type) {
    case 'timer':
      setTimeout(() => notify('JARVIS', `${a.label ?? 'Timer'}: ${a.minutes} minutes are up.`), a.minutes * 60_000);
      notify('JARVIS', `${a.label ?? 'Timer'} started: ${a.minutes} min.`);
      return `Timer set for ${a.minutes} minutes.`;
    case 'alarm': {
      // macOS has no alarm clock API: an alerting reminder rings on the Mac and the iPhone.
      const [h, m] = a.time.split(':').map(Number), at = new Date(); at.setHours(h, m, 0, 0);
      if (at <= new Date()) at.setDate(at.getDate() + 1);
      const when = at.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      if (!isMac || !feature('reminders')) {
        setTimeout(() => notify('JARVIS', a.label ?? 'Alarm'), at - Date.now());
        return `Alarm set for ${when}. It rings while JARVIS is running on this computer.`;
      }
      await helper(['upsert'], JSON.stringify({ list: 'JARVIS', items: [{ title: `⏰ ${a.label ?? 'Alarm'}`, due: isoZ(at), alarm: true }] }));
      return `Alarm set for ${when}. It rings on your Mac and iPhone.`;
    }
    case 'reminder': {
      // Without Apple Reminders it becomes a JARVIS task.
      if (!isMac || !feature('reminders')) {
        const d = a.due && !Number.isNaN(Date.parse(a.due)) ? new Date(a.due) : new Date(), p = n => String(n).padStart(2, '0');
        const t = saveTask({ title: a.title, date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, start: a.due && /T/.test(a.due) ? `${p(d.getHours())}:${p(d.getMinutes())}` : null, mins: 15 });
        return `Added “${t.title}” to your plan${t.start ? ` at ${t.start}` : ''}.`;
      }
      const item = { title: a.title, ...(a.due && !Number.isNaN(Date.parse(a.due)) ? { due: isoZ(a.due), alarm: true } : {}) };
      await helper(['upsert'], JSON.stringify({ list: 'JARVIS', items: [item] }));
      return 'Added to your JARVIS reminders.';
    }
    case 'note': need('notes', 'Apple Notes'); await createNote(a.title, a.body); return 'Saved to Notes › JARVIS.';
    case 'event': need('calendar', 'Your calendar'); await helper(['add-event'], JSON.stringify({ title: a.title, start: isoZ(a.start), end: isoZ(a.end), notes: a.notes ?? '' })); return 'Added to your calendar.';
    case 'open_app': needMac('Opening apps'); await run('open', ['-a', a.name]).catch(() => { throw new Error(`Couldn’t find an app called ${a.name}.`); }); return `Opened ${a.name}.`;
    case 'focus':
      needMac('Focus');
      // Uses Shortcuts you create once: "JARVIS Focus On" / "JARVIS Focus Off" (each a single "Set Focus" action).
      await run('shortcuts', ['run', a.on ? 'JARVIS Focus On' : 'JARVIS Focus Off']).catch(() => { throw new Error('Create the "JARVIS Focus On/Off" shortcuts first (see Settings).'); });
      return a.on ? 'Focus on.' : 'Focus off.';
    case 'music': {
      needMac('Music control');
      const c = COMMANDS[a.command];
      await osa(`if application "Spotify" is running then
  tell application "Spotify" to ${c}
else
  tell application "Music" to ${c}
end if`);
      return { play: 'Playing.', pause: 'Paused.', toggle: 'Done.', next: 'Next track.', previous: 'Previous track.' }[a.command];
    }
    case 'volume': {
      needMac('Volume');
      if (a.change === 'mute' || a.change === 'unmute') { await osa(`set volume output muted ${a.change === 'mute'}`); return a.change === 'mute' ? 'Muted.' : 'Unmuted.'; }
      const level = a.level != null ? Math.round(+a.level) : null;
      const r = await osa(level != null ? `set volume output volume ${level} without output muted
return output volume of (get volume settings)` : `set v to output volume of (get volume settings)
set volume output volume (v ${a.change === 'up' ? '+' : '-'} 15) without output muted
return output volume of (get volume settings)`);
      return `Volume ${r}%.`;
    }
    case 'open_url': await openUrl(a.url); return 'Opened.';
    case 'search': await openUrl(`https://duckduckgo.com/?q=${encodeURIComponent(a.query)}`); return `Searching for ${a.query}.`;
    case 'directions': await openUrl(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a.to)}`); return `Directions to ${a.to} are open in Google Maps.`;
    case 'appearance':
      needMac('Light and dark mode');
      await osa(`tell application "System Events" to tell appearance preferences to set dark mode to ${a.mode === 'toggle' ? 'not dark mode' : a.mode === 'dark'}`);
      return a.mode === 'toggle' ? 'Switched appearance.' : `${a.mode === 'dark' ? 'Dark' : 'Light'} mode on.`;
    case 'lock': needMac('Locking the screen'); await run('pmset', ['displaysleepnow']); return 'Locked.';
    case 'message': {
      need('messages', 'Messages');
      const c = await findContact(a.to);
      if (!c) throw new Error(`I couldn’t find ${a.to} in your contacts.`);
      if (a.strict && !c.sure) throw Object.assign(new Error(`Not sure which contact “${a.to}” is.`), { code: 'ambiguous' });
      await osa(`tell application "Messages"
  set svc to 1st account whose service type = iMessage
  send ${asq(a.text)} to participant ${asq(c.handle)} of svc
end tell`);
      return `Sent to ${c.name}.`;
    }
    case 'call': {
      need('messages', 'Calling');
      const c = await findContact(a.to, { phoneOnly: true });
      if (!c) throw new Error(`I couldn’t find a number for ${a.to}.`);
      if (a.strict && !c.sure) throw Object.assign(new Error(`Not sure which contact “${a.to}” is.`), { code: 'ambiguous' });
      await run('open', [`facetime-audio://${c.handle}`]);
      return `Calling ${c.name} through your iPhone (confirm on the Mac).`;
    }
  }
}
export const newId = () => crypto.randomBytes(6).toString('hex');
