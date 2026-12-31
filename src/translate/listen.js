// The translator phone's microphone and live translation. The sound goes straight from this phone to Soniox;
// nothing is stored. This file knows nothing about the page or the room: translate-page.js passes in callbacks.
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@soniox/client@2.7.2/dist/index.mjs';
const MODEL = 'stt-rt-v6';
const NEW_TEXT_AFTER_MS = 8000; // the same pause after which the laptop fades the words: start a fresh caption
// Soniox's own starting point for low delay (docs: endpoint detection). Sentences are closed sooner, which may cost
// some accuracy and split long sentences.
const FASTER = { endpoint_latency_adjustment_level: 2, endpoint_sensitivity: 0.3, max_endpoint_delay_ms: 1500 };
const WORDS_MAX = 7000;         // also in tools/church-words.php: characters of church words sent along; Soniox refuses the start above roughly 10,000
const GIVE_UP_MS = 60 * 1000;   // a dropped connection is tried again for this long, then translation stops
const STEADY_TICKS = 10;       // seconds without a new drop before a repaired connection counts as fine again
const BUFFER_CHUNKS = 250;      // sound kept for a new session: 10 s (chunks of 40 ms). More would only show old words late
const NO_SOUND_TICKS = 3;       // seconds without any sound data before the phone asks for a tap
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
  too_many_today: "Today's limit of starts is used up. Ask the church admin.",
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
  gave_up: 'The internet connection was lost for too long. Check Wi-Fi or mobile data, then start again. The slides still work.',
  ConnectionError: 'The internet connection was lost. Check Wi-Fi or mobile data, then start again. The slides still work.',
  page_closed: 'The page was put away by the phone. Start again.',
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
    s.micId = id;
    if (s.muted) s.source.onUnmuted(); // the old mic was paused by the phone; the new one is not
  } catch (err) {
    error = "Couldn't switch the microphone. " + errorText(err);
  }
  if (session === s) s.on.mic(activeMic(s));
  return error;
}

