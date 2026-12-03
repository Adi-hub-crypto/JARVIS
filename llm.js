// Runs open models. Two kinds of server work:
//   ollama  Ollama's own API on this computer (the default)
//   openai  anything that speaks /v1/chat/completions: LM Studio, llama.cpp, vLLM, LocalAI, or a hosted open model
// Chat replies can call JARVIS's tools (lib/tools.js); the loop runs here, inside the server.
import os from 'node:os';
import { read, write } from './store.js';

const OLLAMA = 'http://127.0.0.1:11434';
const MAX_ROUNDS = 8, IDLE_MS = 240_000;
const gb = os.totalmem() / 2 ** 30;

// Sizes are the 4-bit builds on ollama.com (checked December 2026).
export const RECOMMENDED = [
  { name: 'qwen3.5:4b', size: '3–4 GB', ram: 8, note: 'Runs on most laptops with 8 GB of memory.' },
  { name: 'qwen3.5:9b', size: '7 GB', ram: 16, note: 'Good tool use. Wants 16 GB.' },
  { name: 'gpt-oss:20b', size: '14 GB', ram: 24, note: 'Slower and steadier. Cannot read pictures.' },
  { name: 'qwen3.5:27b', size: '17–20 GB', ram: 32, note: 'The best of these. Wants 32 GB or a good GPU.' },
];
export const suggestedModel = () => RECOMMENDED.filter(m => m.ram <= gb + 1).at(-1)?.name ?? RECOMMENDED[0].name;

// ---------- settings ----------
const trimUrl = u => String(u ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, '').replace(/\/api$/, '');
export function config() {
  const c = read('ai.json', {});
  const provider = process.env.JARVIS_AI === 'openai' ? 'openai' : c.provider ?? 'ollama';
  return {
    provider, url: trimUrl(process.env.JARVIS_AI_URL || c.url) || (provider === 'ollama' ? OLLAMA : 'http://127.0.0.1:1234'),
    model: process.env.JARVIS_MODEL || c.model || '', key: process.env.JARVIS_AI_KEY || c.key || '',
    ctx: Number(c.ctx) || (gb <= 9 ? 8192 : gb <= 20 ? 16384 : 32768), think: !!c.think, vision: !!c.vision,
  };
}
export function saveConfig(b) {
  const c = read('ai.json', {}), next = { ...c };
  if (['ollama', 'openai'].includes(b.provider)) { if (b.provider !== (c.provider ?? 'ollama')) { next.model = ''; next.url = ''; next.key = ''; } next.provider = b.provider; }
  if (b.url != null) { const u = trimUrl(b.url); if (u && !/^https?:\/\/[^\s/]+/.test(u)) throw new Error('The address should start with http:// or https://'); if (u !== trimUrl(c.url)) next.key = ''; next.url = u; }
  if (b.model != null) next.model = String(b.model).trim().slice(0, 120);
  if (b.key) next.key = String(b.key).trim();
  if (b.key === '') next.key = '';
  if (b.ctx != null) next.ctx = Math.max(4096, Math.min(131072, Number(b.ctx) || 0)) || undefined;
  if (b.think != null) next.think = !!b.think;
  if (b.vision != null) next.vision = !!b.vision;
  write('ai.json', next);
  caps.clear(); problem = null;
}

