'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
function fn(name) {
  const start = html.indexOf('  function ' + name + '(');
  assert.notEqual(start, -1);
  const end = html.indexOf('\n  function ', start + 2);
  return html.slice(start, end);
}
const values = new Map([['test-store', '{"sessions":[{"id":"existing"}]}']]);
const storage = {getItem(k) { return values.has(k) ? values.get(k) : null; }, setItem(k, v) { values.set(k, v); }};
const messages = [];
const ctx = vm.createContext({localStorage: storage, STORE_KEY:'test-store', storageWriter:true, lastSeenStoredRaw: values.get('test-store'), localReadFailed:false, saveFailed:false, S:{sessions:[{id:'existing'}, {id:'new'}], savedAt:0}, Date, JSON, Object, setLocalSaveStatus: m => messages.push(m), setLastSaveMessage: () => {}, summaryData: () => ({}), summaryLastJson:null, summaryOptedIn: () => false, scheduleSummarySync: () => {}, localStorageErrorText: () => 'save failed'});
vm.runInContext(fn('safeStorageWrite') + '\n' + fn('save'), ctx);
assert.equal(ctx.save(), true);
assert.equal(JSON.parse(values.get('test-store')).sessions.length, 2);
assert.equal(ctx.lastSeenStoredRaw, values.get('test-store'));
const other = JSON.stringify({sessions:[{id:'newer in another tab'}]});
values.set('test-store', other);
assert.equal(ctx.save(), false);
assert.equal(values.get('test-store'), other, 'must not replace newer data');
assert.equal(ctx.saveFailed, true);
assert.match(messages.at(-1), /another tab/);
assert.ok(html.includes('lastSeenStoredRaw = serialized; localReadFailed = false'), 'restore must update the save baseline');
assert.ok(html.includes('if (localReadFailed) { setLocalSaveStatus("Saved data could not be read'), 'do not export an incomplete in-memory state');
console.log('cross-tab-save: stale save fails closed and verified restore resets baseline');
