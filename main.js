"use strict";
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, ipcMain, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");
const packageInfo = require("./package.json");
const PREVIEW = packageInfo.velaPreview === true || process.argv.includes("--vela-preview");
const LIVE_TEST = !PREVIEW && (packageInfo.velaLiveTest === true || process.argv.includes("--vela-live-test"));
const SMOKE = PREVIEW && process.argv.includes("--vela-smoke");
const GATE_SMOKE = LIVE_TEST && process.argv.includes("--vela-gate-smoke");
const ISOLATED = PREVIEW || LIVE_TEST;
let liveConsent=false;
if (ISOLATED) {
  app.setName(PREVIEW?"Vela 03 Preview":"Vela 03 Live Test");
  app.setPath("userData",path.join(app.getPath("appData"),SMOKE?"Vela 03 Smoke":GATE_SMOKE?"Vela 03 Gate Smoke":PREVIEW?"Vela 03 Preview":"Vela 03 Live Test"));
  app.setPath("sessionData",app.getPath("userData"));
}
if (!app.requestSingleInstanceLock()) app.quit();
if (process.platform === "win32") app.setAppUserModelId(PREVIEW ? "com.vegasdev.vela.preview03" : LIVE_TEST ? "com.vegasdev.vela.livetest03" : "com.vegasdev.vela");
let blockedRequests = 0;
let win = null, tray = null, quitting = false;
function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    show: !(SMOKE||GATE_SMOKE),
    height: 760,
    minWidth: 380,
    minHeight: 500,
    backgroundColor: "#0b0c10",
    title: PREVIEW ? "Vela 0.3 · локальный предпросмотр" : LIVE_TEST ? "Vela 0.3 · тест на рабочем сервере" : "Vela",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#00000000", symbolColor: "#d8d8de", height: 36 },
    webPreferences: { offscreen: SMOKE||GATE_SMOKE, contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.js"), additionalArguments: ["--vela-v=" + app.getVersion(), ...(PREVIEW ? ["--vela-preview-renderer"] : LIVE_TEST ? ["--vela-live-renderer"] : [])], v8CacheOptions: "bypassHeatCheckAndEagerCompile", spellcheck: false, backgroundThrottling: false }
  });
  if (ISOLATED) {
    // Offline preview never sends traffic. Live test requires explicit renderer consent first.
    win.webContents.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]}, (_req, cb)=>{
      const blocked=PREVIEW||!liveConsent; if(blocked)blockedRequests++; cb({cancel:blocked});
    });
  }
  if(LIVE_TEST)ipcMain.handle("vela-live-consent",e=>{
    if(GATE_SMOKE || e.sender!==win.webContents)return false;
    liveConsent=true;return true;
  });
  win.loadFile(path.join(__dirname, "src", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!PREVIEW && (!LIVE_TEST||liveConsent) && /^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, p, cb) => cb(PREVIEW || (LIVE_TEST&&!liveConsent) ? p==="clipboard-sanitized-write" : ["media", "notifications", "clipboard-sanitized-write", "display-capture"].includes(p)));
  win.webContents.session.setDisplayMediaRequestHandler((_req, cb) => {
    if (PREVIEW || (LIVE_TEST&&!liveConsent)) return cb({});
    desktopCapturer.getSources({ types: ["screen"] }).then((s) => cb(s.length ? { video: s[0], audio: process.platform === "win32" ? "loopback" : undefined } : {}), () => cb({}));
  }, { useSystemPicker: true });
  win.on("close", (e) => {
    if (!quitting && !ISOLATED) {
      e.preventDefault();
      win.hide();
    }
  });
  if (SMOKE) win.webContents.once("did-finish-load", smokeTest);
  if (GATE_SMOKE) win.webContents.once("did-finish-load", gateSmokeTest);
  if (ISOLATED) win.on("closed", ()=>{if(!SMOKE&&!GATE_SMOKE)app.quit();});
}
function makeTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "build", "icon.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("Vela");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Открыть Vela", click: () => {
      win.show();
      win.focus();
    } },
    { type: "separator" },
    { label: "Выйти из Vela", click: () => {
      quitting = true;
      app.quit();
    } }
  ]));
  tray.on("click", () => {
    win.show();
    win.focus();
  });
}
function updates() {
  if (ISOLATED || !app.isPackaged) return;
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.autoInstallOnAppQuit = true;
    const tell = (o) => win && win.webContents.send("upd", o);
    autoUpdater.on("update-available", (i) => tell({ s: "load", v: i.version, p: 0 }));
    autoUpdater.on("download-progress", (p) => tell({ s: "load", p: Math.round(p.percent) }));
    autoUpdater.on("update-downloaded", (i) => tell({ s: "ready", v: i.version }));
    autoUpdater.on("update-not-available", () => tell({ s: "none" }));
    autoUpdater.on("error", () => tell({ s: "err" }));
    ipcMain.on("upd-restart", () => { quitting = true; autoUpdater.quitAndInstall(); });
    ipcMain.on("upd-check", () => check());
    const check = () => autoUpdater.checkForUpdates().catch(() => {
    });
    setTimeout(check, 5e3);
    setInterval(check, 2 * 60 * 60 * 1e3);
  } catch {
  }
}
app.on("second-instance", () => {
  if (win) {
    win.show();
    win.focus();
  }
});
app.on("before-quit", () => {
  quitting = true;
});
app.whenReady().then(() => {
  createWindow();
  if(!ISOLATED) { makeTray(); updates(); }
});

