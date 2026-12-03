// Push-to-talk: hold the mic (or ⌘J), speak, let go. A quick tap starts hands-free listening that stops
// on its own after a pause. Uses the browser's speech recognition (Chrome, Safari, iPhone Safari).
const $ = s => document.querySelector(s);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!SR;
// How this keyboard writes the shortcut key.
export const KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

let rec = null, finalText = '', interim = '', holding = false, sendOnEnd = false, onText = null, hideTimer = null, silence = null;
// Hands-free mode ends after a short pause in speech.
const armSilence = ms => { clearTimeout(silence); if (!holding) silence = setTimeout(stop, ms); };

function show(text, hint, state = 'listening') {
  clearTimeout(hideTimer);
  const v = $('#voice');
  v.hidden = false; v.dataset.state = state;
  $('#voiceTxt').textContent = text;
  $('#voiceHint').textContent = hint ?? '';
}
export function hideVoice(after = 0) { clearTimeout(hideTimer); hideTimer = setTimeout(() => { $('#voice').hidden = true; }, after); }
export function voiceReply(text, { speakIt = true } = {}) {
  show(text, 'Tap anywhere to close', 'reply');
  if (speakIt) speak(text, () => hideVoice(1500)); else hideVoice(6000);
}

export function start() {
  if (!SR) { show('Voice needs Chrome or Safari.', `You can still type: press ${KEYS}K.`, 'reply'); hideVoice(3500); return; }
  if (rec) return;
  speechSynthesis?.cancel();
  finalText = ''; interim = ''; sendOnEnd = true;
  rec = new SR();
  rec.lang = navigator.language || 'en-GB'; rec.interimResults = true; rec.continuous = true; rec.maxAlternatives = 1;
  rec.onresult = e => {
    interim = '';
    for (let k = e.resultIndex; k < e.results.length; k++) {
      if (e.results[k].isFinal) finalText += e.results[k][0].transcript; else interim += e.results[k][0].transcript;
    }
    show(`${finalText}${interim}` || 'Listening…', holding ? 'Release to send' : 'Listening… (pauses end it)');
    armSilence(1600);
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { sendOnEnd = false; show('Microphone access is blocked.', 'Allow the microphone for this page in your browser settings.', 'reply'); hideVoice(5000); }
    else if (e.error === 'no-speech') { sendOnEnd = false; show('I didn’t hear anything.', '', 'reply'); hideVoice(1800); }
  };
  rec.onend = () => {
    rec = null; clearTimeout(silence);
    const text = `${finalText} ${interim}`.trim();
    if (sendOnEnd && text) { show(text, 'Working on it…', 'thinking'); onText?.(text); }
    else if (sendOnEnd) hideVoice(300);
  };
  try { rec.start(); show('Listening…', holding ? 'Release to send' : 'Listening… (pauses end it)'); } catch { rec = null; }
}
export function stop() { holding = false; clearTimeout(silence); if (rec) { try { rec.stop(); } catch { /* already stopped */ } } }
export function cancel() { sendOnEnd = false; stop(); hideVoice(); }

// Hold-to-talk on a button; a quick tap (under 250 ms) switches to hands-free mode instead.
export function bindMic(el) {
  if (!el) return;
  let downAt = 0;
  const down = e => { e.preventDefault(); if (rec) { stop(); return; } downAt = Date.now(); holding = true; start(); };
  const up = () => { if (!downAt) return; const quick = Date.now() - downAt < 250; downAt = 0; if (quick) { holding = false; armSilence(5000); show('Listening…', 'Listening… (pauses end it)'); } else stop(); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointerleave', () => { if (downAt && holding) up(); });
}

export function initVoice(handler) {
  onText = handler;
  // Hold ⌘J (or Ctrl+J) anywhere to talk.
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); if (!e.repeat && !rec) { holding = true; start(); } }
    else if (e.key === 'Escape' && !$('#voice').hidden) cancel();
  });
  document.addEventListener('keyup', e => { if ((e.key.toLowerCase() === 'j' || e.key === 'Meta' || e.key === 'Control') && holding) stop(); });
  $('#voice').addEventListener('click', () => { if (!rec) { speechSynthesis?.cancel(); hideVoice(); } });
}

// Spoken replies, in a British voice when the system has one.
export function speak(text, done) {
  const synth = window.speechSynthesis;
  if (!synth) { done?.(); return; }
  synth.cancel();
  const clean = String(text).replace(/\*\*|`|#+ /g, '').replace(/(\d)%/g, '$1 percent').replace(/(\d)–(\d)/g, '$1 to $2').slice(0, 900);
  const u = new SpeechSynthesisUtterance(clean);
  const voices = synth.getVoices();
  u.voice = voices.find(v => /Daniel/.test(v.name)) ?? voices.find(v => v.lang === 'en-GB') ?? null;
  u.rate = 1.03;
  u.onend = () => done?.();
  synth.speak(u);
}
