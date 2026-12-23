import assert from "node:assert/strict";
import {
  SOUND_DEFAULTS, SOUND_VOICES, SOUND_CHANNELS, normalizeSoundPrefs,
  soundAllowed, isMention, messageSoundKind, createSoundEngine,
  installSoundUnlock, createNativeSoundNotifier
} from "../src/sound.js";

let checks = 0;
const equal = (...args) => { checks++; assert.equal(...args); };
const same = (...args) => { checks++; assert.deepEqual(...args); };
const ok = (...args) => { checks++; assert.ok(...args); };

class Param {
  constructor() { this.events = []; }
  add(kind, ...p) {
    ok(p.every(Number.isFinite), "numeric param");
    this.events.push([kind, ...p]);
  }
  setValueAtTime(...p) { this.add("set", ...p); }
  exponentialRampToValueAtTime(...p) { this.add("exp", ...p); }
  linearRampToValueAtTime(...p) { this.add("linear", ...p); }
  setTargetAtTime(...p) { this.add("target", ...p); }
  cancelScheduledValues(...p) { this.add("cancel", ...p); }
}
class Audio {
  constructor(state = "suspended") {
    this.state = state;
    this.currentTime = 1;
    this.destination = {};
    this.gains = [];
    this.oscs = [];
    this.resumeCalls = 0;
    this.closeCalls = 0;
  }
  createGain() {
    const node = { gain: new Param(), connect() {}, disconnect() { this.disconnected = true; } };
    this.gains.push(node);
    return node;
  }
  createOscillator() {
    const osc = {
      frequency: new Param(),
      connect() {}, disconnect() { this.disconnected = true; },
      start(t) { this.startT = t; },
      stop(t) { this.stopT = t; },
      ended() { this.onended?.(); }
    };
    this.oscs.push(osc);
    return osc;
  }
  async resume() { this.resumeCalls++; this.state = "running"; }
  async close() { this.closeCalls++; this.state = "closed"; }
}
class Timers {
  constructor() { this.map = new Map(); this.id = 0; }
  setInterval(fn, wait) { this.map.set(++this.id, { fn, wait }); return this.id; }
  clearInterval(id) { this.map.delete(id); }
  tick() { for (const value of this.map.values()) value.fn(); }
}
const make = () => {
  let ts = 10000;
  let factories = 0;
  const c = new Audio(), timers = new Timers();
  const s = createSoundEngine({ contextFactory: () => (++factories, c), now: () => ts, timers });
  return { c, timers, s, advance(ms = 500) { ts += ms; }, count: () => factories };
};

// Saved legacy prefs and hostile/corrupt storage.
same(normalizeSoundPrefs(null), SOUND_DEFAULTS);
equal(normalizeSoundPrefs(null, false).enabled, false);
same(normalizeSoundPrefs({ volume: 100.7, ui: true, unknown: 9 }), { ...SOUND_DEFAULTS, volume: 100, ui: true });
equal(normalizeSoundPrefs({ volume: -44 }).volume, 0);
equal(normalizeSoundPrefs({ volume: "55", enabled: 1 }).volume, 68);
equal(normalizeSoundPrefs({ volume: NaN }).volume, 68);
equal(normalizeSoundPrefs([]).enabled, true);
equal(normalizeSoundPrefs({ enabled: true }, false).enabled, true);

const u = { uid: "me", username: "vegas_dev" };
equal(isMention("Hey @VEGAS_DEV!", u.username), true);
equal(isMention("(@vegas_dev),", u.username), true);
equal(isMention("@vegas_dev", "@vegas_dev"), true);
equal(isMention("mail@vegas_dev.com", u.username), false);
equal(isMention("д@vegas_dev", u.username), false);
equal(isMention("@vegas_devд", u.username), false);
equal(isMention("@vegas_dev2", u.username), false);
equal(isMention("@@vegas_dev", u.username), false);
equal(isMention("vegas_dev", u.username), false);
equal(isMention("@a", "a"), false);
equal(messageSoundKind({ text: "hello" }, u), "recv");
equal(messageSoundKind({ text: "hello" }, u, true), "notify");
equal(messageSoundKind({ text: "hi @vegas_dev!" }, u, true), "mention");
equal(messageSoundKind({ text: "reply", reply: { uid: "me" } }, u), "mention");
equal(messageSoundKind({ text: "reply", reply: { uid: "else" } }, u), "recv");