// Hidden, mock-only integration test. No external network or user files.
async function smokeTest() {
  let result={success:false};
  const diagnosticsDir = app.isPackaged ? path.join(app.getPath("userData"),"diagnostics") : path.join(__dirname,"dist");
  try {
    const test=await win.webContents.executeJavaScript(`(async ()=>{
      const $=id=>document.getElementById(id), assert=(condition,message)=>{if(!condition)throw Error(message);};
      const input=(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));};
      const rows=()=>[...$("chats").querySelectorAll(".ci")].map(e=>e.textContent);
      assert(window.velaPC.preview && !$("app").hidden,"offline fixture boot");
      assert($("msgs").querySelectorAll(".m").length>=6,"fixture messages");
      $("chatFind").click(); input($("chatFindInput"),"черновики");
      assert($("chatFindCount").textContent.includes("/ 1"),"loaded-message search");
      $("chatFindClose").click(); $("chatFilters").querySelector('[data-filter="groups"]').click();
      assert(rows().length===2 && rows().some(x=>x.includes("Команда Vela")),"group filter");
      $("chatFilters").querySelector('[data-filter="all"]').click();
      input($("txt"),"smoke draft");
      const first=[...$("chats").querySelectorAll(".ci")].find(e=>e.textContent.includes("Команда Vela"));first.click();
      assert(!$("txt").value,"chat scoped draft");
      const second=[...$("chats").querySelectorAll(".ci")].find(e=>e.textContent.includes("Лина"));second.click();
      assert($("txt").value==="smoke draft","restored draft");
      input($("txt"),"smoke message local");
      $("composer").requestSubmit();await new Promise(r=>setTimeout(r,200));
      assert($("msgs").textContent.includes("smoke message local"),"local send");
      assert(!$("txt").value,"composer cleared");
      $("setBtn").click(); $("settingsNav").querySelector('[data-panel="sound"]').click();
      assert(!$("setDlg").querySelector('.settingsPanel[data-panel="sound"]').hidden,"sound settings");
      assert($("settingsNav").querySelectorAll("[aria-pressed=true]").length===1 && $("sound-volume").type==="range","actual sound settings");
      $("sound-volume").value="42"; $("sound-volume").dispatchEvent(new Event("input",{bubbles:true})); assert(JSON.parse(localStorage.getItem("vela.soundPrefs")).volume===42,"sound volume persists");
      $("settingsNav").querySelector('[data-panel="privacy"]').click();
      assert(!$("sWhere").checked,"location off");
      $("setX").click();
      const nav=view=>$("workspaceNav").querySelector('[data-view="'+view+'"]').click();
      nav("people");assert(!$("workspacePanel").hidden && $("workspaceList").querySelectorAll(".workspaceRow").length===3,"people view");
      input($("q"),"мика");assert($("workspaceList").querySelectorAll(".workspaceRow").length===1,"people search");
      nav("voice");assert($("workspaceList").querySelectorAll(".workspaceRow").length===1&&$("workspaceList").textContent.includes("Команда Vela"),"voice directory");
      nav("chats");assert(!$("chats").hidden && $("workspaceNav").querySelectorAll("[aria-pressed=true]").length===1,"chat navigation");
      $("chatTools").click();const tool=k=>$("chatToolsNav").querySelector('[data-tool="'+k+'"]').click();
      tool("media");assert($("chatToolsContent").querySelectorAll(".sharedTile").length===1&&$("chatToolsContent").querySelector("img").src.startsWith("data:image/"),"loaded photos");
      tool("files");assert($("chatToolsContent").textContent.includes("Vela-brief.pdf"),"loaded files");
      tool("links");assert($("chatToolsContent").textContent.includes("example.com"),"loaded links");
      $("chatToolsX").click();
      const target=$("msgs").querySelector('[data-id="p5"]');
      target.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}));
      const save=[...$("menu").querySelectorAll("button")].find(b=>b.textContent==="В закладки"||b.textContent==="Убрать из закладок");
      assert(!!save,"bookmark action visible");if(save.textContent==="Убрать из закладок"){save.click();$("msgs").querySelector('[data-id="p5"]').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}));}
      [...$("menu").querySelectorAll("button")].find(b=>b.textContent==="В закладки").click();
      assert($("msgs").querySelector('[data-id="p5"] .bookmarkMark'),"bookmark marker");
      $("chatTools").click();tool("bookmarks");
      assert($("chatToolsContent").querySelector(".sharedRow")&&$("chatToolsContent").textContent.includes("фильтры чатов"),"bookmark list and scope");
      [...$("chatToolsContent").querySelectorAll("button")].find(b=>b.textContent==="Перейти").click();
      assert($("chatToolsSheet").hidden && $("msgs").querySelector('[data-id="p5"]').classList.contains("flash"),"bookmark jump");
      $("chatTools").click();tool("bookmarks");[...$("chatToolsContent").querySelectorAll("button")].find(b=>b.textContent==="Убрать").click();assert(!$("msgs").querySelector('[data-id="p5"] .bookmarkMark'),"remove bookmark");
      $("chatToolsX").click();
      await new Promise(r=>setTimeout(r,1500));
      assert($("msgs").querySelector(".m .bub").getBoundingClientRect().height>0,"chat layout painted");
      const debug=[".m",".bub",".ci"].map(sel=>{const el=document.querySelector(sel),c=getComputedStyle(el),r=el.getBoundingClientRect();return {sel,opacity:c.opacity,display:c.display,visibility:c.visibility,transform:c.transform,animationName:c.animationName,animationDuration:c.animationDuration,rect:{x:r.x,y:r.y,w:r.width,h:r.height}};});return {checks:25,offline:true,chatFilter:rows().length,debug};
    })()`,true);
    if(blockedRequests) throw Error("Unexpected external network attempt: "+blockedRequests);
    result={success:true, ...test, blockedRequests};
    const shot=await win.webContents.capturePage();
    fs.mkdirSync(diagnosticsDir,{recursive:true});
    fs.writeFileSync(path.join(diagnosticsDir,"preview-smoke.png"),shot.toPNG());
    await win.webContents.executeJavaScript('document.getElementById("setBtn").click();document.querySelector(`#settingsNav [data-panel="sound"]`).click();');
    await new Promise(r=>setTimeout(r,1000));
    fs.writeFileSync(path.join(diagnosticsDir,"preview-sound.png"),(await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.getElementById("setX").click();document.querySelector(`#workspaceNav [data-view="people"]`).click();');
    await new Promise(r=>setTimeout(r,500));
    fs.writeFileSync(path.join(diagnosticsDir,"preview-people03.png"),(await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.querySelector(`#workspaceNav [data-view="chats"]`).click();document.getElementById("chatTools").click();document.querySelector(`#chatToolsNav [data-tool="media"]`).click();');
    await new Promise(r=>setTimeout(r,500));
    fs.writeFileSync(path.join(diagnosticsDir,"preview-media03.png"),(await win.webContents.capturePage()).toPNG());
  } catch(e){result={success:false,error:String(e.message),blockedRequests};}
  fs.mkdirSync(diagnosticsDir,{recursive:true});
  fs.writeFileSync(path.join(diagnosticsDir,"preview-smoke.json"),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
  quitting=true; app.exit(result.success?0:1);
}

async function gateSmokeTest(){
  let result={success:false};
  try {
    const state=await win.webContents.executeJavaScript(`({
      liveTest:window.velaPC.liveTest===true,
      consentShown:!document.getElementById("liveConsent").hidden,
      authHidden:document.getElementById("auth").hidden,
      appHidden:document.getElementById("app").hidden
    })`);
    result={success:Object.values(state).every(Boolean)&&!liveConsent&&!blockedRequests,...state,blockedRequests};
  }catch(e){result={success:false,error:String(e.message),blockedRequests};}
  const dir=app.isPackaged?path.join(app.getPath("userData"),"diagnostics"):path.join(__dirname,"dist");
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"live-gate-smoke.json"),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));quitting=true;app.exit(result.success?0:1);
}
