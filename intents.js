// Turns a spoken or typed command into an intent, Siri style. Shared by the page (push-to-talk) and the
// server (the "Ask JARVIS" Siri Shortcut). Anything it doesn't recognise goes to the coach as a question.
//   { kind: 'nav', tab } · { kind: 'action', action, confirm } · { kind: 'info', topic } · { kind: 'task', task }
//   { kind: 'done', query } · { kind: 'skip', query } · { kind: 'ask', text }

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90, a: 1, an: 1 };
const words2num = s => s.replace(/\b(forty-five|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety)\b/gi, w => WORDS[w.toLowerCase()]).replace(/\bhalf an hour\b/gi, '30 minutes').replace(/\ban hour\b/gi, '1 hour');

const TABS = { command: 'command', home: 'command', dashboard: 'command', today: 'today', plan: 'today', day: 'today', schedule: 'today', school: 'school', dates: 'school', canvas: 'school', calendar: 'school', files: 'files', goal: 'goals', goals: 'goals', project: 'projects', projects: 'projects',
  inbox: 'inbox', email: 'inbox', mail: 'inbox', messages: 'inbox', chats: 'inbox', whatsapp: 'inbox', body: 'body', health: 'body', whoop: 'body', activities: 'body', coach: 'coach', settings: 'settings' };

