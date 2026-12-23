"use strict";
// Exercise production Vela routing against existing in-memory Firebase aliases.
// Runs only from the source checkout, separately from the offline preview profile.
const { app, BrowserWindow } = require("electron");
const path = require("path"), fs = require("fs"), esbuild = require("esbuild");
const root = path.resolve(__dirname, ".."), out = path.join(root, "dist", "production-fixture");
app.setName("Vela Production Fixture");
app.setPath("userData", path.join(app.getPath("appData"), "Vela Prod Fixture Test"));
app.setPath("sessionData", app.getPath("userData"));
let attempts=0;
async function run() {
  fs.mkdirSync(out,{recursive:true});
  esbuild.buildSync({
    absWorkingDir: root, entryPoints:["src/app.js"], bundle:true, format:"iife", target:"chrome110",
    outfile:path.join(out,"bundle.js"), logLevel:"warning",
    alias:{"firebase/app":"./test/fake/app.js","firebase/auth":"./test/fake/auth.js","firebase/firestore":"./test/fake/firestore.js"}
  });
  let html=fs.readFileSync(path.join(root,"src","index.html"),"utf8");
  html=html.replace("<head>","<head><base href='../../src/'>").replace('<script src="bundle.js"></script>', '<script src="../dist/production-fixture/bundle.js"></script><script src="../test/fake/seed.js"></script>');
  const file=path.join(out,"index.html"); fs.writeFileSync(file,html);
  const win=new BrowserWindow({show:false,width:1100,height:760,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,offscreen:true,backgroundThrottling:false,preload:path.join(root,"preload.js")}});
  win.webContents.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_r,cb)=>{attempts++;cb({cancel:true});});
  win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  await win.loadFile(file);
  await new Promise(r=>setTimeout(r,500));
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const $=id=>document.getElementById(id), assert=(b,m)=>{if(!b)throw Error(m);}, delay=ms=>new Promise(r=>setTimeout(r,ms));
    const rows=()=>[...$("chats").querySelectorAll(".ci")];
    assert(!window.velaPC.preview&&!$("app").hidden,"production auth path mock");
    assert(rows().length>=3,"mock Firestore chat listener");
    rows().find(b=>b.textContent.includes("Dark|Fum")).click();await delay(120);
    assert($("msgs").querySelectorAll(".m").length>=9,"mock message listener");
    $("chatFind").click();$("chatFindInput").value="стрим";$("chatFindInput").dispatchEvent(new Event("input",{bubbles:true}));
    assert($("chatFindCount").textContent.endsWith("/ 1"),"search real message path");
    $("chatFindClose").click(); $("txt").value="integration fixture send";$("txt").dispatchEvent(new Event("input",{bubbles:true}));$("composer").requestSubmit();await delay(200);
    assert([...window.__fs.store.values()].some(m=>m.text==="integration fixture send"&&m.uid==="me"),"mock backend post confirmed");
    assert($("msgs").textContent.includes("integration fixture send"),"message re-rendered after listener");
    $("setBtn").click(); $("settingsNav").querySelector('[data-panel="privacy"]').click();
    assert(!$("sWhere").checked,"IP location default off");$("setX").click();
    const nav=v=>$("workspaceNav").querySelector('[data-view="'+v+'"]').click();
    nav("people");assert($("workspaceList").querySelectorAll(".workspaceRow").length===3,"people use real loaded mock users");
    nav("voice");assert($("workspaceList").textContent.includes("Голда"),"voice use active authorized mock chat");
    nav("chats");$("chatTools").click();const tool=v=>$("chatToolsNav").querySelector('[data-tool="'+v+'"]').click();
    tool("files");assert($("chatToolsContent").textContent.includes("проект_финал_версия2.zip"),"files use loaded mock docs");
    tool("links");assert($("chatToolsContent").textContent.includes("github.com"),"links use loaded mock docs");
    $("chatToolsX").click();const target=$("msgs").querySelector('[data-id="m2"]');
    target.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}));
    let b=[...$("menu").querySelectorAll("button")].find(b=>b.textContent==="В закладки"||b.textContent==="Убрать из закладок");
    if(b.textContent==="Убрать из закладок"){b.click();$("msgs").querySelector('[data-id="m2"]').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}));b=[...$("menu").querySelectorAll("button")].find(b=>b.textContent==="В закладки");}
    b.click();assert($("msgs").querySelector('[data-id="m2"] .bookmarkMark'),"local bookmark in production render path");
    $("chatTools").click();tool("bookmarks");
    assert($("chatToolsContent").textContent.includes("github.com"),"bookmark derived from authorized loaded doc");
    [...$("chatToolsContent").querySelectorAll("button")].find(x=>x.textContent==="Перейти").click();assert($("chatToolsSheet").hidden,"bookmark navigate real chat");
    $("chatTools").click();tool("bookmarks");[...$("chatToolsContent").querySelectorAll("button")].find(x=>x.textContent==="Убрать").click();
    assert(!$("msgs").querySelector('[data-id="m2"] .bookmarkMark'),"bookmark remove");
    return {checks:15,networkAttempts:0};
  })()`,true);
  if(attempts) throw Error("Unexpected external requests: "+attempts);
  fs.writeFileSync(path.join(out,"result.json"),JSON.stringify({...result,success:true,networkAttempts:attempts},null,2));
  console.log(JSON.stringify({...result,success:true,networkAttempts:attempts}));
  app.exit(0);
}
app.whenReady().then(run).catch(e=>{console.error(e.message);app.exit(1);});
