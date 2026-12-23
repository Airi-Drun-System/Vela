// Render every original motif through Chromium's actual Web Audio DSP offline.
// No microphone, no speaker output, no network, no Firebase or user account.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

app.setName("Vela Offline Audio Test");
app.setPath("userData",path.join(app.getPath("appData"),"Vela Offline Audio Test"));
app.setPath("sessionData",app.getPath("userData"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, skipTaskbar: true,
    webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true } });
  try {
    win.webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_, cb) => cb({ cancel: true }));
    await win.loadURL("about:blank");
    const source = fs.readFileSync(path.join(__dirname, "..", "src", "sound.js"), "utf8");
    const uri = "data:text/javascript;charset=utf-8," + encodeURIComponent(source);
    const result = await win.webContents.executeJavaScript("(" + (async function (sourceUrl) {
      const m = await import(sourceUrl);
      async function render(name, volume = 68) {
        const rate = 24000, len = 24000;
        const base = new OfflineAudioContext(1, len, rate);
        const engine = m.createSoundEngine({
          contextFactory: () => ({
            state: "running",
            get currentTime() { return base.currentTime; },
            destination: base.destination,
            createGain: () => base.createGain(),
            createOscillator: () => base.createOscillator()
          })
        });
        engine.configure({ ui: true, volume });
        await engine.unlock();
        const played = engine.play(name);
        const data = (await base.startRendering()).getChannelData(0);
        let peak = 0, sum = 0, finite = true, tailPeak = 0, checksum = 2166136261;
        for (let i = 0; i < data.length; i++) {
          const v = data[i];
          finite = finite && Number.isFinite(v);
          peak = Math.max(peak, Math.abs(v)); sum += v*v;
          if(i > len - 1200) tailPeak = Math.max(tailPeak, Math.abs(v));
          checksum = Math.imul(checksum ^ (Math.round(v*32767) & 65535), 16777619);
        }
        engine.reset();
        return { name, played, peak, rms: Math.sqrt(sum / len), finite, tailPeak, checksum };
      }
      const rows = [];
      for (const name of Object.keys(m.SOUND_VOICES)) rows.push(await render(name));
      const half = await render("recv", 50), full = await render("recv", 100), disabled = await render("recv", 0);
      return { rows, half, full, disabled };
    }).toString() + ")(" + JSON.stringify(uri) + ")");
    assert.equal(result.rows.length, 12);
    for (const r of result.rows) {
      assert.equal(r.played, true, r.name);
      assert.equal(r.finite, true, r.name);
      assert.ok(r.peak > .004 && r.peak < .4, r.name + " peak " + r.peak);
      assert.ok(r.rms > .0003, r.name + " rms " + r.rms);
      assert.ok(r.tailPeak < .00002, r.name + " silent tail " + r.tailPeak);
    }
    assert.equal(new Set(result.rows.map(r => r.checksum)).size, result.rows.length, "distinct sounds");
    assert.ok(Math.abs(result.half.peak/result.full.peak - .5) < .01, "volume gain");
    assert.equal(result.disabled.played, false);
    assert.equal(result.disabled.peak, 0);
    console.log(JSON.stringify(result, null, 2));
    console.log("Vela real Chromium offline DSP verified 12/12 sounds.");
    win.destroy(); app.exit(0);
  } catch (e) {
    console.error(e);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
}, err => {console.error(err); app.exit(1);});
