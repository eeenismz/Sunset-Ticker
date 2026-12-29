// The translator phone's microphone and live translation. The sound goes straight from this phone to Soniox;
// nothing is stored. This file knows nothing about the page or the room: translate-page.js passes in callbacks.
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@soniox/client@2.7.2/dist/index.mjs';
const MODEL = 'stt-rt-v6';
const NEW_TEXT_AFTER_MS = 8000; // the same pause after which the laptop fades the words: start a fresh caption
// Soniox's own starting point for low delay (docs: endpoint detection). Sentences are closed sooner, which may cost
// some accuracy and split long sentences.
const FASTER = { endpoint_latency_adjustment_level: 2, endpoint_sensitivity: 0.3, max_endpoint_delay_ms: 1500 };
const TEXT_MAX = 600;           // same limits as rooms/<code>/caption in database.rules.json
const LIVE_MAX = 300;
const TEXT_KEEP = 300;          // what stays after a cut, more than the two lines on the screen

let sdk = null;          // the Soniox SDK once loaded
let sdkLoading = null;
let sdkTries = 0;
let session = null;      // the running session, or null

// ---------- Messages ----------
const ERROR_TEXT = {
  bad_pass: "This phone's sign-in has ended. Ask the ticker person to remove the translator and show a new code.",
  too_many_keys: 'Too many starts in a short time. Wait 10 minutes and try again.',
  not_configured: 'Translation is not set up on the server yet.',
  no_credit: 'The Soniox account has no credit left.',
  soniox: "Soniox didn't answer the server. Try again in a minute.",
  offline: 'No internet connection. Check Wi-Fi or mobile data, then start again. The slides still work.',
  temp_api_key_session_expired: 'The session reached its time limit. Start again to continue.',
  organization_balance_exhausted: 'The Soniox account has no credit left. Add credit in the Soniox console.',
  organization_monthly_budget_exhausted: 'The monthly spending limit of the Soniox account is reached. Raise it in the Soniox console.',
  project_monthly_budget_exhausted: 'The monthly spending limit of the Soniox project is reached. Raise it in the Soniox console.',
  limit_exceeded: 'Soniox is busy with too many sessions on this account. Wait a minute and try again.',
  AudioPermissionError: "The microphone is blocked. Allow it in the phone's settings for this browser, then start again.",
  AudioDeviceError: 'No microphone found, or another app is using it.',
  AudioUnavailableError: "This browser can't open the microphone. Close the page and open it again.",
  AuthError: 'Soniox refused the key. Start again.',
  QuotaError: 'The Soniox limit or credit is used up.',
  ConnectionError: 'The internet connection was lost. Check Wi-Fi or mobile data, then start again. The slides still work.',
  NetworkError: 'Soniox has a problem right now. Start again in a minute.',
};
function errorText(err) {
  const type = err && err.raw && err.raw.error_type; // Soniox's own, more exact reason
  return ERROR_TEXT[type] || ERROR_TEXT[err && err.code] || ERROR_TEXT[err && err.name] || 'Something went wrong. Start again.';
}

// ---------- SDK (about 160 KB) ----------
// Must be loaded before Start is tapped, so the tap itself can open the microphone. A browser may remember a
// failed import, so each new try uses a slightly different address.
export const loaded = () => !!sdk;
export function load() {
  if (sdk) return Promise.resolve();
  if (!sdkLoading) {
    sdkLoading = import(SDK_URL + (sdkTries++ ? '?try=' + sdkTries : '')).then((m) => { sdk = m; })
      .finally(() => { sdkLoading = null; });
  }
  return sdkLoading;
}

// ---------- Microphones ----------
function micConstraints(id) {
  // Raw sound: the phone's voice processing is made for calls and can hurt an external mic.
  const c = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  if (id) c.deviceId = { ideal: id }; // ideal, not exact: an unplugged mic falls back to the default one
  return c;
}

// Names are only visible after the mic permission is given.
export async function listMics() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return all.filter((d) => d.kind === 'audioinput' && d.deviceId)
    .map((d, i) => ({ id: d.deviceId, name: d.label || 'Microphone ' + (i + 1) }));
}
// The mic really in use, as the browser reports it: iOS may pick another one than asked for.
function activeMic(s) {
  const track = s.mic.stream && s.mic.stream.getAudioTracks()[0];
  return track ? track.label || 'unnamed microphone' : '';
}