let problem = null;   // the last thing that went wrong talking to the model, shown in the app until a reply works
export const aiStatus = () => { const c = config(); return { provider: c.provider, url: c.url, model: c.model, ready: !!c.model, problem, hasKey: !!c.key, local: isLocal(c.url) }; };
export const isLocal = url => { try { const h = new URL(url).hostname; return h === 'localhost' || h === '[::1]' || /^(127|10)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local'); } catch { return false; } };

class LlmError extends Error { constructor(code, message) { super(message); this.code = code; } }
const headers = c => ({ 'Content-Type': 'application/json', ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}) });
async function http(c, p, body, { signal, timeout = 8_000, method } = {}) {
  let r;
  const s = signal ?? AbortSignal.timeout(timeout);
  try { r = await fetch(c.url + p, { method: method ?? (body ? 'POST' : 'GET'), headers: headers(c), body: body ? JSON.stringify(body) : undefined, signal: s }); }
  catch (e) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : e;
    throw new LlmError('unreachable', c.provider === 'ollama' ? `Ollama isn’t running at ${c.url}. Open the Ollama app, then try again.` : `Nothing answered at ${c.url}. Start your model server, or check the address in Settings.`);
  }
  if (r.ok) return r;
  const text = await r.text().catch(() => '');
  let msg = text; try { const j = JSON.parse(text); msg = j.error?.message ?? j.error ?? j.message ?? text; } catch { /* plain text */ }
  msg = String(msg).slice(0, 300);
  if (r.status === 401 || r.status === 403) throw new LlmError('auth', 'The model server rejected the API key. Check it in Settings › AI model.');
  if (r.status === 404) throw new LlmError('model', c.provider === 'ollama' ? `Ollama doesn’t have “${body?.model ?? c.model}”. Download it in Settings › AI model.` : `The server doesn’t know “${body?.model ?? c.model}”.`);
  if (r.status === 429) throw new LlmError('limit', `The model server is busy or over its limit. ${msg}`);
  throw Object.assign(new LlmError('server', msg || `The model server answered ${r.status}.`), { status: r.status });
}

// ---------- what's installed and what each model can do ----------
export async function listModels() {
  const c = config();
  if (c.provider === 'ollama') {
    const { models = [] } = await (await http(c, '/api/tags')).json();
    return Promise.all(models.filter(m => !/embed/i.test(m.name)).map(async m => ({ name: m.name, size: m.size, ...(await capabilities(m.name)) })));
  }
  const j = await (await http(c, '/v1/models')).json();
  return (j.data ?? j.models ?? []).map(m => ({ name: m.id ?? m.name, size: null, tools: true, vision: c.vision, thinking: false })).filter(m => m.name && !/embed/i.test(m.name));
}
const caps = new Map();
async function capabilities(model) {
  const c = config();
  if (c.provider !== 'ollama') return { tools: !caps.get(`${model}:notools`), vision: c.vision, thinking: false };
  if (!caps.has(model)) {
    const j = await http(c, '/api/show', { model }).then(r => r.json()).catch(() => null);
    const list = j?.capabilities ?? [];
    const v = { tools: list.includes('tools') && !caps.get(`${model}:notools`), vision: list.includes('vision'), thinking: list.includes('thinking') };
    if (!j) return v;
    caps.set(model, v);
  }
  return caps.get(model);
}

// Downloads a model through Ollama. One at a time; the page polls pullStatus().
let pulling = null;
export const pullStatus = () => pulling && { model: pulling.model, status: pulling.status, done: pulling.done, total: pulling.total, finished: !!pulling.finished, error: pulling.error ?? null };
export function pull(model) {
  if (!/^[\w./:-]{2,100}$/.test(model ?? '')) throw new Error('That isn’t a model name.');
  const c = config();
  if (c.provider !== 'ollama') throw new Error('Downloads work with Ollama.');
  if (pulling && !pulling.finished && !pulling.error) throw new Error(`Already downloading ${pulling.model}.`);
  const ctl = new AbortController(), job = pulling = { model, status: 'Starting', done: 0, total: 0, ctl };
  (async () => {
    const r = await http(c, '/api/pull', { model, stream: true }, { signal: ctl.signal });
    for await (const line of lines(r.body)) {
      const j = JSON.parse(line);
      if (j.error) throw new Error(j.error);
      Object.assign(job, { status: j.status ?? job.status, ...(j.total ? { total: j.total, done: j.completed ?? 0 } : {}) });
    }
    job.finished = true;
    if (!config().model) saveConfig({ model });
  })().catch(e => { job.error = ctl.signal.aborted ? 'Stopped.' : e.message; });
}
export const cancelPull = () => pulling?.ctl.abort();

// ---------- streaming helpers ----------
async function* lines(body) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) yield l; }
  }
  if (buf.trim()) yield buf.trim();
}

