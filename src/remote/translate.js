// Live translation on the phone (Stage 1: the text shows on the phone only).
// The mic goes straight from this phone to Soniox; nothing is stored anywhere.
// Loaded by remote.js only when the feature flag is on, and it never touches the clicker's own state,
// so a failure in here leaves the slides working.
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@soniox/client@2.7.2/dist/index.mjs';
const KEY_URL = '../api/soniox-key.php';
const MODEL = 'stt-rt-v6';
const PIN_KEY = 'sunset-translate-pin';
const MIC_KEY = 'sunset-translate-mic';
const KEEP_CHARS = 1500;   // text kept on screen; older text is dropped

const DIRECTIONS = {
  th: { from: 'th', to: 'en', label: 'Thai to English' },
  en: { from: 'en', to: 'th', label: 'English to Thai' },
};

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch (err) { return ''; } },
  set(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (err) { /* private mode */ } },
};

let sdk = null;          // the Soniox SDK once loaded
let sdkLoading = null;
let state = 'idle';      // idle | starting | live | stopping
let recording = null;
let mic = null;          // PcmMicrophoneSource of the current session
let audioCtx = null;
let dir = null;

// ---------- Messages ----------
const ERROR_TEXT = {
  bad_pin: 'Wrong PIN. Type it again.',
  too_many_pins: 'Too many wrong PINs. Wait 15 minutes and try again.',
  too_many_keys: 'Too many starts in a short time. Wait 10 minutes and try again.',
  not_configured: 'Translation is not set up on the server yet.',
  no_credit: 'The Soniox account has no credit left.',
  soniox: "Soniox didn't answer the server. Try again in a minute.",
  offline: 'No internet connection. Check the phone and try again.',
  temp_api_key_session_expired: 'The session reached its time limit. Start again to continue.',
  organization_balance_exhausted: 'The Soniox account has no credit left. Add credit in the Soniox console.',
  organization_monthly_budget_exhausted: 'The monthly spending limit of the Soniox account is reached. Raise it in the Soniox console.',
  project_monthly_budget_exhausted: 'The monthly spending limit of the Soniox project is reached. Raise it in the Soniox console.',
  limit_exceeded: 'Soniox is busy with too many sessions on this account. Wait a minute and try again.',
  AudioPermissionError: "The microphone is blocked. Allow it in the phone's settings for this app or browser, then try again.",
  AudioDeviceError: 'No microphone found, or another app is using it.',
  AudioUnavailableError: "This browser can't open the microphone. Close the app fully and open it again.",
  AuthError: 'Soniox refused the key. Try again.',
  QuotaError: 'The Soniox limit or credit is used up.',
  ConnectionError: 'Lost the connection to Soniox. Check the internet and start again.',
  NetworkError: 'Soniox has a problem right now. Start again in a minute.',
};
function errorText(err) {
  const type = err && err.raw && err.raw.error_type; // Soniox's own, more exact reason
  return ERROR_TEXT[type] || ERROR_TEXT[err && err.code] || ERROR_TEXT[err && err.name] || 'Translation stopped. Start again.';
}
function say(text, isError) {
  const el = $('trStatus');
  el.textContent = text;
  el.classList.toggle('error', !!isError);
}

// ---------- Screen state ----------
function setState(s) {
  state = s;
  const busy = s !== 'idle';
  const hasPin = !!store.get(PIN_KEY);
  $('trPinForm').hidden = hasPin || busy;
  $('trStart').hidden = busy;
  $('trStop').hidden = !busy;
  $('trStop').disabled = s === 'stopping';
  $('trTh').disabled = $('trEn').disabled = !sdk || !hasPin;
  $('trForget').hidden = !hasPin || busy;
  $('translateBtn').classList.toggle('on', busy);
  $('translateBtn').textContent = busy ? 'Translating' : 'Translate';
  if (!busy) setLevel(0);
}

// ---------- PIN (remembered on this phone) ----------
$('trPinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const pin = $('trPin').value.trim();
  if (!pin) return;
  store.set(PIN_KEY, pin);
  $('trPin').value = '';
  $('trPin').blur();
  say('PIN saved on this phone. Choose the language you will speak.');
  setState('idle');
});
$('trForget').addEventListener('click', () => {
  store.set(PIN_KEY, '');
  say('PIN removed from this phone.');
  setState('idle');
});

