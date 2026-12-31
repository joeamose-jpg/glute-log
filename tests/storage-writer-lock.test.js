'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function fn(name) {
  const start = html.indexOf('  function ' + name + '(');
  assert.notEqual(start, -1, 'missing function ' + name);
  const end = html.indexOf('\n  function ', start + 2);
  return html.slice(start, end < 0 ? html.length : end);
}

class FakeLocks {
  constructor() { this.held = false; this.grants = 0; }
  request(name, options, callback) {
    assert.equal(name, 'hermes-glute-log-v1-writer');
    assert.deepEqual(JSON.parse(JSON.stringify(options)), { mode: 'exclusive', ifAvailable: true });
    return new Promise((resolve, reject) => setImmediate(() => {
      if (this.held) {
        Promise.resolve().then(() => callback(null)).then(resolve, reject);
        return;
      }
      this.held = true;
      this.grants++;
      let result;
      try { result = callback({ name }); } catch (e) { this.held = false; reject(e); return; }
      Promise.resolve(result).then(resolve, reject).finally(() => { this.held = false; });
    }));
  }
}
function makeTab(locks, sharedStorage, state) {
  const messages = [];
  const ctx = vm.createContext({
    navigator: { locks }, window: {}, STORAGE_WRITER_LOCK: 'hermes-glute-log-v1-writer', storageWriter: false, storageWriterGeneration: 0,
    localStorage: sharedStorage, STORE_KEY: 'app', lastSeenStoredRaw: sharedStorage.getItem('app'),
    localReadFailed: false, saveFailed: false, S: state, Date, JSON, Object,
    setLocalSaveStatus: m => messages.push(m), setLastSaveMessage() {}, summaryData: () => ({}),
    summaryLastJson: null, summaryOptedIn: () => false, scheduleSummarySync() {},
    localStorageErrorText: () => 'save failed'
  });
  vm.runInContext(fn('safeStorageWrite') + '\n' + fn('save') + '\n' + fn('acquireStorageWriter'), ctx);
  ctx.messages = messages;
  return ctx;
}

test('simultaneous tabs: one lifetime lock owner; non-owner cannot save', async () => {
  const locks = new FakeLocks();
  const values = new Map([['app', JSON.stringify({ sessions: [{ id: 'initial' }], savedAt: 0 })]]);
  const storage = { getItem: k => values.has(k) ? values.get(k) : null, setItem: (k, v) => values.set(k, String(v)) };
  const a = makeTab(locks, storage, { sessions: [{ id: 'from-tab-a' }], savedAt: 0 });
  const b = makeTab(locks, storage, { sessions: [{ id: 'from-tab-b' }], savedAt: 0 });
  const results = [];
  a.acquireStorageWriter((owned, reason) => results.push(['a', owned, reason]));
  b.acquireStorageWriter((owned, reason) => results.push(['b', owned, reason]));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(locks.grants, 1, 'only one exclusive lock can be granted');
  assert.equal(results.filter(x => x[1]).length, 1);
  assert.equal(results.filter(x => !x[1] && x[2] === 'busy').length, 1);
  const owner = a.storageWriter ? a : b;
  const nonOwner = owner === a ? b : a;
  assert.equal(owner.save(), true);
  const committed = values.get('app');
  assert.equal(nonOwner.save(), false);
  assert.equal(values.get('app'), committed, 'non-owner cannot overwrite the owner value');
  assert.match(nonOwner.messages.at(-1), /read-only|storage lock/i);
});

test('missing Web Locks API fails closed', () => {
  const ctx = makeTab(undefined, { getItem: () => null, setItem() {} }, { sessions: [], savedAt: 0 });
  ctx.navigator = {};
  let result;
  ctx.acquireStorageWriter((owned, reason) => { result = { owned, reason }; });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { owned: false, reason: 'unsupported' });
  assert.equal(ctx.storageWriter, false);
  assert.equal(ctx.save(), false);
});

test('Web Locks request failure fails closed', async () => {
  const broken = { request() { return Promise.reject(new Error('provider failure')); } };
  const ctx = makeTab(broken, { getItem: () => null, setItem() {} }, { sessions: [], savedAt: 0 });
  let result;
  ctx.acquireStorageWriter((owned, reason) => { result = { owned, reason }; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { owned: false, reason: 'error' });
  assert.equal(ctx.storageWriter, false);
  assert.equal(ctx.save(), false);
});
