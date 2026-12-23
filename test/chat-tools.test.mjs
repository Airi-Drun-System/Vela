import assert from "node:assert/strict";
import { MAX_BOOKMARKS, SHARED_FILTERS, safeHttpUrl, extractSharedLinks,
  classifySharedMessages, partitionBookmarkedMessages, createBookmarkStore } from "../src/chat-tools.js";
let checks = 0;
function eq(...args) { checks++; assert.equal(...args); }
function same(...args) { checks++; assert.deepEqual(...args); }
function ok(...args) { checks++; assert.ok(...args); }
same(SHARED_FILTERS, ["all", "media", "files", "links", "voice"]);
same(safeHttpUrl("HTTPS://Example.COM/a?q=1&lang=ru#x"), {
  href: "https://example.com/a?q=1&lang=ru#x", hostname: "example.com"
});
same(safeHttpUrl("http://example.com:8080"), {href:"http://example.com:8080/",hostname:"example.com"});
same(safeHttpUrl("https://пример.рф/страница"), {
  href: "https://xn--e1afmkfd.xn--p1ai/%D1%81%D1%82%D1%80%D0%B0%D0%BD%D0%B8%D1%86%D0%B0",
  hostname: "xn--e1afmkfd.xn--p1ai"
});
same(safeHttpUrl("https://[2001:db8::1]:8443/a"), {
  href: "https://[2001:db8::1]:8443/a", hostname: "[2001:db8::1]"
});
for (const invalid of [
  null,false,4,{},"","https://","https:///example.com","https:example.com",
  "http://?evil","http://#evil","//evil.example","javascript:alert(1)","file:///a",
  "data:text/html,<script>alert(1)</script>","mailto:hello@world.test","ftp://example.com",
  "https://safe.example@evil.example","https://safe.example:password@evil.example",
  "https://@evil.example","https://safe.example\\@evil.example","https://ex\u200bample.com",
  "https://exa\u202emple.com","https://example.com/\nfoo","https://exa\u0000mple.com",
  " https://example.com","https://example.com ","https://example.com/\"onerror",
  "https://example.com/\x60tag\x60","http://example.com:99999","http://-bad.example",
  "http://bad..example","http://example.com(a)","http://bad-.example",
  "https://example.com/" + "a".repeat(2100)
]) eq(safeHttpUrl(invalid),null,String(invalid).slice(0,70));
same(extractSharedLinks("Привет! (https://example.com/path_(hello)). <http://EXAMPLE.ORG> и https://example.com/path_(hello)!"), [
  {href:"https://example.com/path_(hello)",hostname:"example.com"},{href:"http://example.org/",hostname:"example.org"}
]);
same(extractSharedLinks("Text \x60https://example.org/a?b=1&c=2\x60 [source](https://example.com/path)."), [
  {href:"https://example.org/a?b=1&c=2",hostname:"example.org"},{href:"https://example.com/path",hostname:"example.com"}
]);
same(extractSharedLinks("file:///c:/x data:foo javascript:https://evil.example user@https://evil.example https://safe.example@evil.example https://foo\u200bbar.example"),[]);
same(extractSharedLinks("«https://example.com/путь» и “http://example.org”."),[{href:"https://example.com/%D0%BF%D1%83%D1%82%D1%8C",hostname:"example.com"},{href:"http://example.org/",hostname:"example.org"}]);
eq(safeHttpUrl("https://example%2Ecom"),null);
same(extractSharedLinks(null),[]);
same(extractSharedLinks(["https://example.com"]),[]);
eq(extractSharedLinks(Array.from({length:60},(_,i)=>"https://example.com/u"+i).join(" ")).length,32);
same(extractSharedLinks("https://example.com/"+"x".repeat(3000)),[]);
same(extractSharedLinks("https://example.com https://example.com/"),[{href:"https://example.com/",hostname:"example.com"}]);

