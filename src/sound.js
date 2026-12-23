/**
 * Vela's original, synthesized sound palette.
 * No external recordings, network calls, timers outside incoming/outgoing ring,
 * or automatic AudioContext creation before a trusted user gesture.
 */

const DEFAULTS = Object.freeze({
  enabled: true,
  volume: 68,
  receive: true,
  send: true,
  mentions: true,
  calls: true,
  ui: false,
  background: true
});
export const SOUND_DEFAULTS = DEFAULTS;

export function normalizeSoundPrefs(raw, legacyEnabled = true) {
  const prefs = { ...DEFAULTS, enabled: legacyEnabled !== false };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return prefs;
  for (const key of Object.keys(DEFAULTS)) {
    if (key === "volume") {
      if (typeof raw.volume === "number" && Number.isFinite(raw.volume)) {
        prefs.volume = Math.max(0, Math.min(100, Math.round(raw.volume)));
      }
    } else if (typeof raw[key] === "boolean") prefs[key] = raw[key];
  }
  return prefs;
}

/**
 * Each voice is [offsetSec, durationSec, startHz, endHz, amplitude,
 * waveform, attackSec, sustainFraction]. A soft exponential release
 * avoids clicks even on headphones. Motifs are deliberately distinct.
 */
export const SOUND_VOICES = Object.freeze({
  click: [[0, .035, 780, 545, .034, "sine", .006, .23]],
  toggle: [[0, .095, 524, 700, .058, "sine", .008, .20]],
  open: [[0, .12, 465, 625, .040, "sine", .012, .25]],
  pop: [[0, .095, 420, 840, .063, "sine", .009, .24]],
  send: [
    [0, .13, 415, 585, .112, "sine", .011, .30],
    [.047, .125, 660, 730, .044, "triangle", .012, .23]
  ],
  recv: [
    [0, .23, 590, 586, .118, "sine", .014, .28],
    [.018, .13, 1180, 1172, .023, "sine", .010, .12],
    [.112, .22, 787, 780, .087, "sine", .016, .28]
  ],
  notify: [
    [0, .26, 523, 521, .11, "sine", .015, .29],
    [0, .15, 1046, 1041, .019, "triangle", .009, .13],
    [.12, .28, 698, 696, .10, "sine", .012, .32],
    [.18, .20, 932, 930, .035, "sine", .014, .22]
  ],
  mention: [
    [0, .17, 622, 622, .105, "sine", .013, .35],
    [.096, .19, 784, 784, .101, "sine", .012, .35],
    [.21, .28, 1047, 1043, .113, "sine", .014, .29],
    [.22, .21, 523, 523, .04, "sine", .018, .28]
  ],
  callConnect: [
    [0, .19, 349, 349, .095, "sine", .014, .3],
    [.09, .21, 523, 523, .10, "triangle", .016, .25],
    [.20, .23, 698, 695, .08, "sine", .016, .31]
  ],
  callEnd: [
    [0, .19, 620, 550, .10, "sine", .014, .30],
    [.108, .24, 440, 348, .105, "sine", .012, .26]
  ],
  ringIn: [
    [0, .30, 494, 495, .137, "sine", .02, .33],
    [0, .20, 988, 988, .026, "triangle", .018, .22],
    [.18, .29, 659, 656, .115, "sine", .018, .36],
    [.36, .41, 831, 830, .126, "sine", .021, .28],
    [.375, .21, 415, 415, .036, "sine", .015, .31]
  ],
  ringOut: [
    [0, .48, 392, 390, .11, "sine", .023, .50],
    [.14, .36, 587, 584, .067, "sine", .02, .47]
  ]
});

const CATEGORIES = Object.freeze({
  click: "ui", toggle: "ui", open: "ui", pop: "ui",
  send: "send", recv: "receive", notify: "receive", mention: "mentions",
  callConnect: "calls", callEnd: "calls", ringIn: "calls", ringOut: "calls"
});
const RX = new Set(["recv", "notify", "mention", "ringIn"]);
const MESSAGE = new Set(["recv", "notify", "mention"]);
const RING = new Set(["ringIn", "ringOut"]);
const WINDOW_MS = 5 * 60 * 1000;
const MAX_SEEN = 256;
const MAX_VOICES = 32;

