// Strava: read-only activities through your own Strava API app (strava.com/settings/api).
import crypto from 'node:crypto';
import { read, write, removeFile } from './store.js';


const cfg = () => read('strava-config.json', {});
export const stravaStatus = () => { const c = cfg(); return { configured: !!c.client_id, connected: !!c.refresh_token, athlete: c.athlete ?? null, error: c.error ?? null }; };
export function saveStrava({ client_id, client_secret }) {
  if (!/^\d{3,10}$/.test(String(client_id ?? '').trim())) throw new Error('Strava Client ID is a number, e.g. 123456.');
  if (String(client_secret ?? '').trim().length < 20) throw new Error('Paste the full Client Secret.');
  write('strava-config.json', { client_id: String(client_id).trim(), client_secret: String(client_secret).trim() });
}
export const removeStrava = () => { removeFile('strava-config.json'); removeFile('strava.json'); };

let pendingState = null;
export function startLogin(redirect) {
  const c = cfg();
  if (!c.client_id) throw new Error('Add your Strava app first.');
  pendingState = crypto.randomBytes(12).toString('hex');
  return `https://www.strava.com/oauth/authorize?${new URLSearchParams({ client_id: c.client_id, redirect_uri: redirect, response_type: 'code', approval_prompt: 'auto', scope: 'read,activity:read_all', state: pendingState })}`;
}

async function token(params) {
  const c = cfg();
  const r = await fetch('https://www.strava.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: c.client_id, client_secret: c.client_secret, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || `Strava ${r.status}`), { status: r.status });
  const next = { ...c, access_token: j.access_token, refresh_token: j.refresh_token ?? c.refresh_token, expires_at: (j.expires_at ?? 0) * 1000, error: null, ...(j.athlete ? { athlete: `${j.athlete.firstname ?? ''} ${j.athlete.lastname ?? ''}`.trim() } : {}) };
  write('strava-config.json', next);
  return next;
}

export async function finishLogin(params) {
  if (!pendingState || params.get('state') !== pendingState) throw new Error('This Strava sign-in link expired.');
  pendingState = null;
  if (params.get('error')) throw new Error('Access was not granted.');
  if (!/activity:read/.test(params.get('scope') ?? '')) throw new Error('Tick “View data about your activities” when you approve.');
  await token({ code: params.get('code'), grant_type: 'authorization_code' });
}

async function access() {
  const c = cfg();
  if (c.access_token && Date.now() < c.expires_at - 60_000) return c.access_token;
  return (await token({ grant_type: 'refresh_token', refresh_token: c.refresh_token })).access_token;
}

export async function syncStrava() {
  if (!cfg().refresh_token) return;
  try {
    const after = Math.floor(Date.now() / 1000) - 60 * 86400;
    const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100`, { headers: { Authorization: `Bearer ${await access()}` } });
    if (!r.ok) throw new Error(`Strava ${r.status}`);
    const acts = (await r.json()).map(a => ({
      id: a.id, name: a.name, type: a.sport_type ?? a.type, start: a.start_date_local, distance: a.distance, moving: a.moving_time, elapsed: a.elapsed_time,
      elevation: a.total_elevation_gain, avgHr: a.average_heartrate ?? null, maxHr: a.max_heartrate ?? null, avgSpeed: a.average_speed, kudos: a.kudos_count,
      sufferScore: a.suffer_score ?? null, prs: a.pr_count ?? 0,
    }));
    write('strava.json', { at: new Date().toISOString(), activities: acts });
  } catch (e) {
    const c = cfg(); write('strava-config.json', { ...c, error: e.message });
  }
}
export const readStrava = () => read('strava.json', { activities: [] });