const stamp={toMillis:()=>{throw Error("classification must not need timestamps")}};
const messages=[
 {id:"p1",text:"just text",ts:stamp},
 {id:"p2",img:"data:image/png;base64,LONG_PAYLOAD",text:"https://docs.example.com",ts:stamp},
 {id:"p3",circle:{id:"vid-a",poster:"large-poster",dur:5},uid:"a",ts:stamp},
 {id:"p4",voice:"data:audio/ogg;base64,LONG_AUDIO",text:""},
 {id:"p5",file:{id:"f-1",name:"Документ.txt",size:150,type:"text/plain"}},
 {id:"p6",img:"x",voice:"y",circle:{id:"vid-b"},file:{id:"f-2",name:"x"},text:"https://x.example/page"},
 {id:"p7",img:"",voice:"  ",circle:{id:"bad/id"},file:{},text:"javascript:alert(1)"},
 null,undefined,{id:"bad/id",img:"x"},{img:"x"},{id:"p2",img:"duplicate"}
];
const all=classifySharedMessages(messages);
same(all.map(row=>[row.id,row.kind]),[
 ["p2","photo"],["p2","link"],["p3","video"],["p4","voice"],["p5","file"],
 ["p6","photo"],["p6","video"],["p6","voice"],["p6","file"],["p6","link"]
]);
same(classifySharedMessages(messages,"media").map(row=>row.id+":"+row.kind),["p2:photo","p3:video","p6:photo","p6:video"]);
same(classifySharedMessages(messages,"files"),[{id:"p5",kind:"file"},{id:"p6",kind:"file"}]);
same(classifySharedMessages(messages,"voice"),[{id:"p4",kind:"voice"},{id:"p6",kind:"voice"}]);
same(classifySharedMessages(messages,"photo"),[{id:"p2",kind:"photo"},{id:"p6",kind:"photo"}]);
same(classifySharedMessages(messages,"video"),[{id:"p3",kind:"video"},{id:"p6",kind:"video"}]);
same(classifySharedMessages(messages,"links"),[
 {id:"p2",kind:"link",links:[{href:"https://docs.example.com/",hostname:"docs.example.com"}]},
 {id:"p6",kind:"link",links:[{href:"https://x.example/page",hostname:"x.example"}]}
]);
same(classifySharedMessages(messages,"link"),classifySharedMessages(messages,"links"));
same(classifySharedMessages(messages,"file"),classifySharedMessages(messages,"files"));
same(classifySharedMessages(messages,"__proto__"),[]);
same(classifySharedMessages(null),[]);
ok(!JSON.stringify(all).includes("PAYLOAD")&&!JSON.stringify(all).includes("poster")&&!JSON.stringify(all).includes("Документ"));
same(partitionBookmarkedMessages(messages,["p6","missing","p2","p6",null,"bad/id"]),{loadedIds:["p6","p2"],unloadedIds:["missing"]});
same(partitionBookmarkedMessages(null,["p1"]),{loadedIds:[],unloadedIds:["p1"]});
same(partitionBookmarkedMessages(messages,null),{loadedIds:[],unloadedIds:[]});

class Storage {
  constructor(){this.data=new Map();this.failRead=false;this.failWrite=false;this.ignore=false}
  getItem(k){if(this.failRead)throw Error("unavailable");return this.data.get(k)??null}
  setItem(k,v){if(this.failWrite)throw Error("quota");if(!this.ignore)this.data.set(k,v)}
  removeItem(k){if(this.failWrite)throw Error("quota");if(!this.ignore)this.data.delete(k)}
}
const storage=new Storage(),bookmarks=createBookmarkStore(storage);
same(bookmarks.list("a"),[]);
same(bookmarks.get("a","c1"),[]);
eq(bookmarks.has("a","c1","p1"),false);
same(bookmarks.toggle("a","c1","p1"),{ok:true,saved:true});
same(bookmarks.set("a","c2","p1"),{ok:true,saved:true});
same(bookmarks.set("a","c1","p2"),{ok:true,saved:true});
same(bookmarks.set("a","c1","p1"),{ok:true,saved:true});
same(bookmarks.list("a"),[{chatId:"c1",messageId:"p2"},{chatId:"c2",messageId:"p1"},{chatId:"c1",messageId:"p1"}]);
same(bookmarks.get("a","c1"),["p2","p1"]);
eq(bookmarks.has("a","c2","p1"),true);
same(bookmarks.toggle("b","c1","p1"),{ok:true,saved:true});
same(bookmarks.get("b","c1"),["p1"]);
same(bookmarks.get("a","c1"),["p2","p1"]);
eq(storage.data.size,2);
same(JSON.parse(storage.getItem("vela.bookmarks.v1.a")),[["c1","p2"],["c2","p1"],["c1","p1"]]);
const copied=bookmarks.list("a"); copied[0].chatId="other";
same(bookmarks.get("a","c1"),["p2","p1"]);
same(bookmarks.toggle("a","c1","p1"),{ok:true,saved:false});
same(bookmarks.get("a","c1"),["p2"]);
eq(bookmarks.clear("a","c2"),true);
same(bookmarks.list("a"),[{chatId:"c1",messageId:"p2"}]);
eq(bookmarks.clear("a"),true);
same(bookmarks.list("a"),[]);
same(bookmarks.get("b","c1"),["p1"],"account isolation after clear");
eq(storage.getItem("vela.bookmarks.v1.b")!==null,true);
for(const id of ["",null,undefined,12,[],{},"bad/id","bad\\id","\u0000x","\u200bx",".","..","__proto__"," x","x ","\uD800","a".repeat(301)]){
 eq(bookmarks.toggle(id,"c","p").ok,false);
 eq(bookmarks.toggle("a",id,"p").ok,false);
 eq(bookmarks.toggle("a","c",id).ok,false);
}
same(bookmarks.set("a","c","p",1),{ok:false,saved:false,reason:"invalid"});
same(bookmarks.get("a",null),[]);
eq(bookmarks.clear("b",null),false);
same(bookmarks.get("b","c1"),["p1"]);
same(bookmarks.toggle("пользователь","чат","😀"),{ok:true,saved:true});
same(bookmarks.list("пользователь"),[{chatId:"чат",messageId:"😀"}]);
eq(bookmarks.has("a","чат","😀"),false);