export function isMention(text, username) {
  if (typeof text !== "string" || typeof username !== "string") return false;
  const handle = username.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_]{4,24}$/.test(handle)) return false;
  // Exact handle, not email addresses, longer usernames, or Unicode words.
  return new RegExp("(^|[^\\p{L}\\p{N}_@])@" + handle + "(?![\\p{L}\\p{N}_@])", "iu").test(text);
}

export function messageSoundKind(message, viewer, background = false) {
  if (isMention(message?.text, viewer?.username) ||
      (viewer?.uid && message?.reply?.uid === viewer.uid)) return "mention";
  return background ? "notify" : "recv";
}

export function soundAllowed(prefs, name, event = {}) {
  const cat = CATEGORIES[name];
  if (!cat || !prefs.enabled || prefs.volume <= 0 || !prefs[cat]) return false;
  if (event.preview) return true;
  if (event.historical || (MESSAGE.has(name) && event.own)) return false;
  if (RX.has(name) && (event.muted || event.dnd)) return false;
  if (RX.has(name) && event.background && !prefs.background) return false;
  // UI feedback and send confirmations belong to the foreground only.
  if ((cat === "ui" || cat === "send") && event.background) return false;
  return true;
}

function browserAudioFactory() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  return Audio ? new Audio({ latencyHint: "interactive" }) : null;
}

