// Looking things up. Searches go to your own SearXNG server if you set one, otherwise to Wikipedia.
// Pages are read only from addresses you typed or that a search returned, and never from your own network.
import dns from 'node:dns/promises';
import net from 'node:net';
import { read, write } from './store.js';

const UA = { 'User-Agent': 'jarvis-local/1.0' };
const strip = h => h.replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

export const webConfig = () => ({ searx: process.env.JARVIS_SEARXNG || read('web.json', {}).searx || '' });
export function saveWeb({ searx }) {
  const u = String(searx ?? '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\/[^\s/]+/.test(u)) throw new Error('The address should start with http:// or https://');
  write('web.json', { searx: u });
}

export async function search(query) {
  const q = String(query ?? '').trim().slice(0, 200), { searx } = webConfig();
  if (!q) throw new Error('Nothing to search for.');
  if (searx) {
    const r = await fetch(`${searx}/search?${new URLSearchParams({ q, format: 'json' })}`, { headers: UA, signal: AbortSignal.timeout(15_000) }).catch(() => { throw new Error(`Your SearXNG server at ${searx} didn’t answer.`); });
    if (!r.ok) throw new Error(`SearXNG answered ${r.status}. Turn on the JSON format in its settings.`);
    return (await r.json()).results?.slice(0, 8).map(x => ({ title: x.title, url: x.url, text: strip(String(x.content ?? '')).slice(0, 300) })) ?? [];
  }
  const p = new URLSearchParams({ action: 'query', list: 'search', srsearch: q, srlimit: '6', format: 'json', utf8: '1' });
  const r = await fetch(`https://en.wikipedia.org/w/api.php?${p}`, { headers: UA, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Wikipedia answered ${r.status}.`);
  return ((await r.json()).query?.search ?? []).map(x => ({ title: x.title, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`, text: strip(x.snippet) }));
}

// Private, loopback and link-local addresses: your router, your NAS, JARVIS itself.
export function isPrivate(ip) {
  if (net.isIPv6(ip)) { const v = ip.toLowerCase(); if (v.startsWith('::ffff:')) return isPrivate(v.slice(7)); return v === '::' || v === '::1' || /^(fc|fd|fe[89ab]|ff)/.test(v); }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
}
async function assertPublic(url) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only web pages can be opened.');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('That address isn’t a public web page.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map(x => x.address);
  if (!ips.length) throw new Error(`Couldn’t find ${host}.`);
  if (ips.some(isPrivate)) throw new Error('That address is on a private network, so JARVIS won’t open it.');
}

export async function readPage(address) {
  let url; try { url = new URL(address); } catch { throw new Error('That isn’t a web address.'); }
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const r = await fetch(url, { headers: { ...UA, Accept: 'text/html,text/plain' }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url); continue; }
    if (!r.ok) throw new Error(`${url.hostname} answered ${r.status}.`);
    if (!/text\/(html|plain)|json/.test(r.headers.get('content-type') ?? '')) throw new Error('That page isn’t text.');
    const parts = []; let size = 0;
    for await (const c of r.body) { parts.push(c); size += c.length; if (size > 1_500_000) break; }
    const body = Buffer.concat(parts).toString('utf8');
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1]?.trim() ?? url.hostname;
    return { title: strip(title), url: url.href, text: strip(/<(article|main)[\s\S]*<\/\1>/i.exec(body)?.[0] ?? body).slice(0, 12_000) };
  }
  throw new Error('That page redirects too many times.');
}