// Swap the mic without ending the translation. Resolves to an error text, or '' when it worked.
export async function setMic(id) {
  const s = session;
  if (!s || !s.live) return '';
  let error = '';
  try {
    const stream = await sdk.acquireMicrophoneStream(micConstraints(id));
    if (session !== s) { stream.getTracks().forEach((t) => t.stop()); return ''; } // stopped meanwhile
    s.mic.setInput(stream);
  } catch (err) {
    error = "Couldn't switch the microphone. " + errorText(err);
  }
  if (session === s) s.on.mic(activeMic(s));
  return error;
}

// ---------- Start / stop ----------
// Call this right inside a tap: iOS only starts audio from one.
//   from, to: 'th' | 'en'    micId: '' = automatic    faster: true = Soniox's low-delay settings
//   getKey: () => Promise<{api_key, region}>, rejects with {code}
//   on.live()                connected, listening
//   on.level(rms)            loudness 0 to 1, about 12 times a second
//   on.words()               a word was recognised
//   on.caption({text, live}) finished and unfinished translated words
//   on.mic(name)             the microphone really in use
//   on.notice(text)          something to check ('' = fine again)
//   on.end(reason)           over: '' after stop(), otherwise what went wrong
// Returns true when the session is starting.
export function start({ from, to, micId, faster, getKey, on }) {
  if (session || !sdk) return false;
  delays = [];
  const s = { on, to, live: false, stopping: false, text: '', lastWord: 0, soundMs: 0, soundFrom: 0, paintedAt: 0, spokenMs: null, measured: false };
  session = s;
  try {
    s.ctx = new AudioContext();
    s.ctx.resume().catch(() => {});
  } catch (err) {
    end(s, errorText({ name: 'AudioUnavailableError' }));
    return false;
  }
  s.mic = new sdk.PcmMicrophoneSource(s.ctx, 16000, { constraints: micConstraints(micId) });
  const client = new sdk.SonioxClient({ config: getKey });
  s.rec = client.realtime.record({
    model: MODEL,
    audio_format: 'pcm_s16le', // raw sound: iPhone recordings can be MP4, which Soniox doesn't auto-detect
    sample_rate: 16000,
    num_channels: 1,
    language_hints: [from, to],
    enable_language_identification: true,
    enable_endpoint_detection: true,
    translation: { type: 'one_way', target_language: to },
    ...(faster ? FASTER : {}),
    // The SDK drives this source; the wrapper only listens in for the level meter.
    source: {
      start: async (h) => {
        await s.mic.start({ ...h, onData: (buf) => { meter(s, buf); h.onData(buf); } });
        if (session === s) on.mic(activeMic(s));
      },
      stop: () => s.mic.stop(),
    },
  });
  const mine = () => session === s; // events of an older session are ignored
  s.rec.on('connected', () => {
    if (!mine() || s.live || s.stopping) return;
    s.live = true;
    on.live();
    // "Listening" must not look fine when iOS opened the mic but delivers nothing.
    setTimeout(() => {
      if (mine() && !s.soundFrom) on.notice('No sound is coming from the microphone. Tap Stop and start again.');
    }, 3000);
  });
  s.rec.on('result', (r) => { if (mine()) onResult(s, r); });
  s.rec.on('endpoint', () => { if (mine()) onEndpoint(s); });
  s.rec.on('source_muted', () => { if (mine()) on.notice('The phone paused the microphone. If it stays quiet, tap Stop and start again.'); });
  s.rec.on('source_unmuted', () => { if (mine()) on.notice(''); });
  s.rec.on('error', (err) => {
    if (!mine()) return;
    console.warn('Translation:', (err && (err.code || err.name)) || err);
    end(s, errorText(err));
  });
  s.rec.on('finished', () => { if (mine()) end(s, s.stopping ? '' : errorText({ name: 'NetworkError' })); });
  return true;
}

function end(s, reason) {
  if (session !== s) return;
  session = null;
  if (s.ctx) s.ctx.close().catch(() => {});
  s.on.end(reason);
}

// Stop and wait for the last words. Gives up after 4 s, e.g. when the internet is gone.
export function stop() {
  const s = session;
  if (!s || s.stopping) return;
  s.stopping = true;
  if (!s.live) { end(s, ''); s.rec.cancel(); return; } // nothing to wait for yet
  s.rec.stop().catch(() => {});
  setTimeout(() => {
    if (session !== s) return;
    end(s, '');
    s.rec.cancel();
  }, 4000);
}