export function createSoundEngine({
  contextFactory = browserAudioFactory,
  now = () => Date.now(),
  timers = globalThis
} = {}) {
  let prefs = normalizeSoundPrefs();
  let ctx = null;
  let master = null;
  let ring = null;
  let pendingUnlock = null;
  const groups = new Set();
  const seen = new Map();
  const last = new Map();
  let voiceCount = 0;

  const volumeGain = () => prefs.enabled ? prefs.volume / 100 * .82 : 0;
  function getSettings() { return { ...prefs }; }
  function allows(name, event = {}) { return soundAllowed(prefs, name, event); }
  function stopGroup(group) {
    if (!groups.has(group)) return;
    groups.delete(group);
    for (const v of group.voices) {
      if (v.dead) continue;
      v.dead = true;
      voiceCount = Math.max(0, voiceCount - 1);
      try { v.osc.stop(); } catch {}
      try { v.osc.disconnect(); } catch {}
      try { v.gain.disconnect(); } catch {}
    }
  }
  function stopRing() {
    const current = ring;
    ring = null;
    if (current?.timer != null) timers.clearInterval(current.timer);
    for (const g of [...groups]) if (RING.has(g.name) && !g.preview) stopGroup(g);
  }
  function configure(raw) {
    prefs = normalizeSoundPrefs({ ...prefs, ...raw });
    if (master && ctx) {
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(volumeGain(), ctx.currentTime, .018);
      } catch {}
    }
    if (!prefs.enabled || prefs.volume === 0) {
      stopRing();
      for (const g of [...groups]) stopGroup(g);
    } else {
      if (ring && !allows(ring.name, ring.event)) stopRing();
      for (const g of [...groups]) if (!allows(g.name, g.event)) stopGroup(g);
    }
    return getSettings();
  }
  function ensureContext() {
    if (ctx?.state === "closed") { ctx = null; master = null; }
    if (ctx) return ctx;
    try {
      const next = contextFactory();
      if (!next) return null;
      const gain = next.createGain();
      gain.gain.setValueAtTime(volumeGain(), next.currentTime);
      gain.connect(next.destination);
      ctx = next;
      master = gain;
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }
  function unlock() {
    if (!prefs.enabled || !prefs.volume) return Promise.resolve(false);
    // Called only by the gesture listener or explicit preview button.
    const a = ensureContext();
    if (!a) return Promise.resolve(false);
    if (a.state === "running") return Promise.resolve(true);
    if (pendingUnlock) return pendingUnlock;
    let resumed;
    try { resumed = a.resume(); } catch { return Promise.resolve(false); }
    const promise = Promise.resolve(resumed).then(() => {
      if (a.state !== "running" || ctx !== a) return false;
      if (ring && allows(ring.name, ring.event) && !ring.started) {
        ring.started = schedule(ring.name, ring.event);
      }
      return true;
    }).catch(() => false);
    pendingUnlock = promise;
    promise.finally(() => { if (pendingUnlock === promise) pendingUnlock = null; });
    return promise;
  }

  function schedule(name, event = {}) {
    if (!ctx || ctx.state !== "running" || !master || !allows(name, event)) return false;
    const voices = SOUND_VOICES[name];
    if (!voices || voiceCount + voices.length > MAX_VOICES) return false;
    const group = { name, event, preview: !!event.preview, voices: [] };
    groups.add(group);
    try {
      const t0 = ctx.currentTime + .006;
      for (const [offset, dur, f0, f1, amp, shape, attack, hold] of voices) {
        const t = t0 + offset, end = t + dur;
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        const voice = { osc, gain, dead: false };
        group.voices.push(voice);
        voiceCount++;
        osc.type = shape;
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(f1, end);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(amp, t + attack);
        const sustainT = t + Math.max(attack * 1.15, dur * hold);
        gain.gain.exponentialRampToValueAtTime(Math.max(.0001, amp * .76), sustainT);
        gain.gain.exponentialRampToValueAtTime(.0001, end - .004);
        gain.gain.linearRampToValueAtTime(0, end);
        osc.connect(gain);
        gain.connect(master);
        osc.onended = () => {
          if (voice.dead) return;
          voice.dead = true;
          voiceCount = Math.max(0, voiceCount - 1);
          try { osc.disconnect(); gain.disconnect(); } catch {}
          if (group.voices.every(v => v.dead)) groups.delete(group);
        };
        osc.start(t);
        osc.stop(end + .006);
      }
      return true;
    } catch {
      stopGroup(group);
      return false;
    }
  }
  function keyOf(name, event) {
    return event.id == null || event.id === "" ? null
      : (MESSAGE.has(name) ? "msg" : name) + ":" + String(event.id);
  }
  function kindOf(name) {
    return MESSAGE.has(name) ? "message" : CATEGORIES[name] === "ui" ? "ui" : name;
  }
  function cooldown(name) {
    return MESSAGE.has(name) ? 400 : CATEGORIES[name] === "ui" ? 70 : name === "send" ? 85 : 120;
  }
  function mark(key, ms) {
    if (!key) return;
    for (const [k, t] of seen) if (ms - t > WINDOW_MS) seen.delete(k);
    seen.delete(key);
    seen.set(key, ms);
    while (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value);
  }

  /**
   * Dispatch outcome allows desktop notification integration to silence duplicate
   * OS pings while preserving an OS-only fallback before first user activation.
   * "unavailable" is the only outcome that permits an OS fallback sound.
   */
  function dispatch(name, event = {}) {
    const ms = now(), key = keyOf(name, event);
    if (!event.preview && key && seen.has(key) && ms - seen.get(key) <= WINDOW_MS) return "duplicate";
    if (!allows(name, event)) {
      if (!event.preview) mark(key, ms);
      return "blocked";
    }
    const kind = kindOf(name);
    if (!event.preview && last.has(kind) && ms - last.get(kind) < cooldown(name)) {
      mark(key, ms);
      return "limited";
    }
    // Even when browser policy blocks audio, consume the event: don't replay
    // it after a click, auth refresh, or a second Firestore listener.
    if (!event.preview) { mark(key, ms); last.set(kind, ms); }
    if (!ctx || ctx.state !== "running") return "unavailable";
    if (event.preview) for (const g of [...groups]) if (g.preview) stopGroup(g);
    return schedule(name, event) ? "played" : "unavailable";
  }
  function play(name, event = {}) { return dispatch(name, event) === "played"; }
  function preview(name) {
    const event = { preview: true };
    if (!allows(name, event)) return Promise.resolve(false);
    return unlock().then(ok => ok && play(name, event));
  }
  function startRing(out, event = {}) {
    const name = out ? "ringOut" : "ringIn";
    stopRing();
    if (!allows(name, event)) return false;
    const state = { name, event: { ...event }, started: false, timer: null, begun: now() };
    ring = state;
    const tick = () => {
      if (ring !== state) return;
      // Never ring forever if a call is canceled by an interrupted listener.
      if (now() - state.begun >= 46_000 || !allows(name, state.event)) { stopRing(); return; }
      state.started = schedule(name, state.event) || state.started;
    };
    tick();
    if (ring === state) state.timer = timers.setInterval(tick, out ? 3500 : 2350);
    return state.started;
  }
  function reset() {
    stopRing();
    for (const g of [...groups]) stopGroup(g);
    seen.clear();
    last.clear();
  }
  function dispose() {
    reset();
    const old = ctx;
    ctx = null;
    master = null;
    pendingUnlock = null;
    if (old && old.state !== "closed") {
      try { Promise.resolve(old.close()).catch(() => {}); } catch {}
    }
  }
  return { getSettings, configure, allows, unlock, dispatch, play, preview, startRing, stopRing, reset, dispose };
}

