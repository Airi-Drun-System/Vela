/**
 * Render the same original sound motifs into compact PCM files for native Android
 * notification channels, which cannot use a live AudioContext in the background.
 * Deterministic, no external samples. Run: node test/generate-sounds.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOUND_VOICES } from "../src/sound.js";
const output = fileURLToPath(new URL("../mobile/android/sounds/", import.meta.url));
const sampleRate = 24000;
const TAU = 2 * Math.PI;
export function renderTone(name, rate = sampleRate) {
  const voices = SOUND_VOICES[name];
  if (!voices) throw new Error("Unknown sound motif");
  const length = Math.ceil((Math.max(...voices.map(([offset, duration]) => offset + duration)) + .045) * rate);
  const x = new Float64Array(length);
  for (const [offset, dur, f0, f1, amp, shape, attack, hold] of voices) {
    const start = Math.round(offset * rate), count = Math.ceil(dur * rate);
    let phase = 0;
    const sustainT = Math.max(attack * 1.15, dur * hold);
    const decayEnd = dur - .004;
    for (let i = 0; i < count && start + i < length; i++) {
      const t = i / rate;
      const frequency = f0 * Math.pow(f1 / f0, t / dur);
      phase += frequency * TAU / rate;
      let gain = 0;
      if (t < attack) gain = amp * t / attack;
      else if (t < sustainT) gain = amp * Math.pow(.76, (t - attack) / (sustainT - attack));
      else if (t < decayEnd) gain = amp * .76 * Math.pow(.0001 / (amp * .76), (t - sustainT) / (decayEnd - sustainT));
      else gain = .0001 * Math.max(0, (dur - t) / .004);
      let tone = Math.sin(phase);
      if (shape === "triangle") tone = 2 / Math.PI * Math.asin(tone);
      x[start + i] += gain * tone;
    }
  }
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  if (peak < .005) throw new Error("Unexpected empty audio");
  const normal = .40 / peak; // -8 dBFS peak; system volume remains user-controlled.
  const b = Buffer.alloc(44 + 2 * x.length);
  b.write("RIFF", 0); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  let rms = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] * normal; rms += v*v;
    b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i*2);
  }
  return { buffer: b, duration: x.length / rate, peak: .40, rms: Math.sqrt(rms/x.length) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(output, { recursive: true });
  for (const [motif, name] of [["notify", "vela_receive.wav"], ["mention", "vela_mention.wav"], ["ringIn", "vela_call.wav"]]) {
    const r = renderTone(motif);
    const p = path.join(output, name);
    fs.writeFileSync(p, r.buffer);
    console.log(name + ": " + r.duration.toFixed(3) + " s, " + r.buffer.length + " bytes, peak " + r.peak + ", RMS " + r.rms.toFixed(4));
  }
}