// Passes answer text through as it arrives, leaving out <think>…</think>, and holds back anything that looks like a
// tool call written as text (small models sometimes do that) until the reply is complete.
class Filter {
  constructor(emit) { this.emit = emit; this.raw = ''; this.sent = 0; this.held = false; }
  get text() { return this.raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^[\s\S]*?<\/think>/, '').trimStart(); }
  push(s) {
    if (!s) return;
    this.raw += s;
    const t = this.text;
    if (/^(<tool_call|\{|\[\s*\{|```(json|tool)?\s*\{)/.test(t) || /<tool_call/.test(t)) { this.held = true; return; }
    // Wait until it's clear the reply isn't starting a tag or a JSON block.
    if (t.length < 4 || /^(<|`)/.test(t) && t.length < 14) return;
    const safe = t.lastIndexOf('<') >= t.length - 12 && t.lastIndexOf('<') > 0 ? t.lastIndexOf('<') : t.length;
    if (safe > this.sent) { this.emit(t.slice(this.sent, safe)); this.sent = safe; }
  }
  finish() { const t = this.text; if (!this.held && t.length > this.sent) { this.emit(t.slice(this.sent)); this.sent = t.length; } return t; }
}

// A tool call written out as text: <tool_call>{…}</tool_call>, a JSON object, or a fenced JSON block.
export function callsFromText(text, names) {
  const chunks = [...text.matchAll(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g)].map(m => m[1]);
  if (!chunks.length) { const m = /^```(?:json|tool)?\s*([\s\S]*?)```\s*$/.exec(text.trim()); chunks.push(m ? m[1] : text.trim()); }
  const out = [];
  for (const c of chunks) {
    let j; try { j = JSON.parse(c); } catch { continue; }
    for (const x of Array.isArray(j) ? j : [j]) {
      const name = x?.name ?? x?.tool ?? x?.function?.name, args = x?.arguments ?? x?.parameters ?? x?.args ?? x?.function?.arguments ?? {};
      if (names.has(name)) out.push({ name, args: typeof args === 'string' ? safeJson(args) : args });
    }
  }
  return out;
}
const safeJson = s => { try { return JSON.parse(s || '{}'); } catch { return null; } };

// ---------- one round trip ----------
// messages: [{role, content, images?, calls?, tool?}]. Returns {text, calls:[{id,name,args}]}.
async function round(c, messages, { tools, caps: can, onText, signal, json, touch }) {
  const filter = new Filter(onText);
  const calls = [];
  if (c.provider === 'ollama') {
    const body = {
      model: c.model, stream: true, keep_alive: '30m', options: { num_ctx: c.ctx, temperature: json ? 0.2 : 0.4 },
      messages: messages.map(m => ({ role: m.role, content: m.content, ...(m.images?.length && can.vision ? { images: m.images.map(i => i.data) } : {}),
        ...(m.calls ? { tool_calls: m.calls.map(x => ({ function: { name: x.name, arguments: x.args ?? {} } })) } : {}), ...(m.role === 'tool' ? { tool_name: m.tool } : {}) })),
      ...(tools?.length ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
      ...(json ? { format: 'json' } : {}),
      // gpt-oss can't switch thinking off, only turn it down.
      ...(can.thinking ? { think: /gpt-oss/.test(c.model) ? (c.think ? 'medium' : 'low') : c.think && !json } : {}),
    };
    const r = await http(c, '/api/chat', body, { signal });
    for await (const line of lines(r.body)) {
      touch();
      const j = JSON.parse(line);
      if (j.error) throw new LlmError('server', String(j.error).slice(0, 300));
      filter.push(j.message?.content);
      for (const t of j.message?.tool_calls ?? []) calls.push({ id: t.id ?? `c${calls.length}`, name: t.function?.name, args: typeof t.function?.arguments === 'string' ? safeJson(t.function.arguments) : t.function?.arguments ?? {} });
    }
  } else {
    const body = {
      model: c.model, stream: true, temperature: json ? 0.2 : 0.4,
      messages: messages.map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.id, content: m.content }
        : { role: m.role, content: m.images?.length && can.vision ? [{ type: 'text', text: m.content }, ...m.images.map(i => ({ type: 'image_url', image_url: { url: `data:${i.type};base64,${i.data}` } }))] : m.content,
          ...(m.calls ? { tool_calls: m.calls.map(x => ({ id: x.id, type: 'function', function: { name: x.name, arguments: JSON.stringify(x.args ?? {}) } })) } : {}) }),
      ...(tools?.length ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
    };
    const r = await http(c, '/v1/chat/completions', body, { signal });
    for await (const line of lines(r.body)) {
      touch();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      const j = JSON.parse(data);
      if (j.error) throw new LlmError('server', String(j.error.message ?? j.error).slice(0, 300));
      const d = j.choices?.[0]?.delta ?? {};
      filter.push(d.content);
      // Tool calls arrive in pieces: the name once, the arguments bit by bit.
      for (const t of d.tool_calls ?? []) {
        const k = t.index ?? 0;
        calls[k] ??= { id: t.id || `c${k}`, name: '', args: '' };
        if (t.id) calls[k].id = t.id;
        if (t.function?.name) calls[k].name += t.function.name;
        if (t.function?.arguments) calls[k].args += t.function.arguments;
      }
    }
    for (const x of calls) if (x) x.args = safeJson(x.args);
  }
  let text = filter.finish();
  let found = calls.filter(x => x?.name);
  if (!found.length && filter.held) {
    found = callsFromText(text, new Set((tools ?? []).map(t => t.name))).map((x, k) => ({ id: `t${k}`, ...x }));
    if (found.length) text = '';
    else onText(text.slice(filter.sent));   // it was just an answer that looked like JSON
  }
  return { text: text.trim(), calls: found };
}

// Local models handle one job at a time. Chat goes first: background jobs wait until nobody is talking.
let chatting = 0, background = Promise.resolve();
const quiet = async () => { while (chatting) await new Promise(r => setTimeout(r, 500)); };

// Rough size of the conversation, so a long one is trimmed before the model silently drops its start.
const approxTokens = (messages, tools) => Math.ceil((messages.reduce((a, m) => a + m.content.length + (m.images?.length ?? 0) * 3000, 0) + (tools ? JSON.stringify(tools).length : 0)) / 3.6);
function fit(messages, tools, ctx) {
  const limit = ctx - Math.min(2048, ctx / 4);
  const shorten = [...messages.filter(m => m.role === 'tool').slice(0, -2), ...messages.filter((m, i) => i > 0 && m.role !== 'tool' && i < messages.length - 4)];
  for (const m of shorten) { if (approxTokens(messages, tools) <= limit) return; if (m.content.length > 400) m.content = `${m.content.slice(0, 400)}… (shortened)`; }
  const last = messages.filter(m => m.role === 'tool').at(-1);
  if (last && approxTokens(messages, tools) > limit) last.content = last.content.slice(0, Math.max(1500, last.content.length - (approxTokens(messages, tools) - limit) * 4));
  const sys = messages[0], over = approxTokens(messages, tools) - limit;
  if (sys.role === 'system' && over > 0) sys.content = `${sys.content.slice(0, Math.max(2000, sys.content.length - over * 4))}\n(Snapshot cut short: use the tools for more.)`;
}

/**
 * One answer. Calls onEvent with {t:'delta',text} as text arrives, {t:'reset'} when text so far should be dropped,
 * then {t:'done'} or {t:'error',code,message}. Returns a function that stops it.
 * opts: history [{role,content}], images [{type,data}], tools {list, call(name,args)}, background, json, timeout
 */
export function run(system, prompt, onEvent, opts = {}) {
  const ctl = new AbortController();
  let finished = false, idle = null;
  const end = ev => { if (finished) return; finished = true; clearTimeout(idle); clearTimeout(total); if (ev.t === 'error') { if (['unreachable', 'model', 'auth', 'limit', 'setup'].includes(ev.code)) problem = ev.message; } else problem = null; onEvent(ev); };
  const touch = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(new LlmError('timeout', 'The model took too long to answer. A smaller model will be faster (Settings › AI model).')), IDLE_MS); };
  const total = opts.timeout ? setTimeout(() => ctl.abort(new LlmError('timeout', 'That took too long, so I stopped.')), opts.timeout) : null;
  const work = async () => {
    const c = config();
    if (!c.model) throw new LlmError('setup', 'Pick an AI model first (Settings › AI model).');
    touch();
    const can = await capabilities(c.model);
    let list = opts.tools && can.tools ? opts.tools.list : null;
    const images = opts.images ?? [];
    const note = images.length && !can.vision ? `\n\n(The user attached ${images.length} picture${images.length > 1 ? 's' : ''}, but the model "${c.model}" can't see pictures. Say so, and that a vision model in Settings › AI model would.)` : '';
    const messages = [{ role: 'system', content: system + (opts.tools && !list ? '\n\nThis model can’t use tools, so you can’t look anything up or change anything. Answer from the snapshot, and if asked for a change say that it needs a model with tool support (Settings › AI model).' : '') },
      ...(opts.history ?? []), { role: 'user', content: prompt + note, images }];
    const seen = new Map();
    for (let n = 0; n <= MAX_ROUNDS; n++) {
      if (n === MAX_ROUNDS) { messages.push({ role: 'user', content: 'You have used enough tools. Answer now with what you know, and say plainly what is left undone.' }); list = null; }
      fit(messages, list, c.ctx);
      let streamed = '', res;
      try { res = await round(c, messages, { tools: list, caps: can, signal: ctl.signal, json: opts.json, touch, onText: s => { streamed += s; onEvent({ t: 'delta', text: s }); } }); }
      catch (e) {
        // Servers that don't do tool calls say so: carry on without them.
        if (list && e.code === 'server' && /tool|function/i.test(e.message) && e.status >= 400 && e.status < 500) { caps.set(`${c.model}:notools`, true); caps.delete(c.model); list = null; n--; continue; }
        throw e;
      }
      if (!res.calls.length) {
        if (!res.text && !streamed && n < MAX_ROUNDS && n > 0) { messages.push({ role: 'user', content: 'Now write your reply.' }); list = null; continue; }
        return;
      }
      if (streamed) onEvent({ t: 'reset' });   // thinking aloud before a tool call: only the final answer stays
      messages.push({ role: 'assistant', content: res.text, calls: res.calls });
      const pictures = [];
      for (const call of res.calls.slice(0, 8)) {
        const sig = `${call.name}:${JSON.stringify(call.args)}`, times = (seen.get(sig) ?? 0) + 1;
        seen.set(sig, times);
        const out = call.args === null ? 'Error: those arguments were not valid JSON. Try again.' : times > 2 ? 'You already called this with the same arguments. Use what it returned and answer.' : await opts.tools.call(call.name, call.args);
        if (ctl.signal.aborted) throw ctl.signal.reason;
        touch();
        const parts = typeof out === 'string' ? [{ type: 'text', text: out }] : out.content ?? [];
        pictures.push(...parts.filter(p => p.type === 'image').map(p => ({ type: p.mimeType, data: p.data })));
        messages.push({ role: 'tool', tool: call.name, id: call.id, content: parts.filter(p => p.type === 'text').map(p => p.text).join('\n').slice(0, Math.max(3000, c.ctx)) || 'Done.' });
      }
      if (pictures.length) messages.push({ role: 'user', content: can.vision ? 'Here is the picture that tool opened.' : `(That tool opened a picture, but "${c.model}" can’t see pictures.)`, images: pictures });
    }
  };
  const fail = e => end({ t: 'error', code: ctl.signal.aborted && !(ctl.signal.reason instanceof LlmError) ? 'cancelled' : e.code ?? 'failed', message: (ctl.signal.reason instanceof LlmError ? ctl.signal.reason : e).message });
  if (opts.background) background = background.then(quiet).then(() => finished ? null : work()).then(() => end({ t: 'done' }), fail);
  else { chatting++; work().then(() => end({ t: 'done' }), fail).finally(() => { chatting--; }); }
  return () => { if (!finished) { ctl.abort(); } };
}

// The whole answer as text (summaries, briefs, write-ups).
export function text(system, prompt, opts = {}) {
  return new Promise((ok, no) => {
    let out = '';
    run(system, prompt, ev => {
      if (ev.t === 'delta') out += ev.text;
      else if (ev.t === 'reset') out = '';
      else if (ev.t === 'done') ok(out.trim());
      else if (ev.t === 'error') no(Object.assign(new Error(ev.message), { code: ev.code }));
    }, opts);
  });
}
// The same, parsed as JSON. Models wrap it in prose or code fences often enough that it's worth digging out.
export async function json(system, prompt, opts = {}) {
  const raw = await text(system, prompt, { ...opts, json: true });
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The model didn’t return what was asked for.');
  try { return JSON.parse(raw.slice(a, b + 1)); } catch { throw new Error('The model returned broken JSON. A larger model is more reliable here.'); }
}

// A quick "does it work" for Settings.
export async function test() {
  const at = Date.now(), reply = await text('You are a connection test.', 'Reply with the single word: ready', { timeout: 120_000 });
  return { reply: reply.slice(0, 80), ms: Date.now() - at };
}