const badStorage=new Storage(),broken=createBookmarkStore(badStorage);
badStorage.setItem("vela.bookmarks.v1.a","not json");
same(broken.list("a"),[]);
same(broken.toggle("a","c","p"),{ok:false,saved:false,reason:"corrupt"});
eq(badStorage.getItem("vela.bookmarks.v1.a"),"not json","never overwrite corrupt storage");
eq(broken.clear("a"),true);
same(broken.toggle("a","c","p"),{ok:true,saved:true});
badStorage.setItem("vela.bookmarks.v1.a",JSON.stringify([
 ["c","p"],["c","p"],["d","p"],[null,"q"],["c","bad/id"],["c","q","message body"],{chatId:"c",messageId:"z"}
]));
same(broken.list("a"),[{chatId:"c",messageId:"p"},{chatId:"d",messageId:"p"}]);
same(broken.set("a","c","p",false),{ok:true,saved:false});
same(broken.list("a"),[{chatId:"d",messageId:"p"}]);
badStorage.failWrite=true;
same(broken.toggle("a","d","p"),{ok:false,saved:true,reason:"storage"});
same(broken.toggle("a","c","p"),{ok:false,saved:false,reason:"storage"});
eq(broken.clear("a"),false);
badStorage.failWrite=false; badStorage.ignore=true;
same(broken.toggle("a","d","p"),{ok:false,saved:true,reason:"storage"});
eq(broken.clear("a"),false);
badStorage.ignore=false;badStorage.failRead=true;
same(broken.list("a"),[]);
eq(broken.toggle("a","d","p").ok,false);
const missing=createBookmarkStore(null);
same(missing.list("a"),[]);
eq(missing.toggle("a","c","m").ok,false);
eq(missing.clear("a"),false);
const capStorage=new Storage(),cap=createBookmarkStore(capStorage);
for(let i=0;i<MAX_BOOKMARKS;i++)same(cap.set("cap","chat","p"+i),{ok:true,saved:true});
eq(cap.list("cap").length,MAX_BOOKMARKS);
same(cap.set("cap","chat","over"),{ok:false,saved:false,reason:"limit"});
eq(cap.has("cap","chat","p0"),true);
eq(cap.has("cap","chat","over"),false);
same(cap.set("cap","chat","p0",false),{ok:true,saved:false});
same(cap.set("cap","chat","over"),{ok:true,saved:true});
eq(cap.list("cap").length,MAX_BOOKMARKS);
same(cap.list("cap")[0],{chatId:"chat",messageId:"over"});
same(cap.toggle("another","chat","p0"),{ok:true,saved:true});
eq(cap.list("another").length,1);
console.log("Vela local shared-media, safe links and bookmarks passed: "+checks+" assertions");
