// Opening links and showing notifications on macOS, Linux and Windows.
import { execFile } from 'node:child_process';

const run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 20_000, windowsHide: true }, (e, out) => (e ? no(e) : ok(String(out)))));
export const isMac = process.platform === 'darwin';

export function openUrl(url) {
  if (!/^https?:\/\/\S+$/i.test(url)) return Promise.reject(new Error('Only web links can be opened.'));
  if (isMac) return run('open', [url]);
  if (process.platform === 'win32') return run('rundll32', ['url.dll,FileProtocolHandler', url]);
  return run('xdg-open', [url]);
}

// Recent notices also show as a pop-up in the open page, so nothing is lost where the system has no notifications.
const recent = [];
export const notices = () => recent.filter(n => Date.now() - n.at < 10 * 60_000);
export function notify(title, text) {
  recent.push({ id: `${Date.now()}`, at: Date.now(), title, text });
  if (recent.length > 20) recent.shift();
  const q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ')}"`;
  if (isMac) return run('osascript', ['-e', `display notification ${q(text)} with title ${q(title)} sound name "Glass"`]).catch(() => {});
  if (process.platform === 'linux') return run('notify-send', [title, text]).catch(() => {});
  return Promise.resolve();
}