// Stop at once and say nothing (the translator lost their place, or nobody was speaking).
export function cancel() {
  const s = session;
  if (!s) return;
  session = null;
  if (s.rec) s.rec.cancel();
  if (s.ctx) s.ctx.close().catch(() => {});
}

// Back in the page: iOS may have paused the audio engine.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session && session.ctx.state !== 'running') session.ctx.resume().catch(() => {});
});

// ---------- Level ----------
function meter(s, buffer) {
  const pcm = new Int16Array(buffer);
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
  const now = performance.now();
  // When the sound began, on this phone's clock. Worked out again for every chunk: after a gap (phone locked) the old
  // value would make every later delay look too long.
  s.soundMs += (pcm.length / 16000) * 1000;
  s.soundFrom = now - s.soundMs;
  if (now - s.paintedAt < 80 || session !== s) return;
  s.paintedAt = now;
  s.on.level(Math.sqrt(sum / (pcm.length || 1)) / 32768); // 0 (silence) to 1
}

// ---------- Text ----------
// Soniox sends finished words once (append them) and unfinished words again in every update (replace them).
function onResult(s, result) {
  let live = '';
  let words = false;
  let changed = false;
  const now = performance.now();
  for (const t of result.tokens) {
    if (t.text === '<end>' || t.text === '<fin>') continue; // sentence marks, not words
    if (t.text.trim()) words = true;
    // Words already in the target language (an English verse in a Thai sermon) are not translated: show them as they are.
    if (t.translation_status !== 'translation' && !(t.translation_status === 'none' && t.language === s.to)) continue;
    // After a pause the old words have left the screen: don't bring them back with the new ones.
    if (!changed && s.lastWord && now - s.lastWord >= NEW_TEXT_AFTER_MS) s.text = '';
    changed = true;
    // Soniox starts a new sentence with a space: not wanted at the start of a line.
    const lineStart = !live && (!s.text || s.text.endsWith('\n'));
    const word = lineStart ? t.text.trimStart() : t.text;
    if (t.is_final) s.text = trimHead(s.text + word);
    else live += word;
  }
  measureDelay(s, result.tokens);
  if (words) s.on.words();
  // An update without translated words still matters when it clears unfinished ones.
  if (!changed && !s.hadLive) return;
  if (changed) s.lastWord = now;
  s.hadLive = !!live;
  s.on.caption({ text: s.text, live: live.slice(-LIVE_MAX) });
}

// The speaker finished a sentence: the next one starts on a new line.
function onEndpoint(s) {
  if (s.text && !s.text.endsWith('\n')) s.text = trimHead(s.text.trimEnd() + '\n');
  s.spokenMs = null;
  s.measured = false;
}

// Keeps the caption within its limit. Cutting whole lines leaves the lines on the screen exactly where they are;
// only one very long sentence has to be cut at a space, or (Thai) between two letters.
function trimHead(text) {
  if (text.length <= TEXT_MAX) return text;
  const from = text.length - TEXT_MAX;
  const line = text.indexOf('\n', from);
  if (line >= 0 && line < text.length - TEXT_KEEP) return text.slice(line + 1);
  const space = text.indexOf(' ', text.length - TEXT_KEEP);
  if (space >= 0 && space < text.length - TEXT_KEEP / 2) return text.slice(space + 1);
  return text.slice(-TEXT_KEEP).replace(/^\p{M}+/u, ''); // never start with a loose tone mark
}

// Delay per sentence: from the moment its first word was spoken (Soniox gives each spoken word's position
// in the audio) to its first translated word. Background noise before the speech doesn't count.
function measureDelay(s, tokens) {
  if (s.measured || !s.soundFrom) return;
  if (s.spokenMs === null) {
    const first = tokens.find((t) => t.translation_status === 'original' && typeof t.start_ms === 'number');
    if (first) s.spokenMs = first.start_ms;
  }
  if (s.spokenMs === null || !tokens.some((t) => t.translation_status === 'translation')) return;
  delays.push((performance.now() - s.soundFrom - s.spokenMs) / 1000);
  s.measured = true;
}
let delays = []; // seconds, one per sentence of the latest session
// { typical, slowest, count }, or null when nothing was measured. Typical = the middle one, so one odd sentence
// can't pull it up the way it does with an average.
export function delayStats() {
  if (!delays.length) return null;
  const d = [...delays].sort((a, b) => a - b);
  const mid = d.length >> 1;
  return { typical: d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2, slowest: d[d.length - 1], count: d.length };
}
