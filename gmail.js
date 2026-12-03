// Gmail, read-only, for any number of Google accounts. Uses your own Google Cloud OAuth client
// (data/google-client.json); tokens stay in data/google-tokens.json. JARVIS can read, never send or change mail.
import crypto from 'node:crypto';
import { read, write } from './store.js';

const F = { client: 'google-client.json', tokens: 'google-tokens.json', mail: 'mail.json' };
// Read-only Gmail and Drive.
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const KEEP_DAYS = 7, PER_ACCOUNT = 250;


// Accepts the JSON Google lets you download ({installed:{...}} or {web:{...}}) or {client_id, client_secret}.
export function client() {
  const c = read(F.client, null);
  const x = c?.installed ?? c?.web ?? c;
  return x?.client_id && x?.client_secret ? { id: x.client_id, secret: x.client_secret } : null;
}
export function saveClient({ client_id, client_secret }) {
  const id = String(client_id ?? '').trim(), secret = String(client_secret ?? '').trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('That doesn’t look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).');
  if (secret.length < 10) throw new Error('Client secret is missing.');
  write(F.client, { client_id: id, client_secret: secret });
}

const tokens = () => read(F.tokens, {});
export const accounts = () => Object.entries(tokens()).map(([email, t]) => ({ email, label: t.label ?? '', error: t.error ?? null, syncedAt: t.syncedAt ?? null, drive: /drive/.test(t.scope ?? '') }));

// ---------- OAuth (PKCE, loopback redirect) ----------
const pending = new Map();
export function startLogin(redirect, hint) {
  const c = client();
  if (!c) throw new Error('Add your Google OAuth client first.');
  const state = crypto.randomBytes(16).toString('hex'), verifier = crypto.randomBytes(48).toString('base64url');
  pending.set(state, { verifier, at: Date.now() });
  for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60_000) pending.delete(k);
  const q = new URLSearchParams({
    client_id: c.id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent select_account',
    state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    ...(hint ? { login_hint: hint } : {}),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}
export const isPendingState = s => pending.has(s);

async function tokenRequest(params) {
  const c = client();
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...params, client_id: c.id, client_secret: c.secret }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.error || `Google token error ${r.status}`); e.code = j.error; throw e; }
  return j;
}

export async function finishLogin(params, redirect) {
  const p = pending.get(params.get('state'));
  pending.delete(params.get('state'));
  if (!p) throw new Error('This sign-in link expired. Try again.');
  if (params.get('error')) throw new Error(params.get('error') === 'access_denied' ? 'Access was not granted.' : params.get('error'));
  const t = await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirect, code_verifier: p.verifier });
  if (!t.refresh_token) throw new Error('Google did not return a refresh token. Remove JARVIS from your Google account’s third-party access and try again.');
  const prof = await fetch(`${API}/profile`, { headers: { Authorization: `Bearer ${t.access_token}` } }).then(r => r.json());
  if (!prof.emailAddress) throw new Error('Could not read the account’s email address.');
  const all = tokens();
  all[prof.emailAddress] = { ...all[prof.emailAddress], refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + (t.expires_in ?? 3600) * 1000, scope: t.scope ?? '', error: null };
  write(F.tokens, all);
  return prof.emailAddress;
}

export function removeAccount(email) {
  const all = tokens(); delete all[email]; write(F.tokens, all);
  const mail = read(F.mail, {}); delete mail[email]; write(F.mail, mail);
}
export function setLabel(email, label) {
  const all = tokens(); if (!all[email]) return;
  all[email].label = String(label).slice(0, 30); write(F.tokens, all);
}

async function accessToken(email, force = false) {
  const all = tokens(), t = all[email];
  if (!t) throw new Error('Unknown account');
  if (!force && t.access_token && Date.now() < t.expires_at - 60_000) return t.access_token;
  try {
    const j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    Object.assign(t, { access_token: j.access_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000, error: null });
    write(F.tokens, all);
    return t.access_token;
  } catch (e) {
    if (e.code === 'invalid_grant') { t.error = 'Sign-in expired. Reconnect this account.'; write(F.tokens, all); }
    throw e;
  }
}