// ---------- Soniox key from our server ----------
async function fetchKey() {
  let res;
  try {
    res = await fetch(KEY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: store.get(PIN_KEY) }),
    });
  } catch (err) {
    throw Object.assign(new Error('offline'), { code: 'offline' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.api_key) {
    if (data.error === 'bad_pin') store.set(PIN_KEY, '');
    throw Object.assign(new Error('key'), { code: data.error || 'soniox' });
  }
  return { api_key: data.api_key };
}

// ---------- Microphones ----------
const micConstraints = () => {
  const id = store.get(MIC_KEY);
  // Raw sound: the phone's voice processing is made for calls and can hurt an external mic.
  const c = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  if (id) c.deviceId = { ideal: id }; // ideal, not exact: an unplugged mic falls back to the default one
  return c;
};

// Names are only visible after the mic permission is given, so this also runs after each start.
async function refreshMics() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const mics = all.filter((d) => d.kind === 'audioinput' && d.deviceId);
  const sel = $('trMic');
  sel.replaceChildren(new Option('Automatic', ''));
  mics.forEach((d, i) => sel.add(new Option(d.label || 'Microphone ' + (i + 1), d.deviceId)));
  const want = store.get(MIC_KEY);
  sel.value = mics.some((d) => d.deviceId === want) ? want : '';
}
// The mic really in use, as the browser reports it: iOS may pick another one than asked for.
function showActiveMic() {
  const track = mic && mic.stream && mic.stream.getAudioTracks()[0];
  $('trActive').textContent = track ? 'In use: ' + (track.label || 'unnamed microphone') : 'Not listening';
}
$('trMic').addEventListener('change', async () => {
  store.set(MIC_KEY, $('trMic').value);
  if (state !== 'live' || !mic) return;
  const source = mic;
  try {
    const stream = await sdk.acquireMicrophoneStream(micConstraints());
    if (mic !== source || state !== 'live') { stream.getTracks().forEach((t) => t.stop()); return; } // stopped meanwhile
    source.setInput(stream); // swaps the mic without ending the translation
    say('Listening. ' + dir.label + '.');
  } catch (err) {
    say("Couldn't switch the microphone. " + errorText(err), true);
  }
  showActiveMic();
});
if (navigator.mediaDevices) {
  navigator.mediaDevices.addEventListener('devicechange', async () => { await refreshMics(); showActiveMic(); });
}

// ---------- Level meter ----------
let lastPaint = 0;
let soundFrom = 0;    // when the first audio of this session arrived (0 = none yet)
function meter(buffer) {
  const pcm = new Int16Array(buffer);
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
  const rms = Math.sqrt(sum / (pcm.length || 1)) / 32768; // 0 (silence) to 1
  const now = performance.now();
  if (!soundFrom) soundFrom = now - (pcm.length / 16000) * 1000; // the chunk began this much earlier
  if (now - lastPaint > 80) { lastPaint = now; setLevel(rms); }
}
function setLevel(rms) {
  // Decibels: -60 dB = empty, 0 dB = full, which matches how loudness is heard.
  const v = rms > 0 ? Math.min(1, Math.max(0, 1 + (20 * Math.log10(rms)) / 60)) : 0;
  $('trLevel').style.transform = 'scaleX(' + v.toFixed(3) + ')';
}

// ---------- Text ----------
// Soniox sends finished words once (append them) and unfinished words again in every update (replace them).
const text = { orig: '', trans: '', origLive: '', transLive: '' };
function onResult(result) {
  text.origLive = '';
  text.transLive = '';
  for (const t of result.tokens) {
    const translated = t.translation_status === 'translation';
    // Words already in the target language (an English verse in a Thai sermon) are not translated: show them as they are.
    const asIs = t.translation_status === 'none' && t.language === dir.to;
    if (!translated) add('orig', t);
    if (translated || asIs) add('trans', t);
  }
  measureDelay(result.tokens);
  paint();
}

// Delay per sentence: from the moment its first word was spoken (Soniox gives each spoken word's position
// in the audio) to its first translated word. Background noise before the speech doesn't count.
let spokenMs = null;  // audio position of the current sentence's first word
let delays = [];      // seconds, one per sentence
let measured = false; // the current sentence already has its figure
function measureDelay(tokens) {
  if (measured || !soundFrom) return;
  if (spokenMs === null) {
    const first = tokens.find((t) => t.translation_status === 'original' && typeof t.start_ms === 'number');
    if (first) spokenMs = first.start_ms;
  }
  if (spokenMs === null || !tokens.some((t) => t.translation_status === 'translation')) return;
  delays.push((performance.now() - soundFrom - spokenMs) / 1000);
  measured = true;
  showInfo();
}
// The speaker finished a sentence: the next one starts on a new line.
function onEndpoint() {
  for (const k of ['orig', 'trans']) if (text[k]) text[k] = text[k].trimEnd() + '\n';
  spokenMs = null;
  measured = false;
  paint();
}
function add(which, t) {
  const live = which + 'Live';
  // Soniox starts a new sentence with a space: not wanted at the start of a line.
  const lineStart = !text[live] && (!text[which] || text[which].endsWith('\n'));
  const word = lineStart ? t.text.trimStart() : t.text;
  if (t.is_final) text[which] = (text[which] + word).slice(-KEEP_CHARS);
  else text[live] += word;
}
function paint() {
  for (const [id, key] of [['trOrig', 'orig'], ['trTrans', 'trans']]) {
    const box = $(id);
    box.children[0].textContent = text[key];
    box.children[1].textContent = text[key + 'Live'];
    box.scrollTop = box.scrollHeight;
  }
}

