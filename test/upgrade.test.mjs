import assert from 'node:assert/strict';
import { CHAT_FILTERS, matchesChatFilter, matchingMessages, draftStore } from '../src/upgrade.js';
import { createFixture } from '../src/preview.js';
const m=new Map(), store={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
const d=draftStore(store);
for(const group of [true,false])for(const unread of [true,false]) {
 assert.equal(matchesChatFilter('all',group,unread),true);
 assert.equal(matchesChatFilter('groups',group,unread),group);
 assert.equal(matchesChatFilter('direct',group,unread),!group);
 assert.equal(matchesChatFilter('unread',group,unread),unread);
}
assert.equal(CHAT_FILTERS.length,4);
d.set('a','x','alpha');d.set('b','x','beta');d.set('a','y','gamma');
assert.equal(d.get('a','x'),'alpha');assert.equal(d.get('b','x'),'beta');assert.equal(d.get('a','y'),'gamma');
d.set('a','x',' ');assert.equal(d.get('a','x'),'');d.clear('a');assert.equal(d.get('a','y'),'');assert.equal(d.get('b','x'),'beta');
d.set('a','__proto__','safe');assert.equal(d.get('a','__proto__'),'safe');d.set('a','large','x'.repeat(5000));assert.equal(d.get('a','large').length,4000);
for(let i=0;i<80;i++)d.set('a','d'+i,''+i);assert.equal(Object.keys(JSON.parse(m.get('vela.drafts.a'))).length,64);
const fixture=createFixture(1800000000000), messages=fixture.messages.get(fixture.chats[0].id);
assert.deepEqual(matchingMessages(messages,'ЧЕРНОВИКИ'),['p5']);assert.deepEqual(matchingMessages(messages,''),[]);
assert.equal(fixture.people.length,4);assert.equal(fixture.chats.length,5);
console.log('upgrade: all checks passed');
