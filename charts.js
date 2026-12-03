// Small SVG chart kit. Every function returns an SVG string; any element with
// data-tip shows a tooltip (wired up in app.js).

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const tip = t => t ? ` data-tip="${esc(t)}"` : '';
const r1 = v => Math.round(v * 10) / 10;

// WHOOP-style dial: thin ring on a dark track, bold number with a small unit.
export function ring({ value, max = 100, color, size = 200, stroke, display, unit = '', label, sub }) {
  stroke ??= Math.max(3, size * 0.06);
  const c = size / 2, r = c - stroke / 2 - 1, C = 2 * Math.PI * r;
  const frac = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  const fs = size * (String(display).length > 3 ? 0.24 : 0.28);
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)} ${esc(display)}${esc(unit)}">
    <circle cx="${c}" cy="${c}" r="${r}" class="track" stroke-width="${stroke}"/>
    ${frac > 0 ? `<circle cx="${c}" cy="${c}" r="${r}" class="arc" stroke="${color}" stroke-width="${stroke}"
      stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}" style="--C:${C}" transform="rotate(-90 ${c} ${c})"/>` : ''}
    <text x="${c}" y="${c + (sub ? -size * 0.04 : 0)}" class="ring-val" style="font-size:${fs}px">${esc(display)}${unit ? `<tspan class="u" style="font-size:${fs * 0.42}px" dy="${-fs * 0.22}">${esc(unit)}</tspan>` : ''}</text>
    ${sub ? `<text x="${c}" y="${c + size * 0.17}" class="ring-sub" style="font-size:${size * 0.07}px">${esc(sub)}</text>` : ''}
  </svg>`;
}

// Axis helper shared by line and bar charts.
function frame({ W, Hh, pad, yMin, yMax, yFmt, ticks = 4, labels, every }) {
  const y = v => pad.t + (Hh - pad.t - pad.b) * (1 - (v - yMin) / (yMax - yMin || 1));
  let g = '';
  for (let k = 0; k <= ticks; k++) {
    const v = yMin + ((yMax - yMin) * k) / ticks;
    g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${r1(y(v))}" y2="${r1(y(v))}" class="grid"/><text x="${pad.l - 6}" y="${r1(y(v)) + 3}" class="ax ax-y">${esc(yFmt(v))}</text>`;
  }
  const n = labels.length, step = (W - pad.l - pad.r) / Math.max(1, n);
  const x = k => pad.l + step * (k + 0.5);
  const skip = every ?? Math.max(1, Math.ceil(n / 10));
  labels.forEach((l, k) => { if (k % skip === 0 || k === n - 1) g += `<text x="${r1(x(k))}" y="${Hh - 6}" class="ax ax-x">${esc(l)}</text>`; });
  return { g, x, y, step };
}

const niceMax = v => { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };

