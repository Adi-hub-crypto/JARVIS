// Phone access. On the computer itself (127.0.0.1) JARVIS is open; anything arriving through Tailscale
// (a *.ts.net host) needs a PIN session. The Apple Health Shortcut uses a separate ingest key.
import crypto from 'node:crypto';
import * as store from './store.js';

const read = () => store.read('auth.json', {});
const write = v => store.write('auth.json', v);

export const LOCAL_HOSTS = port => [`127.0.0.1:${port}`, `localhost:${port}`];
export const isTailnetHost = h => /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(h ?? '');

export function setPin(pin) {
  if (!/^\d{4,8}$/.test(String(pin))) throw new Error('Use 4 to 8 digits.');
  const salt = crypto.randomBytes(16).toString('hex');
  const a = read();
  write({ ...a, pin: { salt, hash: crypto.scryptSync(String(pin), salt, 32).toString('hex') }, sessions: {} });   // a new PIN signs every phone out
}
export const hasPin = () => !!read().pin;

const attempts = [];
export function login(pin) {
  const now = Date.now();
  while (attempts.length && now - attempts[0] > 15 * 60_000) attempts.shift();
  if (attempts.length >= 5) throw new Error('Too many tries. Wait 15 minutes.');
  const a = read();
  if (!a.pin) throw new Error('Set a PIN on your computer first (Settings › Phone).');
  const got = crypto.scryptSync(String(pin), a.pin.salt, 32);
  if (!crypto.timingSafeEqual(got, Buffer.from(a.pin.hash, 'hex'))) { attempts.push(now); throw new Error('Wrong PIN.'); }
  const token = crypto.randomBytes(32).toString('hex');
  a.sessions = Object.fromEntries(Object.entries(a.sessions ?? {}).filter(([, s]) => s.exp > now));
  a.sessions[crypto.createHash('sha256').update(token).digest('hex')] = { exp: now + 30 * 86400_000 };
  write(a);
  return token;
}
export function validSession(cookieHeader) {
  const token = /(?:^|;\s*)jarvis_s=([a-f0-9]{64})/.exec(cookieHeader ?? '')?.[1];
  if (!token) return false;
  const s = read().sessions?.[crypto.createHash('sha256').update(token).digest('hex')];
  return !!s && s.exp > Date.now();
}
export function signOutAll() { const a = read(); a.sessions = {}; write(a); }

export function ingestKey() {
  const a = read();
  if (!a.ingestKey) { a.ingestKey = crypto.randomBytes(18).toString('base64url'); write(a); }
  return a.ingestKey;
}
export const validIngestKey = k => !!k && k.length === ingestKey().length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ingestKey()));