async function gapi(email, p, retry = true) {
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${await accessToken(email, !retry)}` } });
  if (r.status === 401 && retry) return gapi(email, p, false);
  if (!r.ok) throw new Error(`Gmail ${r.status}`);
  return r.json();
}

// ---------- sync ----------
const decode = s => String(s ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
function parseFrom(v) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(v ?? '');
  return m ? { name: m[1].trim() || m[2], addr: m[2].toLowerCase() } : { name: (v ?? '').trim(), addr: (v ?? '').trim().toLowerCase() };
}
const CATS = { CATEGORY_PERSONAL: 'primary', CATEGORY_PROMOTIONS: 'promotions', CATEGORY_SOCIAL: 'social', CATEGORY_UPDATES: 'updates', CATEGORY_FORUMS: 'forums' };
const AUTOMATED = /no-?reply|do-?not-?reply|notifications?@|mailer|newsletter|digest|alerts?@|bounce|support@.*\.(com|io)$/i;

function shape(email, m) {
  const h = Object.fromEntries((m.payload?.headers ?? []).map(x => [x.name.toLowerCase(), x.value]));
  const from = parseFrom(h.from), labels = m.labelIds ?? [];
  const category = Object.entries(CATS).find(([k]) => labels.includes(k))?.[1] ?? 'primary';
  const unread = labels.includes('UNREAD'), important = labels.includes('IMPORTANT');
  return {
    id: m.id, threadId: m.threadId, account: email, fromName: from.name, from: from.addr, subject: h.subject ?? '(no subject)',
    date: Number(m.internalDate), snippet: decode(m.snippet).slice(0, 300), unread, important, category,
    attention: unread && category === 'primary' && !AUTOMATED.test(from.addr),
  };
}

export async function syncAll() {
  const mail = read(F.mail, {}), all = tokens(), cutoff = Date.now() - KEEP_DAYS * 86400_000;
  for (const email of Object.keys(all)) {
    try {
      const list = await gapi(email, `/messages?${new URLSearchParams({ q: `in:inbox newer_than:${KEEP_DAYS}d`, maxResults: '150' })}`);
      const known = new Map((mail[email] ?? []).map(m => [m.id, m]));
      const ids = (list.messages ?? []).map(m => m.id);
      const fresh = [];
      // Re-read label state for everything still in the inbox (cheap metadata calls), a few at a time.
      for (let k = 0; k < ids.length; k += 8) {
        const got = await Promise.all(ids.slice(k, k + 8).map(id => gapi(email, `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`).catch(() => null)));
        for (const m of got) if (m) fresh.push(shape(email, m));
      }
      for (const m of fresh) known.set(m.id, m);
      const inbox = new Set(ids);
      mail[email] = [...known.values()].filter(m => inbox.has(m.id) && m.date >= cutoff).sort((a, b) => b.date - a.date).slice(0, PER_ACCOUNT);
      const t = tokens(); if (t[email]) { t[email].syncedAt = new Date().toISOString(); t[email].error = null; write(F.tokens, t); }
    } catch (e) {
      const t = tokens(); if (t[email] && !t[email].error) { t[email].error = e.message; write(F.tokens, t); }
      console.error('[gmail]', email, e.message);
    }
  }
  write(F.mail, mail);
  return mail;
}

export function readMail() {
  const mail = read(F.mail, {});
  return Object.values(mail).flat().sort((a, b) => b.date - a.date);
}

// ---------- Google Drive (read-only): recently edited files and the text of recent Google Docs ----------
async function gget(email, url, retry = true) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(email, !retry)}` } });
  if (r.status === 401 && retry) return gget(email, url, false);
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message ?? `Drive ${r.status}`); }
  return r;
}
export async function syncDrive(days = 30) {
  const all = tokens(), out = { at: new Date().toISOString(), files: [], docs: {}, errors: {} };
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  for (const [email, t] of Object.entries(all)) {
    if (!/drive/.test(t.scope ?? '')) continue;
    try {
      const q = new URLSearchParams({ q: `modifiedTime > '${since}' and trashed = false`, orderBy: 'modifiedTime desc', pageSize: '40',
        fields: 'files(id,name,mimeType,modifiedTime,webViewLink,modifiedByMe,lastModifyingUser(displayName))' });
      const { files = [] } = await (await gget(email, `https://www.googleapis.com/drive/v3/files?${q}`)).json();
      out.files.push(...files.map(f => ({ account: email, id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, url: f.webViewLink, byMe: !!f.modifiedByMe, by: f.lastModifyingUser?.displayName ?? '' })));
      for (const f of files.filter(f => f.mimeType === 'application/vnd.google-apps.document').slice(0, 6)) {
        try { out.docs[f.name] = (await (await gget(email, `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`)).text()).slice(0, 6000); } catch { /* skip */ }
      }
    } catch (e) { out.errors[email] = /has not been used|disabled/i.test(e.message) ? 'Turn on the Google Drive API in your Google Cloud project.' : e.message; }
  }
  out.files.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  write('drive.json', out);
  return out;
}
export const readDrive = () => read('drive.json', { files: [], docs: {}, errors: {} });

// Lets the chat's Drive tools reuse this account's sign-in.
export const driveGet = gget;
