// WHOOP API client: OAuth login, token refresh, paginated fetch and a local cache.
// You bring your own WHOOP developer app; the login stays in data/tokens.json.
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { read, write, removeFile, dataPath } from './store.js';

const TOKENS = 'tokens.json';
const CACHE = 'cache.json';

const API = 'https://api.prod.whoop.com/developer';
const AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const SCOPES = 'offline read:profile read:body_measurement read:cycles read:recovery read:sleep read:workout';
export const REDIRECT_URI = process.env.WHOOP_REDIRECT_URI || 'http://localhost:3000/callback';

export class NotConnected extends Error {}

// Your own WHOOP developer app: environment variables first, then what you pasted in Settings.
export function credentials() {
  const saved = read('whoop-app.json', {});
  const id = process.env.WHOOP_CLIENT_ID || saved.id, secret = process.env.WHOOP_CLIENT_SECRET || saved.secret;
  if (!id || !secret) throw new Error('Add your WHOOP app in Settings first.');
  return { id, secret };
}
export const hasCredentials = () => { try { credentials(); return true; } catch { return false; } };
export function saveCredentials({ id, secret }) {
  if (!/^[\w-]{8,80}$/.test(String(id ?? '').trim()) || String(secret ?? '').trim().length < 16) throw new Error('Paste the Client ID and Client Secret from developer.whoop.com.');
  write('whoop-app.json', { id: String(id).trim(), secret: String(secret).trim() });
}
export function disconnect() { for (const f of [TOKENS, 'whoop-app.json', CACHE]) removeFile(f); }

export const isConnected = () => !!read(TOKENS, null)?.refresh_token;

async function tokenRequest(params) {
  const { id, secret } = credentials();
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: id, client_secret: secret }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(`WHOOP token request failed (${r.status}): ${body.error_description || body.error || 'unknown error'}`);
    err.status = r.status;
    throw err;
  }
  const prev = read(TOKENS, null) ?? {};
  const tokens = {
    access_token: body.access_token,
    refresh_token: body.refresh_token ?? prev.refresh_token,
    expires_at: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
  write(TOKENS, tokens);
  return tokens;
}

let refreshing = null;
export async function accessToken({ force = false } = {}) {
  const t = read(TOKENS, null);
  if (!t?.refresh_token) throw new NotConnected('WHOOP is not connected');
  if (!force && Date.now() < t.expires_at - 60_000) return t.access_token;
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, scope: 'offline' })
    .catch(e => {
      // A rejected refresh token means the login is gone; anything else is worth retrying later.
      if (e.status === 400 || e.status === 401) {
        fs.rmSync(dataPath(TOKENS), { force: true });
        throw new NotConnected('WHOOP login expired. Connect again.');
      }
      throw e;
    })
    .finally(() => { refreshing = null; });
  return (await refreshing).access_token;
}

// Starts a one-shot callback listener on the registered redirect URI and returns the WHOOP consent URL.
let pendingLogin = null;
export function startLogin(doneUrl) {
  const { id } = credentials();
  const redirect = new URL(REDIRECT_URI);
  const state = crypto.randomBytes(16).toString('hex');
  pendingLogin?.close();

  const handler = async (req, res) => {
    const url = new URL(req.url, REDIRECT_URI);
    if (url.pathname !== redirect.pathname) { res.writeHead(404).end(); return; }
    const finish = (msg) => {
      res.writeHead(302, { Location: `${doneUrl}?login=${encodeURIComponent(msg)}` }).end();
      pendingLogin?.close();
    };
    if (url.searchParams.get('state') !== state) return finish('state-mismatch');
    if (url.searchParams.get('error')) return finish(url.searchParams.get('error'));
    try {
      await tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: REDIRECT_URI });
      finish('ok');
    } catch (e) {
      finish(e.message);
    }
  };

  // Browsers may resolve "localhost" to either IPv4 or IPv6, so listen on both loopback addresses.
  const servers = ['127.0.0.1', '::1'].map(host => {
    const s = http.createServer(handler);
    s.on('error', () => {});
    s.listen(Number(redirect.port || 80), host);
    return s;
  });
  const timer = setTimeout(() => pendingLogin?.close(), 10 * 60_000);
  pendingLogin = { close() { clearTimeout(timer); servers.forEach(s => s.close()); pendingLogin = null; } };

  const q = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: REDIRECT_URI, scope: SCOPES, state });
  return `${AUTH_URL}?${q}`;
}

async function api(p, getToken, attempt = 0) {
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${await getToken({ force: attempt > 0 })}` } });
  if (r.status === 401 && attempt === 0) return api(p, getToken, 1);
  if (r.status === 429 && attempt < 4) {
    await new Promise(ok => setTimeout(ok, (Number(r.headers.get('retry-after')) || 15) * 1000));
    return api(p, getToken, attempt + 1);
  }
  if (!r.ok) throw new Error(`WHOOP API ${p.split('?')[0]} failed (${r.status})`);
  return r.json();
}

async function fetchAll(endpoint, start, getToken) {
  const out = [];
  let next;
  do {
    const q = new URLSearchParams({ limit: '25' });
    if (start) q.set('start', start);
    if (next) q.set('nextToken', next);
    const page = await api(`${endpoint}?${q}`, getToken);
    out.push(...(page.records ?? []));
    next = page.next_token;
  } while (next);
  return out;
}

export const readCache = () => read(CACHE, null) ?? { cycles: [], recoveries: [], sleeps: [], workouts: [] };

function upsert(existing, fresh, key) {
  const map = new Map(existing.map(r => [r[key], r]));
  for (const r of fresh) map.set(r[key], r);
  return [...map.values()].sort((a, b) => (b.start ?? b.created_at).localeCompare(a.start ?? a.created_at));
}

// First run pulls full history; later runs re-pull the last 14 days so late scores and edits land.
export async function sync({ getToken = accessToken, full = false } = {}) {
  const cache = readCache();
  const start = !full && cache.syncedAt ? new Date(Date.parse(cache.syncedAt) - 14 * 86400_000).toISOString() : undefined;
  const [profile, body, cycles, recoveries, sleeps, workouts] = await Promise.all([
    api('/v2/user/profile/basic', getToken),
    api('/v2/user/measurement/body', getToken),
    fetchAll('/v2/cycle', start, getToken),
    fetchAll('/v2/recovery', start, getToken),
    fetchAll('/v2/activity/sleep', start, getToken),
    fetchAll('/v2/activity/workout', start, getToken),
  ]);
  const next = {
    syncedAt: new Date().toISOString(),
    profile,
    body,
    cycles: upsert(cache.cycles, cycles, 'id'),
    recoveries: upsert(cache.recoveries, recoveries, 'cycle_id'),
    sleeps: upsert(cache.sleeps, sleeps, 'id'),
    workouts: upsert(cache.workouts, workouts, 'id'),
  };
  write(CACHE, next);
  return next;
}