// One small line for comparing the installed app with a Safari tab.
function showInfo() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const parts = [installed ? 'Home Screen app' : 'Browser tab'];
  if (audioCtx) parts.push(Math.round(audioCtx.sampleRate / 1000) + ' kHz');
  if (delays.length) {
    const avg = delays.reduce((a, b) => a + b, 0) / delays.length;
    parts.push('delay ' + delays[delays.length - 1].toFixed(1) + ' s, average ' + avg.toFixed(1) + ' s');
  }
  $('trInfo').textContent = parts.join(' · ');
}

// ---------- Start / stop ----------
function start(which) {
  if (state !== 'idle' || !sdk) return;
  dir = DIRECTIONS[which];
  Object.assign(text, { orig: '', trans: '', origLive: '', transLive: '' });
  paint();
  soundFrom = 0;
  spokenMs = null;
  delays = [];
  measured = false;
  setState('starting');
  say('Starting the microphone…');
  try {
    // Must happen right inside the tap: iOS only starts audio from one.
    audioCtx = new AudioContext();
    audioCtx.resume().catch(() => {});
  } catch (err) {
    fail(new sdk.AudioUnavailableError('AudioContext'));
    return;
  }
  showInfo();

  const ctx = audioCtx;
  const source = new sdk.PcmMicrophoneSource(ctx, 16000, { constraints: micConstraints() });
  mic = source;
  const client = new sdk.SonioxClient({ config: fetchKey });
  const rec = client.realtime.record({
    model: MODEL,
    audio_format: 'pcm_s16le', // raw sound: iPhone recordings can be MP4, which Soniox doesn't auto-detect
    sample_rate: 16000,
    num_channels: 1,
    language_hints: [dir.from, dir.to],
    enable_language_identification: true,
    enable_endpoint_detection: true,
    translation: { type: 'one_way', target_language: dir.to },
    // The SDK drives this source; the wrapper only listens in for the level meter.
    source: {
      start: async (h) => {
        await source.start({ ...h, onData: (buf) => { meter(buf); h.onData(buf); } });
        if (mic !== source) return;
        await refreshMics();
        showActiveMic();
      },
      stop: () => source.stop(),
    },
  });
  recording = rec;
  const mine = () => recording === rec; // events of an older session are ignored
  rec.on('connected', () => {
    if (!mine() || state !== 'starting') return;
    setState('live');
    // "Listening" must not stay up when iOS opened the mic but delivers nothing.
    setTimeout(() => {
      if (mine() && !soundFrom) say('No sound is coming from the microphone. Tap Stop and start again.', true);
    }, 3000);
    say('Listening. ' + dir.label + '.');
  });
  rec.on('result', (r) => { if (mine()) onResult(r); });
  rec.on('endpoint', () => { if (mine()) onEndpoint(); });
  rec.on('source_muted', () => { if (mine()) say('The phone paused the microphone. If it stays quiet, tap Stop and start again.', true); });
  rec.on('source_unmuted', () => { if (mine() && state === 'live') say('Listening. ' + dir.label + '.'); });
  rec.on('error', (err) => { if (mine()) fail(err); });
  rec.on('finished', () => { if (mine()) finish('Stopped.'); });
}

function finish(message, isError) {
  const ctx = audioCtx;
  recording = null;
  mic = null;
  audioCtx = null;
  if (ctx) ctx.close().catch(() => {});
  showActiveMic();
  setState('idle');
  say(message, isError);
}
function fail(err) {
  console.warn('Translation:', (err && (err.code || err.name)) || err);
  finish(errorText(err), true);
}

// Stop and wait for the last words. Gives up after 4 s, e.g. when the internet is gone.
export function stop() {
  if (state === 'idle' || state === 'stopping') return;
  const rec = recording;
  if (state === 'starting') { // nothing to wait for yet
    finish('Stopped.');
    if (rec) rec.cancel();
    return;
  }
  setState('stopping');
  say('Finishing the last words…');
  rec.stop().catch(() => {});
  setTimeout(() => {
    if (recording !== rec) return;
    finish('Stopped.');
    rec.cancel();
  }, 4000);
}

$('trTh').addEventListener('click', () => start('th'));
$('trEn').addEventListener('click', () => start('en'));
$('trStop').addEventListener('click', stop);

// Back in the app: iOS may have paused the audio engine.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
});

// Called each time the panel opens. The SDK (about 160 KB) is only fetched here, never at app start,
// and before Start is tapped, so the tap itself can open the microphone at once.
export function open() {
  setState(state);
  showInfo();
  if (state === 'idle') refreshMics();
  if (sdk || sdkLoading) return;
  say('Loading…');
  sdkLoading = import(SDK_URL).then((m) => {
    sdk = m;
    say(store.get(PIN_KEY) ? 'Choose the language you will speak.' : 'Type the PIN first.');
  }, () => {
    say("Can't load the translator. Check the internet, then open this panel again.", true);
  }).finally(() => { sdkLoading = null; setState(state); });
}