// "6", "6:30", "6.30 pm", "18:30" → "HH:MM". Without am/pm, picks the next time that hour comes round (or morning, for alarms).
export function parseClock(s, { now = new Date(), morning = false } = {}) {
  const m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?(?=\W|$)/i.exec(s ?? '');
  if (!m) return null;
  let h = +m[1]; const min = +(m[2] ?? 0), ap = m[3]?.[0]?.toLowerCase();
  if (h > 23 || min > 59) return null;
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  if (!ap && h >= 1 && h < 12 && !morning && !/^0/.test(m[1])) {
    // "at 5" means 5 pm; "at 9" means the next 9 o'clock.
    const cur = now.getHours() * 60 + now.getMinutes();
    if (h <= 7 || h * 60 + min <= cur) h += 12;
  }
  return `${pad(h)}:${pad(min)}`;
}
// "today", "tonight", "tomorrow", "friday", "on 5 november", "nov 5" → YYYY-MM-DD
export function parseDay(s, now = new Date()) {
  const t = String(s ?? '').toLowerCase();
  const d = new Date(now); d.setHours(12, 0, 0, 0);
  if (/\btomorrow\b/.test(t)) { d.setDate(d.getDate() + 1); return ymd(d); }
  if (/\b(today|tonight|this evening|this afternoon|this morning)\b/.test(t)) return ymd(d);
  const wd = DAYS.findIndex(x => new RegExp(`\\b${x}\\b`).test(t));
  if (wd >= 0) { d.setDate(d.getDate() + (((wd - d.getDay()) + 7) % 7 || 7)); return ymd(d); }
  const md = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\b|\b([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(t);
  if (md) {
    const day = +(md[1] ?? md[4]), mon = MONTHS.indexOf((md[2] ?? md[3]).slice(0, 3));
    if (mon >= 0 && day >= 1 && day <= 31) { const x = new Date(d.getFullYear(), mon, day, 12); if (x < d) x.setFullYear(x.getFullYear() + 1); return ymd(x); }
  }
  return null;
}
const strip = (s, ...res) => res.reduce((a, r) => a.replace(r, ' '), s).replace(/\s+/g, ' ').trim();
const TIME_RE = /\b(?:at|by|around)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)?/i;
const DAY_RE = /\b(?:today|tonight|tomorrow|this (?:evening|afternoon|morning)|(?:on |this |next )?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|on \d{1,2}(?:st|nd|rd|th)? (?:of )?[a-z]+|on [a-z]+ \d{1,2}(?:st|nd|rd|th)?)\b/i;
const FOR_RE = /\bfor\s+(\d+)\s*(min(?:ute)?s?|hours?|hrs?)\b/i;

export function parseIntent(raw, { now = new Date() } = {}) {
  const text = String(raw ?? '').trim();
  const t = words2num(text.toLowerCase()).replace(/[?!.]+$/, '').replace(/^(hey |ok |okay )?jarvis[,:]?\s*/, '').replace(/^(please|can you|could you|would you)\s+/, '').replace(/\s+please$/, '').trim();
  if (!t) return { kind: 'ask', text };
  // Gives back the original capitalisation of a piece of the lower-cased command ("sam" → "Sam").
  const orig = sub => { const k = text.toLowerCase().indexOf(sub); return k >= 0 ? text.slice(k, k + sub.length) : sub; };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  // Navigation
  let m = /^(?:go to|open|show(?: me)?|take me to|switch to)\s+(?:my\s+|the\s+)?([a-z]+)(?:\s+(?:page|tab|section))?$/.exec(t);
  if (m && TABS[m[1]]) return { kind: 'nav', tab: TABS[m[1]] };

  // Timers, focus sessions and alarms
  if ((m = /\b(\d+)\s*(?:-|\s)?(min(?:ute)?s?|hours?|hrs?|seconds?|secs?)\s+timer\b|\btimer\s+(?:for\s+)?(\d+)\s*(min(?:ute)?s?|hours?|hrs?|seconds?|secs?)\b/.exec(t))) {
    const n = +(m[1] ?? m[3]), u = (m[2] ?? m[4])[0];
    const minutes = u === 'h' ? n * 60 : u === 's' ? Math.max(1, Math.round(n / 60)) : n;
    return { kind: 'action', action: { type: 'timer', minutes, label: 'Timer' } };
  }
  if ((m = /^(?:start|begin)\s+(?:a\s+)?(?:pomodoro|focus(?: session| block)?|study(?: session| block)?)(?:\s+for\s+(\d+)\s*(?:min(?:ute)?s?)?)?$/.exec(t)) || /^pomodoro$/.test(t)) {
    return { kind: 'focus', minutes: m?.[1] ? +m[1] : null };
  }
  if (/\b(alarm|wake me)\b/.test(t)) {
    const time = parseClock(t, { now, morning: !/\b(evening|tonight|afternoon)\b/.test(t) });
    if (time) return { kind: 'action', action: { type: 'alarm', time, label: /wake/.test(t) ? 'Wake up' : 'Alarm' } };
  }

  // Reminders, notes, tasks
  if ((m = /^remind me\s+(?:to\s+|about\s+|that\s+)?(.+)$/.exec(t))) {
    let rest = m[1], due = null;
    const rel = /\bin\s+(\d+)\s*(min(?:ute)?s?|hours?|hrs?)\b/.exec(rest);
    if (rel) { due = new Date(now.getTime() + +rel[1] * (rel[2][0] === 'h' ? 3.6e6 : 6e4)); rest = strip(rest, rel[0]); }
    else {
      const day = parseDay(rest, now), time = TIME_RE.test(rest) ? parseClock(TIME_RE.exec(rest)[0], { now }) : /\btonight\b/.test(rest) ? '20:00' : null;
      if (day || time) { due = new Date(`${day ?? ymd(now)}T${time ?? '09:00'}:00`); if (!day && due < now) due.setDate(due.getDate() + 1); }
      rest = strip(rest, TIME_RE, DAY_RE);
    }
    const title = orig(rest.replace(/^(to|about)\s+/, ''));
    return { kind: 'action', action: { type: 'reminder', title: cap(title), ...(due ? { due: due.toISOString() } : {}) } };
  }
  if ((m = /^(?:take a note|make a note|note down|note that|write down|jot down)[:,]?\s*(?:that\s+)?(.+)$/.exec(t))) {
    const body = text.replace(/^.*?(take a note|make a note|note down|note that|write down|jot down)[:,]?\s*(that\s+)?/i, '');
    return { kind: 'action', action: { type: 'note', title: body.split(/\s+/).slice(0, 7).join(' '), body } };
  }
  if ((m = /^(?:add|schedule|put|plan)\s+(?:a\s+)?(?:task\s+)?(?:to\s+)?(.+?)(?:\s+(?:to|on|in|into)\s+my\s+(?:plan|day|list|tasks?|schedule|calendar))?$/.exec(t)) && /^(add|schedule|put|plan)\b/.test(t) && !/^add .* to (my )?calendar$/.test(t)) {
    let rest = m[1];
    const date = parseDay(rest, now) ?? ymd(now);
    const start = TIME_RE.test(rest) ? parseClock(TIME_RE.exec(rest)[0], { now }) : null;
    const dur = FOR_RE.exec(rest), mins = dur ? +dur[1] * (dur[2][0] === 'h' ? 60 : 1) : 30;
    rest = strip(rest, TIME_RE, DAY_RE, FOR_RE).replace(/^(task|a task)\s+/, '');
    if (rest) return { kind: 'task', task: { title: cap(orig(rest)), date, start, mins } };
  }
  if ((m = /^(?:mark|tick|check off)\s+(?:my\s+|the\s+)?(.+?)\s+(?:as\s+)?(?:done|complete(?:d)?|finished)$/.exec(t) ?? /^(?:i(?:'ve| have)?\s+)?(?:just\s+)?(?:finished|completed|done with|did)\s+(?:my\s+|the\s+)?(.+)$/.exec(t))) return { kind: 'done', query: m[1] };
  if ((m = /^skip\s+(?:my\s+|the\s+)?(.+?)(?:\s+today)?$/.exec(t)) && !/song|track/.test(t)) return { kind: 'skip', query: m[1] };
  // "move gym to 5pm", "push piano to tomorrow", "make physics 45 minutes"
  if ((m = /^(?:move|shift|push|pull|reschedule|change)\s+(?:my\s+|the\s+)?(.+?)\s+to\s+(tomorrow|\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)(?:\s+today)?$/.exec(t))) {
    if (m[2] === 'tomorrow') return { kind: 'plan', item: m[1], tomorrow: true };
    const start = parseClock(m[2], { now }); if (start) return { kind: 'plan', item: m[1], start };
  }
  if ((m = /^(?:make|set)\s+(?:my\s+|the\s+)?(.+?)\s+(?:to\s+|for\s+)?(\d+)\s*(min(?:ute)?s?|hours?|hrs?)(?:\s+long)?(?:\s+today)?$/.exec(t))) return { kind: 'plan', item: m[1], mins: +m[2] * (m[3][0] === 'h' ? 60 : 1) };

  // Music and sound
  if ((m = /^(play|pause|resume|stop)(?:\s+(?:the\s+)?(?:music|song|spotify|playback|it))?$/.exec(t))) return { kind: 'action', action: { type: 'music', command: m[1] === 'resume' ? 'play' : m[1] === 'stop' ? 'pause' : m[1] } };
  if (/^(?:next|skip(?: this)?)\s+(?:song|track)$|^next$/.test(t)) return { kind: 'action', action: { type: 'music', command: 'next' } };
  if (/^(?:previous|last|go back)\s+(?:song|track)$/.test(t)) return { kind: 'action', action: { type: 'music', command: 'previous' } };
  if ((m = /\bvolume\s+(?:to\s+)?(\d{1,3})\b|\bset (?:the )?volume (?:to )?(\d{1,3})/.exec(t))) return { kind: 'action', action: { type: 'volume', level: Math.min(100, +(m[1] ?? m[2])) } };
  if ((m = /^(?:turn|volume)\s+(?:it\s+|the volume\s+)?(up|down)$|^(?:turn )?(?:the )?volume (up|down)$/.exec(t))) return { kind: 'action', action: { type: 'volume', change: m[1] ?? m[2] } };
  if ((m = /^(mute|unmute)\b/.exec(t))) return { kind: 'action', action: { type: 'volume', change: m[1] } };

  // Questions JARVIS answers from its own data. Only real questions: "I have a test tomorrow, put it in my plan" is a change, not a question.
  const question = /^(what|whats|what's|how|hows|how's|is|are|will|when|do|does|did|any|anything|tell me|show me|give me|read me|read)\b/.test(t) || /\?\s*$/.test(text);
  const wantsChange = /\b(move|shift|push|put|add|schedule|plan it|cancel|remove|delete|change|set|make|book|block|reschedule|swap|replace)\b/.test(t);
  if (question && !wantsChange) {
  if (/\b(weather|temperature|raining|rain today|umbrella|how hot|how cold)\b/.test(t)) return { kind: 'info', topic: 'weather' };
  if (/\bwhat(?:'s| is) the time\b|\bwhat time is it\b/.test(t)) return { kind: 'info', topic: 'time' };
  if (/\bwhat(?:'s| is) (?:the )?date\b|\bwhat day is (?:it|today)\b/.test(t)) return { kind: 'info', topic: 'date' };
  if (/\bwhat(?:'s| is) next\b|\bwhat should i (?:be )?do(?:ing)?\b|\bwhat do i have (?:now|next)\b|\bwhat(?:'s| is) (?:on )?now\b/.test(t)) return { kind: 'info', topic: 'next' };
  if (/\bwhat(?:'s| is) (?:on )?(?:my )?(?:plan|schedule|agenda)\b|\bwhat do i have today\b|\bplan for today\b/.test(t)) return { kind: 'info', topic: 'plan' };
  if (/\btomorrow\b/.test(t) && /\b(plan|schedule|have|agenda)\b/.test(t)) return { kind: 'info', topic: 'tomorrow' };
  if (/^(?:what(?:'s| is) )?my recovery\b|\bhow did i sleep\b|\bhow(?:'s| is| was) my sleep\b|\bmy strain\b/.test(t)) return { kind: 'info', topic: 'body' };
  if (/\b(?:morning )?brief(?:ing)?\b|\bhow(?:'s| is) my day\b/.test(t)) return { kind: 'info', topic: 'brief' };
  }
  if (/^(read|play|give me) (me )?(my )?(morning )?brief/.test(t)) return { kind: 'info', topic: 'brief' };

  // Web, maps, messages, calls
  if ((m = /^open\s+(https?:\/\/\S+)$/.exec(text.toLowerCase()))) return { kind: 'action', action: { type: 'open_url', url: text.split(/\s+/)[1].replace(/^http:/, 'https:') } };
  if ((m = /^(?:search(?: the web| google)?(?: for)?|google|look up)\s+(.+)$/.exec(t))) return { kind: 'action', action: { type: 'search', query: orig(m[1]) } };
  if ((m = /^(?:get\s+)?(?:directions|navigate|route|take me)\s+to\s+(.+)$|^how do i get to\s+(.+)$/.exec(t))) return { kind: 'action', action: { type: 'directions', to: orig(m[1] ?? m[2]) } };
  if ((m = /^(?:text|message|imessage|send (?:a )?(?:message|text|imessage) to|tell)\s+(.+?)\s+(?:saying|that says|that|:)\s+(.+)$/.exec(t))) {
    const said = text.replace(new RegExp(`^.*?\\b(saying|that says|that|:)\\s+`, 'i'), '');
    return { kind: 'action', confirm: true, action: { type: 'message', to: orig(m[1]), text: cap(said) } };
  }
  if ((m = /^(?:call|ring|phone|facetime)\s+(.+)$/.exec(t))) return { kind: 'action', confirm: true, action: { type: 'call', to: orig(m[1]) } };

  // The Mac
  if (/\bdark mode\b|\blight mode\b/.test(t)) return { kind: 'action', action: { type: 'appearance', mode: /\b(toggle|switch)\b/.test(t) && !/\b(on|to dark|to light)\b/.test(t) ? 'toggle' : /\blight mode\b|turn off dark|disable dark/.test(t) ? 'light' : 'dark' } };
  if ((m = /^(turn on|enable|start|turn off|disable|stop|end)\s+(?:do not disturb|dnd|focus(?: mode)?)$/.exec(t))) return { kind: 'action', action: { type: 'focus', on: /on|enable|start/.test(m[1]) } };
  if (/^lock (?:my |the )?(?:mac|computer|screen|laptop)$/.test(t)) return { kind: 'action', action: { type: 'lock' } };
  if ((m = /^(?:open|launch|start)\s+([\w .&'-]{2,40})$/.exec(t))) return { kind: 'action', action: { type: 'open_app', name: m[1].replace(/\b\w/g, c => c.toUpperCase()).replace(/^Whatsapp$/, 'WhatsApp').replace(/^Vs Code$/, 'Visual Studio Code') } };

  return { kind: 'ask', text };
}

// Finds the plan item a spoken name refers to ("gym", "physics", "cold shower").
export function matchItem(items, query) {
  const q = String(query).toLowerCase().replace(/\b(my|the|session|block|today)\b/g, '').trim();
  const norm = s => String(s).toLowerCase();
  return items.find(i => norm(i.title) === q) ?? items.find(i => norm(i.title).startsWith(q)) ?? items.find(i => norm(i.title).includes(q))
    ?? items.find(i => q.split(/\s+/).every(w => norm(i.title).includes(w))) ?? (/\b(gym|workout|training)\b/.test(q) ? items.find(i => i.kind === 'gym') : null);
}