export const sound = createSoundEngine();

/** Install once at app bootstrap; no permission requests or fake click events. */
export function installSoundUnlock(target = globalThis.document, engine = sound) {
  if (!target?.addEventListener) return () => {};
  const handler = e => {
    if (e.isTrusted === false || (e.type === "keydown" && (e.repeat || e.ctrlKey || e.metaKey || e.altKey))) return;
    void engine.unlock();
  };
  target.addEventListener("pointerdown", handler, { capture: true, passive: true });
  target.addEventListener("keydown", handler, { capture: true, passive: true });
  return () => {
    target.removeEventListener("pointerdown", handler, true);
    target.removeEventListener("keydown", handler, true);
  };
}

export const SOUND_CHANNELS = Object.freeze({
  quiet: "vela_v2_quiet",
  receive: "vela_v2_message",
  mention: "vela_v2_mention",
  call: "vela_v2_call"
});

/**
 * Android 26+: distinct immutable channels, silent if no sound file is provided.
 * The OS owns system notification volume. WebAudio owns the in-app volume.
 * Plugin is passed in by app.js; no Capacitor imports make desktop/tests simple.
 */
export function createNativeSoundNotifier(plugin) {
  let initialized = null;
  async function init() {
    if (!initialized) {
      initialized = Promise.all([
        plugin.createChannel({ id: SOUND_CHANNELS.quiet, name: "Vela · Без звука", importance: 2, visibility: 0, vibration: false }),
        plugin.createChannel({ id: SOUND_CHANNELS.receive, name: "Vela · Сообщения", importance: 3, visibility: 0, sound: "vela_receive.wav", vibration: false }),
        plugin.createChannel({ id: SOUND_CHANNELS.mention, name: "Vela · Упоминания", importance: 3, visibility: 0, sound: "vela_mention.wav", vibration: false }),
        plugin.createChannel({ id: SOUND_CHANNELS.call, name: "Vela · Звонки", importance: 4, visibility: 0, sound: "vela_call.wav", vibration: false })
      ]).then(() => true).catch(() => { initialized = null; return false; });
    }
    return initialized;
  }
  async function notify({ title, body, id, audible = false, kind = "notify" }) {
    // Fail closed if creating quiet channel failed: never fall back to
    // Android's default audible channel when the Vela user opted out.
    if (!await init()) return false;
    const channel = !audible ? SOUND_CHANNELS.quiet
      : kind === "mention" ? SOUND_CHANNELS.mention
      : kind === "ringIn" ? SOUND_CHANNELS.call
      : SOUND_CHANNELS.receive;
    try {
      await plugin.schedule({ notifications: [{ id, title, body, channelId: channel, smallIcon: "ic_stat_vela" }] });
      return true;
    } catch { return false; }
  }
  return { init, notify };
}