// ---------- Start / stop ----------
// Call this right inside a tap: iOS only starts audio from one.
//   from, to: 'th' | 'en'    micId: '' = automatic    faster: true = Soniox's low-delay settings
//   giveUpMs: tests only
//   getKey: () => Promise<{api_key, region, terms}>, rejects with {code}
//   on.live()                connected, listening
//   on.level(rms)            loudness 0 to 1, about 12 times a second
//   on.words()               a word was recognised
//   on.caption({text, live}) finished and unfinished translated words
//   on.mic(name)             the microphone really in use
//   on.notice(text)          something to check ('' = fine again)
//   on.reconnecting(yes)     the connection dropped and is being repaired / is back
//   on.needTap(yes)          the phone gives no sound (it was locked, or a call came in): call wake() from a tap / fine again
//   on.end(reason)           over: '' after stop(), otherwise what went wrong
// Returns true when the session is starting.
export function start({ from, to, micId, faster, giveUpMs, getKey, on }) {
  if (session || !sdk) return false;
  delays = [];
  const s = {
    on, to, micId, reconnecting: false, trouble: false, needTap: false, muted: false, quietTicks: 0, chunkAt: 0, tries: 0, keys: 0, giveUpMs: giveUpMs || GIVE_UP_MS,
    live: false, stopping: false, text: '', lastWord: 0, soundMs: 0, soundFrom: 0, paintedAt: 0, spokenMs: null, measured: false,
  };
  session = s;
  try {
    s.ctx = new AudioContext();
    s.ctx.resume().catch(() => {});
  } catch (err) {
    end(s, errorText({ name: 'AudioUnavailableError' }));
    return false;
  }
  s.mic = new sdk.PcmMicrophoneSource(s.ctx, 16000, { constraints: micConstraints(micId) });
  const client = new sdk.SonioxClient({ config: () => keyFor(s, getKey) });
  // A function, because the church words arrive together with the key.
  const config = () => ({
    model: MODEL,
    audio_format: 'pcm_s16le', // raw sound: iPhone recordings can be MP4, which Soniox doesn't auto-detect
    sample_rate: 16000,
    num_channels: 1,
    language_hints: [from, to],
    enable_language_identification: true,
    enable_endpoint_detection: true,
    translation: { type: 'one_way', target_language: to },
    ...(faster ? FASTER : {}),
    context: churchContext(s.terms, from),
  });
  s.rec = client.realtime.record({
    session_config: config,
    // A drop: the SDK first continues the same Soniox session (it waits about 20 s for us), then starts a new one.
    // The waiting between tries is done in keyFor(), which also knows when the internet is back.
    auto_reconnect: true,
    max_reconnect_attempts: 1000, // the time limit is ours: giveUpMs
    reconnect_base_delay_ms: 0,
    buffer_queue_size: BUFFER_CHUNKS,
    session_options: { connect_timeout_ms: 10000 },
    // The SDK drives this source; the wrapper only listens in for the level meter.
    source: {
      start: async (h) => {
        s.source = h;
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
    s.timer = setInterval(() => tick(s), 1000);
    // "Listening" must not look fine when iOS opened the mic but delivers nothing.
    setTimeout(() => {
      if (mine() && !s.soundFrom) on.notice('No sound is coming from the microphone. Tap Stop and start again.');
    }, 3000);
  });
  s.rec.on('result', (r) => { if (mine()) onResult(s, r); });
  s.rec.on('endpoint', () => { if (mine()) onEndpoint(s); });
  s.rec.on('source_muted', () => { s.muted = true; if (mine()) on.notice('The phone paused the microphone. If it stays quiet, tap Stop and start again.'); });
  s.rec.on('source_unmuted', () => { s.muted = false; if (mine()) on.notice(''); });
  // attempt 0 = continuing the same Soniox session; 1 and up = a new session
  s.rec.on('reconnecting', (ev) => {
    if (!mine()) return;
    if (!s.live) { ev.preventDefault(); return; } // failed while starting: say so at once, the translator is still looking
    s.measured = true; // a sentence broken by a drop says nothing about the normal delay
    if (ev.attempt > 0) s.soundMs = 0; // a new session counts the sound from here
    s.upTicks = 0;
    if (s.reconnecting) return;
    s.reconnecting = true;
    // Dropped again right after a repair: the same trouble, so the time limit and the pace carry on.
    if (!s.trouble) Object.assign(s, { trouble: true, downTicks: 0, tries: 0, keys: 0, lastCode: 'offline' });
    on.reconnecting(true);
  });
  s.rec.on('reconnected', ({ resumed }) => {
    if (!mine()) return;
    s.reconnecting = false;
    if (!resumed) {
      s.soundMs = Math.min(s.soundMs, BUFFER_CHUNKS * 40);
      onEndpoint(s); // the new session knows nothing of the old sentence: start a new line
      s.measured = true;
      s.hadLive = true; // the next result clears words the old session never finished
    }
    on.reconnecting(false);
  });
  // The SDK cancels by itself when the browser puts the page away. Back on the page, don't pretend to listen.
  s.rec.on('state_change', ({ new_state }) => { if (mine() && new_state === 'canceled') end(s, errorText({ name: 'NetworkError', code: 'page_closed' })); });
  s.rec.on('error', (err) => {
    if (!mine()) return;
    console.warn('Translation:', (err && (err.code || err.name)) || err);
    end(s, errorText(err));
  });
  s.rec.on('finished', () => { if (mine()) end(s, s.stopping ? '' : errorText({ name: 'NetworkError' })); });
  return true;
}

// What Soniox should know before it listens: the setting, and the church's own words for the spoken language.
// terms: [[Thai, English, only]], see docs/church-words.example.md
function churchContext(terms, from) {
  const context = { general: [{ key: 'domain', value: 'Christian church' }, { key: 'topic', value: 'Sunday service and sermon' }], terms: [], translation_terms: [] };
  let size = 0;
  for (const [th, en, only] of Array.isArray(terms) ? terms : []) {
    if (!th || !en || (only && only !== from)) continue;
    const pair = from === 'th' ? { source: th, target: en } : { source: en, target: th };
    size += JSON.stringify(pair).length + pair.source.length + 3; // the word goes out twice: in both lists
    if (size > WORDS_MAX) break;
    context.terms.push(pair.source);
    context.translation_terms.push(pair);
  }
  if (!context.terms.length) { delete context.terms; delete context.translation_terms; }
  return context;
}

// The key for a session. While reconnecting it also sets the pace: quick while the internet is down (nothing is used
// up), slower once our server was reached, because it allows only 10 key requests in 10 minutes.
async function keyFor(s, getKey) {
  for (;;) {
    if (s.reconnecting) await pause(s.keys ? Math.min(1000 * 2 ** s.keys, 15000) : Math.min(1000 * s.tries, 2000));
    if (session !== s) throw new Error('over');
    s.tries++;
    try {
      const key = await getKey();
      s.keys++;
      s.terms = key.terms;
      s.lastCode = 'soniox'; // our server answers, so what is still wrong is not the internet
      return key;
    } catch (err) {
      if (!s.reconnecting || !['offline', 'soniox'].includes(err.code)) throw err;
      s.lastCode = err.code;
      if (err.code === 'soniox') s.keys++; // the server counts this request too
    }
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Once a second while the session runs. Counts seconds instead of comparing clocks: a locked phone freezes the page,
// and that time must not count as trying.
function tick(s) {
  if (s.trouble) {
    s.downTicks++;
    if (!s.reconnecting && ++s.upTicks >= STEADY_TICKS) s.trouble = false;
  }
  if (s.reconnecting && s.downTicks * 1000 >= s.giveUpMs) {
    end(s, errorText(s.lastCode === 'soniox' ? { name: 'NetworkError' } : { code: 'gave_up' }));
    s.rec.cancel();
    return;
  }
  checkSound(s);
}

// No sound data at all (not silence: no data), or iOS holds the mic: the phone was locked, or a call came in.
function checkSound(s) {
  if (s.stopping) return; // the mic is closed on purpose while the last words come in
  const track = s.mic.stream && s.mic.stream.getAudioTracks()[0];
  const bad = performance.now() - s.chunkAt > 1000 || s.muted || !track || track.readyState === 'ended';
  s.quietTicks = bad ? s.quietTicks + 1 : 0;
  const need = s.quietTicks >= NO_SOUND_TICKS;
  if (need) s.rec.pause(); // keeps the Soniox session open without sound (does nothing when already paused)
  else s.rec.resume(); // every time: while reconnecting the SDK ignores it (does nothing when not paused)
  if (need === s.needTap) return;
  s.needTap = need;
  s.on.needTap(need);
}

// Get the sound going again after a lock or a call. iOS may only allow it from a tap: then always with a freshly
// opened mic, because the old one can look fine and still give nothing.
export function wake(tapped) {
  const s = session;
  if (!s || !s.live) return Promise.resolve('');
  s.ctx.resume().catch(() => {});
  const track = s.mic.stream && s.mic.stream.getAudioTracks()[0];
  return (tapped && s.needTap) || !track || track.readyState === 'ended' || s.muted ? setMic(s.micId) : Promise.resolve('');
}

function end(s, reason) {
  if (session !== s) return;
  session = null;
  clearInterval(s.timer);
  if (s.ctx) s.ctx.close().catch(() => {});
  s.on.end(reason);
}

// Stop and wait for the last words. Gives up after 4 s, e.g. when the internet is gone.
export function stop() {
  const s = session;
  if (!s || s.stopping) return;
  s.stopping = true;
  if (!s.live || s.reconnecting) { end(s, ''); s.rec.cancel(); return; } // nothing to wait for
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
  clearInterval(s.timer);
  if (s.rec) s.rec.cancel();
  if (s.ctx) s.ctx.close().catch(() => {});
}

// Back in the page: iOS may have paused the sound or taken the microphone away. Try without a tap first.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wake();
});

// ---------- Level ----------
function meter(s, buffer) {
  const pcm = new Int16Array(buffer);
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
  const now = performance.now();
  // When the sound began, on this phone's clock. Worked out again for every chunk: after a gap (phone locked) the old
  // value would make every later delay look too long.
  s.chunkAt = now;
  if (s.needTap && !s.muted) checkSound(s); // sound again: go on at once
  if (!s.muted) s.soundMs += (pcm.length / 16000) * 1000;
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
  if (words) { s.downTicks = 0; s.on.words(); } // words arrive: the time limit starts again at a next drop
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