equal(soundAllowed(SOUND_DEFAULTS, "click"), false);
equal(soundAllowed(SOUND_DEFAULTS, "recv", { muted: true }), false);
equal(soundAllowed(SOUND_DEFAULTS, "notify", { dnd: true }), false);
equal(soundAllowed(SOUND_DEFAULTS, "mention", { own: true }), false);
equal(soundAllowed(SOUND_DEFAULTS, "recv", { historical: true }), false);
equal(soundAllowed({ ...SOUND_DEFAULTS, background: false }, "notify", { background: true }), false);
equal(soundAllowed({ ...SOUND_DEFAULTS, background: false }, "recv", { background: false }), true);
equal(soundAllowed(SOUND_DEFAULTS, "ringOut", { background: true }), true);
equal(soundAllowed(SOUND_DEFAULTS, "send", { background: true }), false);
equal(soundAllowed(SOUND_DEFAULTS, "__proto__"), false);
equal(soundAllowed({ ...SOUND_DEFAULTS, volume: 0 }, "ringIn"), false);

// Every voice is bounded in time, amplitude, frequency and valid envelope.
for (const [name, notes] of Object.entries(SOUND_VOICES)) {
  let sum = 0;
  for (const [offset, duration, a, b, amp, shape, attack, hold] of notes) {
    ok(offset >= 0 && offset + duration <= .85, name + " duration");
    ok(a >= 300 && b >= 300 && a <= 1600 && b <= 1600, name + " frequency");
    ok(amp > 0 && amp <= .15, name + " amplitude");
    ok(attack > 0 && Math.max(attack * 1.15, duration * hold) < duration - .004, name + " envelope");
    ok(["sine", "triangle"].includes(shape), name + " shape");
    sum += amp;
  }
  ok(sum <= .52, name + " sum upper bound");
}
equal(Object.keys(SOUND_VOICES).length, 12);

// Autoplay suppression, once-per-id and common limiter for message variants.
{
  const { c, s, count, advance } = make();
  equal(s.dispatch("notify", { id: "old" }), "unavailable");
  equal(count(), 0, "no audio creation without user gesture");
  equal(await s.unlock(), true);
  equal(count(), 1);
  equal(c.resumeCalls, 1);
  equal(s.dispatch("recv", { id: "old" }), "duplicate");
  advance();
  equal(s.dispatch("recv", { id: "m1" }), "played");
  equal(c.oscs.length, SOUND_VOICES.recv.length);
  for (const o of c.oscs) ok(o.startT < o.stopT);
  equal(s.dispatch("mention", { id: "m2" }), "limited");
  advance();
  equal(s.dispatch("mention", { id: "m2" }), "duplicate");
  equal(s.dispatch("mention", { id: "m3" }), "played");
  equal(s.dispatch("recv", { id: "muted", muted: true }), "blocked");
  advance();
  equal(s.dispatch("notify", { id: "muted" }), "duplicate");
  s.configure({ enabled: false });
  ok(c.oscs.every(o => o.disconnected), "master off immediately cancels active voice nodes");
  equal(s.play("send"), false);
  equal(await s.preview("recv"), false);
  s.configure({ enabled: true, volume: 29 });
  equal(s.getSettings().volume, 29);
  const p = s.getSettings(); p.volume = 99;
  equal(s.getSettings().volume, 29, "getter clone");
  advance();
  equal(s.play("send", { id: "sent" }), true);
  s.reset();
  const oldCount = c.oscs.length;
  equal(s.play("send", { id: "sent" }), true, "reset clears history");
  ok(c.oscs.length > oldCount);
  s.dispose();
  equal(c.closeCalls, 1);
}