/** Local settings UI, inserted after #liveRow so it works even on Android. */
export function mountSoundSettings(anchor, initial, onChange, engine = sound) {
  if (!anchor?.ownerDocument) return null;
  const doc = anchor.ownerDocument;
  const oldPanel = doc.getElementById("velaSoundPanel");
  if (oldPanel) oldPanel.remove();
  const oldToggle = doc.getElementById("oSfx");
  if (oldToggle?.closest("label")) oldToggle.closest("label").hidden = true;
  const panel = doc.createElement("section");
  panel.id = "velaSoundPanel";
  panel.className = "vela-sounds";
  const make = (tag, klass, text) => {
    const el = doc.createElement(tag);
    if (klass) el.className = klass;
    if (text) el.textContent = text;
    return el;
  };
  const inputs = {};
  const previews = {};
  let state = normalizeSoundPrefs(initial);
  const apply = () => {
    inputs.enabled.checked = state.enabled;
    inputs.volume.value = String(state.volume);
    meter.textContent = state.volume + "%";
    for (const key of ["receive", "send", "mentions", "calls", "ui", "background"]) {
      inputs[key].checked = state[key];
      inputs[key].disabled = !state.enabled;
    }
    inputs.volume.disabled = !state.enabled;
    for (const [key, button] of Object.entries(previews)) {
      button.disabled = !state.enabled || state.volume === 0 || !state[key];
    }
  };
  function change(key, value) {
    state = engine.configure({ ...state, [key]: value });
    apply();
    onChange?.({ ...state });
  }
  function row(key, name, previewName) {
    const box = make("div", "sound-option");
    const label = make("label", "tog");
    const input = make("input");
    input.type = "checkbox";
    input.id = "sound-" + key;
    label.append(input, doc.createTextNode(" " + name));
    input.addEventListener("change", () => change(key, input.checked));
    inputs[key] = input;
    box.append(label);
    if (previewName) {
      const button = make("button", "sound-preview", "Проверить");
      button.type = "button";
      button.setAttribute("aria-label", "Прослушать: " + name);
      button.addEventListener("click", async () => {
        const t = await engine.preview(previewName);
        status.textContent = t ? "Воспроизведение" : "Звук недоступен";
        clearTimeout(button.soundTimer);
        button.soundTimer = setTimeout(() => { status.textContent = ""; }, 1600);
      });
      previews[key] = button;
      box.append(button);
    }
    panel.append(box);
  }
  panel.append(make("h3", "", "Звуки и уведомления"));
  row("enabled", "Звуки Vela");
  const vol = make("label", "sound-volume");
  vol.htmlFor = "sound-volume";
  vol.append(make("span", "lbl", "Громкость"));
  const meter = make("output", "sound-meter");
  meter.htmlFor = "sound-volume";
  vol.append(meter);
  const slider = make("input");
  slider.id = "sound-volume";
  slider.type = "range";
  slider.min = "0"; slider.max = "100"; slider.step = "1";
  slider.setAttribute("aria-label", "Громкость звуков Vela");
  slider.addEventListener("input", () => change("volume", Number(slider.value)));
  inputs.volume = slider;
  panel.append(vol, slider);
  row("receive", "Входящие сообщения", "recv");
  row("send", "Отправка сообщений", "send");
  row("mentions", "Упоминания и ответы на мои сообщения", "mention");
  row("calls", "Звонки и подключение", "ringIn");
  row("ui", "Звуки интерфейса", "click");
  row("background", "Звуки при свёрнутом приложении");
  const status = make("p", "note sound-status");
  status.setAttribute("role", "status");
  panel.append(status);
  panel.append(make("p", "note", "Звуки внутри Vela регулируются здесь. Громкость системных уведомлений управляется устройством."));
  anchor.insertAdjacentElement("afterend", panel);
  engine.configure(state);
  apply();
  return { element: panel, refresh(value) { state = engine.configure(normalizeSoundPrefs(value)); apply(); } };
}
