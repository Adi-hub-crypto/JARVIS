// Canvas LMS: assignments, quizzes and discussions with due dates and submission state, via your
// personal access token (Canvas › Account › Settings › New access token). Read-only.
import { read, write, removeFile } from './store.js';


const cfg = () => read('canvas-config.json', null);
export const canvasConfigured = () => !!cfg()?.token;
export function saveCanvas({ domain, token }) {
  const host = String(domain ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error('Enter your Canvas address, e.g. yourschool.instructure.com');
  if (String(token ?? '').trim().length < 20) throw new Error('Paste the full access token.');
  write('canvas-config.json', { domain: host, token: String(token).trim() });
}
export const removeCanvas = () => { removeFile('canvas-config.json'); removeFile('canvas.json'); };

async function get(c, p) {
  const out = [];
  let url = `https://${c.domain}/api/v1${p}`;
  for (let page = 0; url && page < 10; page++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${c.token}` } });
    if (r.status === 401) throw new Error('Canvas rejected the token. Make a new one.');
    if (!r.ok) throw new Error(`Canvas ${r.status}`);
    out.push(...await r.json());
    url = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get('link') ?? '')?.[1] ?? null;
  }
  return out;
}

export async function syncCanvas() {
  const c = cfg();
  if (!c?.token) return;
  const day = n => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
  try {
    const items = await get(c, `/planner/items?start_date=${day(-14)}&end_date=${day(45)}&per_page=100`);
    const tasks = items.filter(x => ['assignment', 'quiz', 'discussion_topic', 'planner_note', 'calendar_event'].includes(x.plannable_type)).map(x => {
      const s = x.submissions || {};
      const due = x.plannable?.due_at ?? x.plannable?.todo_date ?? x.plannable_date ?? null;
      return {
        id: `${x.plannable_type}:${x.plannable_id}`, type: x.plannable_type.replace('_topic', ''), title: x.plannable?.title ?? x.plannable?.name ?? 'Untitled',
        course: x.context_name ?? '', due, points: x.plannable?.points_possible ?? null, url: x.html_url ? `https://${c.domain}${x.html_url}` : null,
        submitted: !!s.submitted, graded: !!s.graded, missing: !!s.missing, late: !!s.late, excused: !!s.excused, done: !!(s.submitted || s.excused || x.planner_override?.marked_complete),
      };
    }).sort((a, b) => String(a.due).localeCompare(String(b.due)));
    write('canvas.json', { at: new Date().toISOString(), domain: c.domain, tasks, error: null });
  } catch (e) {
    const prev = read('canvas.json', { tasks: [] });
    write('canvas.json', { ...prev, error: e.message });
  }
}
export const readCanvas = () => ({ configured: canvasConfigured(), ...read('canvas.json', { tasks: [] }) });