// Independent categories, background, safe preview, and ring lifetime.
{
  const { c, s, timers, advance, count } = make();
  equal(s.startRing(false, { background: true }), false, "suspended ring not audible");
  equal(count(), 0);
  equal(timers.map.size, 1);
  equal(await s.unlock(), true);
  equal(c.oscs.length, SOUND_VOICES.ringIn.length);
  advance(2400); timers.tick();
  equal(c.oscs.length, 2 * SOUND_VOICES.ringIn.length);
  s.stopRing();
  equal(timers.map.size, 0);
  ok(c.oscs.every(o => o.disconnected));
  s.configure({ calls: false });
  equal(s.startRing(true), false);
  equal(await s.preview("ringIn"), false);
  s.configure({ calls: true, receive: false, background: false });
  equal(s.dispatch("notify", { background: true }), "blocked");
  equal(s.dispatch("recv"), "blocked");
  equal(s.play("mention"), true, "mention toggle independent");
  equal(s.startRing(false, { background: true }), false);
  equal(s.startRing(true), true);
  advance(47000); timers.tick();
  equal(timers.map.size, 0, "ring automatically stops");
  s.configure({ ui: true, receive: true });
  equal(await s.preview("ringIn"), true);
  const voices = c.oscs.slice();
  equal(await s.preview("click"), true);
  ok(voices.slice(-SOUND_VOICES.ringIn.length).every(o => o.disconnected));
  s.dispose();
}

// Clean up ended voices so repeated normal messages don't accumulate.
{
  const { c, s, advance } = make();
  await s.unlock();
  for (let i = 0; i < 400; i++) {
    const idx = c.oscs.length;
    equal(s.play("recv", { id: String(i) }), true);
    for (const o of c.oscs.slice(idx)) o.ended();
    advance();
  }
  equal(s.play("notify", { id: "399" }), false, "cross-name duplicate");
  s.reset();
  equal(s.play("notify", { id: "399" }), true);
  s.dispose();
}

// User activation handler and fail-safe platform behavior.
{
  let requests = 0; const callbacks = new Map();
  const target = {
    addEventListener: (name, fn) => callbacks.set(name, fn),
    removeEventListener: (name) => callbacks.delete(name)
  };
  const dispose = installSoundUnlock(target, { unlock: () => { requests++; } });
  callbacks.get("pointerdown")({ type: "pointerdown", isTrusted: false });
  callbacks.get("keydown")({ type: "keydown", isTrusted: true, repeat: true });
  callbacks.get("keydown")({ type: "keydown", isTrusted: true, ctrlKey: true });
  equal(requests, 0);
  callbacks.get("pointerdown")({ type: "pointerdown", isTrusted: true });
  equal(requests, 1);
  dispose(); equal(callbacks.size, 0);
  const unsupported = createSoundEngine({ contextFactory: () => null });
  equal(await unsupported.unlock(), false);
  equal(unsupported.dispatch("notify"), "unavailable");
  unsupported.dispose();
}

// Quiet native channels must never route to system-default audible channel.
{
  const channels = [], notifications = [];
  const plugin = { createChannel: c => { channels.push(c); return Promise.resolve(); },
    schedule: n => { notifications.push(n.notifications[0]); return Promise.resolve(); } };
  const native = createNativeSoundNotifier(plugin);
  equal(await native.notify({ id: 1, title: "A", body: "B", audible: false }), true);
  same(channels.map(c => c.id), Object.values(SOUND_CHANNELS));
  equal(channels[0].sound, undefined);
  equal(channels[0].importance, 2);
  equal(notifications[0].channelId, SOUND_CHANNELS.quiet);
  equal(await native.notify({ id: 2, title: "M", body: "B", kind: "mention", audible: true }), true);
  equal(notifications[1].channelId, SOUND_CHANNELS.mention);
  equal(await native.notify({ id: 3, title: "C", body: "B", kind: "ringIn", audible: true }), true);
  equal(notifications[2].channelId, SOUND_CHANNELS.call);
  equal(channels.length, 4);
  const disabled = createNativeSoundNotifier({
    createChannel: () => Promise.reject(Error("unsupported")),
    schedule: () => { throw Error("never schedule"); }
  });
  equal(await disabled.notify({ id: 1, title: "A", body: "B", audible: false }), false);
}
console.log("Vela sound policy and synthesis scheduling passed: " + checks + " assertions");