// series: [{ values: [number|null], color, area, width, dash, tips }]; band: [{lo, hi}|null]
export function lineChart({ labels, series, band, height = 220, yMin, yMax, yFmt = v => Math.round(v), refs = [], every, W = 760 }) {
  const pad = { t: 14, r: 14, b: 26, l: 46 };
  const all = series.flatMap(s => s.values).concat(band ? band.flatMap(b => b ? [b.lo, b.hi] : []) : []).filter(v => v != null);
  if (!all.length) return empty(height);
  let lo = yMin ?? Math.min(...all), hi = yMax ?? Math.max(...all);
  if (yMin == null || yMax == null) { const p = (hi - lo || Math.abs(hi) || 1) * 0.15; if (yMin == null) lo -= p; if (yMax == null) hi += p; }
  const f = frame({ W, Hh: height, pad, yMin: lo, yMax: hi, yFmt, labels, every });
  let body = f.g;
  if (band) {
    const pts = band.map((b, k) => b ? [f.x(k), f.y(b.hi), f.y(b.lo)] : null);
    const segs = []; let cur = [];
    pts.forEach(p => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
    if (cur.length) segs.push(cur);
    body += segs.map(s => `<path d="M${s.map(p => `${r1(p[0])},${r1(p[1])}`).join('L')}L${s.slice().reverse().map(p => `${r1(p[0])},${r1(p[2])}`).join('L')}Z" class="band"/>`).join('');
  }
  for (const rf of refs) body += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${r1(f.y(rf.y))}" y2="${r1(f.y(rf.y))}" class="ref" stroke="${rf.color ?? 'var(--muted)'}"/>${rf.label ? `<text x="${W - pad.r}" y="${r1(f.y(rf.y)) - 4}" class="ax ref-l" fill="${rf.color ?? 'var(--muted)'}">${esc(rf.label)}</text>` : ''}`;
  for (const s of series) {
    const segs = []; let cur = [];
    s.values.forEach((v, k) => { if (v != null) cur.push([f.x(k), f.y(v), k]); else if (cur.length) { segs.push(cur); cur = []; } });
    if (cur.length) segs.push(cur);
    for (const sg of segs) {
      const d = sg.map((p, k) => `${k ? 'L' : 'M'}${r1(p[0])},${r1(p[1])}`).join('');
      if (s.area) body += `<path d="${d}L${r1(sg.at(-1)[0])},${f.y(lo)}L${r1(sg[0][0])},${f.y(lo)}Z" fill="${s.color}" class="area"/>`;
      body += `<path d="${d}" class="ln" stroke="${s.color}" stroke-width="${s.width ?? 2}" ${s.dash ? 'stroke-dasharray="4 4"' : ''}/>`;
    }
    if (s.dots !== false) s.values.forEach((v, k) => { if (v != null) body += `<circle cx="${r1(f.x(k))}" cy="${r1(f.y(v))}" r="${s.values.length > 60 ? 2 : 3.5}" fill="${s.dotColor?.(v, k) ?? s.color}" class="dot"${tip(s.tips?.[k])}/>`; });
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${height}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}

// items: [{ label, value, color, tip, stack: [{ value, color }] }]; overlay: { values, max, color, tips }
export function barChart({ labels, items, height = 220, yMax, yFmt = v => Math.round(v), refs = [], overlay, every, rangeMarks, W = 760 }) {
  const pad = { t: 14, r: overlay ? 40 : 14, b: 26, l: 46 };
  const tot = items.map(it => it.stack ? it.stack.reduce((a, s) => a + (s.value ?? 0), 0) : it.value ?? 0);
  const marks = items.map(it => it.mark).filter(v => v != null);
  const hi = yMax ?? niceMax(Math.max(...tot, ...marks, ...refs.map(r => r.y), 0) * 1.08);
  if (!items.length) return empty(height);
  const f = frame({ W, Hh: height, pad, yMin: 0, yMax: hi, yFmt, labels, every });
  let body = f.g;
  const bw = Math.max(2, Math.min(34, f.step * 0.62));
  items.forEach((it, k) => {
    const x = f.x(k) - bw / 2;
    if (it.stack) {
      let acc = 0;
      for (const s of it.stack) {
        if (!s.value) continue;
        body += `<rect x="${r1(x)}" y="${r1(f.y(acc + s.value))}" width="${r1(bw)}" height="${r1(f.y(acc) - f.y(acc + s.value))}" fill="${s.color}" class="bar"${tip(it.tip)}/>`;
        acc += s.value;
      }
    } else if (it.value != null) {
      body += `<rect x="${r1(x)}" y="${r1(f.y(it.value))}" width="${r1(bw)}" height="${r1(Math.max(1, f.y(0) - f.y(it.value)))}" rx="${Math.min(4, bw / 4)}" fill="${it.color}" class="bar"${tip(it.tip)}/>`;
    }
    if (it.mark != null) body += `<line x1="${r1(x - 3)}" x2="${r1(x + bw + 3)}" y1="${r1(f.y(it.mark))}" y2="${r1(f.y(it.mark))}" class="mark"/>`;
  });
  for (const rf of refs) body += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${r1(f.y(rf.y))}" y2="${r1(f.y(rf.y))}" class="ref" stroke="${rf.color ?? 'var(--muted)'}"/>${rf.label ? `<text x="${W - pad.r}" y="${r1(f.y(rf.y)) - 4}" class="ax ref-l" fill="${rf.color ?? 'var(--muted)'}">${esc(rf.label)}</text>` : ''}`;
  if (rangeMarks) body += rangeMarks(f);
  if (overlay) {
    const oy = v => pad.t + (height - pad.t - pad.b) * (1 - v / overlay.max);
    const pts = overlay.values.map((v, k) => v == null ? null : [f.x(k), oy(v), k]);
    let d = '', on = false;
    pts.forEach(p => { if (!p) { on = false; return; } d += `${on ? 'L' : 'M'}${r1(p[0])},${r1(p[1])}`; on = true; });
    body += `<path d="${d}" class="ln" stroke="${overlay.color}" stroke-width="2.5"/>`;
    pts.forEach(p => { if (p) body += `<circle cx="${r1(p[0])}" cy="${r1(p[1])}" r="4" fill="var(--bg)" stroke="${overlay.color}" stroke-width="2" class="dot"${tip(overlay.tips?.[p[2]])}/>`; });
    for (let k = 0; k <= 3; k++) { const v = (overlay.max * k) / 3; body += `<text x="${W - pad.r + 6}" y="${r1(oy(v)) + 3}" class="ax" fill="${overlay.color}" text-anchor="start">${Math.round(v)}</text>`; }
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${height}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}

export function spark(values, color, { band, height = 36 } = {}) {
  const W = 120, v = values.filter(x => x != null);
  if (v.length < 2) return `<svg class="spark" viewBox="0 0 ${W} ${height}"></svg>`;
  let lo = Math.min(...v, ...(band ? [band.lo] : [])), hi = Math.max(...v, ...(band ? [band.hi] : []));
  const p = (hi - lo || 1) * 0.15; lo -= p; hi += p;
  const x = k => (k / (values.length - 1)) * (W - 4) + 2, y = val => height - 2 - ((val - lo) / (hi - lo)) * (height - 4);
  let d = '', on = false;
  values.forEach((val, k) => { if (val == null) { on = false; return; } d += `${on ? 'L' : 'M'}${r1(x(k))},${r1(y(val))}`; on = true; });
  const last = values.map((val, k) => [val, k]).filter(([val]) => val != null).at(-1);
  return `<svg class="spark" viewBox="0 0 ${W} ${height}" preserveAspectRatio="none">
    ${band ? `<rect x="0" width="${W}" y="${r1(y(band.hi))}" height="${r1(y(band.lo) - y(band.hi))}" class="band"/>` : ''}
    <path d="${d}" class="ln" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <circle cx="${r1(x(last[1]))}" cy="${r1(y(last[0]))}" r="2.5" fill="${color}"/>
  </svg>`;
}

// Horizontal stacked bar: parts [{ value, color, label }]
export function stackBar(parts, { height = 14 } = {}) {
  const total = parts.reduce((a, p) => a + (p.value || 0), 0) || 1;
  return `<div class="stackbar" style="height:${height}px">${parts.filter(p => p.value > 0).map(p =>
    `<span style="width:${(p.value / total) * 100}%;background:${p.color}"${tip(p.label)}></span>`).join('')}</div>`;
}

export function donut(parts, { size = 150, stroke = 18, center = '', sub = '' } = {}) {
  const c = size / 2, r = c - stroke / 2 - 2, C = 2 * Math.PI * r;
  const total = parts.reduce((a, p) => a + p.value, 0);
  let acc = 0;
  const arcs = total ? parts.filter(p => p.value).map(p => {
    const len = (p.value / total) * C, s = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${p.color}" stroke-width="${stroke}"
      stroke-dasharray="${Math.max(0, len - 2)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 ${c} ${c})"${tip(p.label)}/>`;
    acc += len; return s;
  }).join('') : '';
  return `<svg class="donut" viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${r}" class="track" stroke-width="${stroke}"/>${arcs}
    <text x="${c}" y="${c + 4}" class="ring-val" style="font-size:${size * 0.18}px">${esc(center)}</text>
    ${sub ? `<text x="${c}" y="${c + size * 0.16}" class="ring-sub" style="font-size:${size * 0.07}px">${esc(sub)}</text>` : ''}</svg>`;
}

const empty = h => `<div class="empty" style="height:${h}px">Not enough data yet</div>`;
