// Files you add to JARVIS (from chat or the Files page): kept in data/files, with their text pulled out so JARVIS can
// read them later. PDFs use the Mac's PDFKit (or pdftotext from Poppler), Word, Excel and PowerPoint are unzipped and
// read as XML, plain text and code as they are. Pictures go to the model whole when it can see.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { dataPath, read, write } from './store.js';
import { isMac } from './desktop.js';

const DIR = dataPath('files');
const MAX = 50 * 1024 * 1024;
const run = (cmd, args, opts = {}) => new Promise(ok => execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000, ...opts }, (e, out) => ok(e ? '' : String(out))));
// Windows ships tar, which reads zip files; everywhere else has unzip.
const unzip = (file, inner) => (process.platform === 'win32' ? run('tar', ['-xOf', file, inner]) : run('unzip', ['-p', file, inner]));
const TEXT = /^(text\/|application\/(json|xml|javascript|x-sh|x-python|sql|yaml|x-yaml|csv))/;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|html?|css|js|mjs|ts|tsx|jsx|py|java|c|cpp|h|cs|go|rs|rb|php|swift|kt|sql|sh|tex|log|ini|toml|srt|vtt)$/i;
const strip = xml => xml.replace(/<a:t>|<w:t[^>]*>|<t[^>]*>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ');

export const kindOf = (name, type) => {
  const n = name.toLowerCase();
  if (/^image\//.test(type)) return 'image';
  if (type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (/\.(docx?|rtf|odt|pages)$/.test(n)) return 'document';
  if (/\.(xlsx?|numbers|ods)$/.test(n) || /\.csv$/.test(n)) return 'spreadsheet';
  if (/\.(pptx?|key|odp)$/.test(n)) return 'slides';
  if (/^audio\//.test(type)) return 'audio';
  if (/^video\//.test(type)) return 'video';
  if (TEXT.test(type) || TEXT_EXT.test(n)) return 'text';
  if (/\.(zip|rar|7z|tar|gz)$/.test(n)) return 'archive';
  return 'other';
};

// Pulls readable text out of a saved file. Returns '' when the format can't be read (audio, video, archives…).
export async function extractText(file, name, type) {
  const n = name.toLowerCase(), k = kindOf(name, type);
  if (k === 'text') return fs.readFileSync(file, 'utf8');
  if (k === 'pdf') {
    if (!isMac) return run('pdftotext', ['-layout', file, '-']);
    return run('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('PDFKit'); const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(file)})); d ? d.string.js : ''`]);
  }
  if (isMac && /\.(docx?|rtf|odt|html?|webarchive)$/.test(n)) return run('textutil', ['-convert', 'txt', '-stdout', file]);
  if (/\.docx$/.test(n)) return strip((await unzip(file, 'word/document.xml')).replace(/<\/w:p>/g, '\n')).trim();
  if (/\.odt$/.test(n)) return strip((await unzip(file, 'content.xml')).replace(/<\/text:p>/g, '\n')).trim();
  if (/\.xlsx$/.test(n)) {
    const shared = strip(await unzip(file, 'xl/sharedStrings.xml')), sheets = strip(await unzip(file, 'xl/worksheets/*.xml'));
    return `${shared}\n${sheets}`.trim();
  }
  if (/\.pptx$/.test(n)) return strip(await unzip(file, 'ppt/slides/*.xml'));
  if (/\.(pages|numbers|key)$/.test(n)) return '';   // Apple's own formats: export to PDF or Word to let JARVIS read them
  return '';
}

export const listFiles = () => read('files.json', []);
const index = list => write('files.json', list.slice(-500));

// Saves one file ({name, type, data: base64}) and returns its record (with the first part of its text).
export async function saveFile({ name, type, data }) {
  const buf = Buffer.from(String(data ?? ''), 'base64');
  if (!buf.length) throw new Error(`${name} is empty.`);
  if (buf.length > MAX) throw new Error(`${name} is bigger than 50 MB.`);
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const safe = String(name ?? 'file').replace(/[^\w.\- ()]+/g, '_').slice(-120) || 'file';
  const id = crypto.randomBytes(6).toString('hex');
  const file = path.join(DIR, `${id}-${safe}`);
  fs.writeFileSync(file, buf, { mode: 0o600 });
  const text = (await extractText(file, safe, type ?? '')).replace(/\n{3,}/g, '\n\n').trim();
  const rec = { id, name: safe, type: type || 'application/octet-stream', kind: kindOf(safe, type ?? ''), size: buf.length, at: new Date().toISOString(), file: path.basename(file), chars: text.length, text: text.slice(0, 40_000) };
  index([...listFiles(), rec]);
  return rec;
}
export function deleteFile(id) {
  const list = listFiles(), f = list.find(x => x.id === id);
  if (!f) return list;
  fs.rmSync(path.join(DIR, f.file), { force: true });
  index(list.filter(x => x.id !== id));
  return listFiles();
}
export function filePath(id) {
  const f = listFiles().find(x => x.id === id);
  return f ? { ...f, path: path.join(DIR, f.file) } : null;
}
// The list the page shows (no big text).
export const fileSummaries = () => listFiles().map(({ text, ...f }) => ({ ...f, preview: (text ?? '').slice(0, 200) })).reverse();
