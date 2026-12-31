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

function harness({ writer = false, generation = writer ? 1 : 0, fetchImpl = null } = {}) {
  const timers = new Map();
  let nextTimer = 1;
  const state = {
    storageWriter: writer, storageWriterGeneration: generation,
    summaryTimer: null, summaryDayTimer: null, summaryInFlight: false,
    summaryPending: null, summaryActiveJson: null, summaryLastJson: null,
    summaryDayKey: '2026-12-30', summaryAbortController: null,
    summaryMetaAdvances: 0, successWrites: 0, acceptedWrites: 0,
    fetchCalls: [], statuses: [], renders: 0,
    setTimeout(fn, ms) { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fire(ms) { const row = [...timers.entries()].find(([, value]) => value.ms === ms); assert.ok(row, 'expected timer at ' + ms + 'ms'); timers.delete(row[0]); row[1].fn(); },
    timers,
    summaryEnabled: true, summaryFoodEnabled: false,
    document: { visibilityState: 'visible' },
    summaryOptedIn: () => true,
    summarySecure: () => true,
    summaryTransport: data => ({ version: 1, data }),
    summaryReceiverAddress: () => 'https://ha.example/',
    getSummarySourceId: () => 'source',
    nextSummaryTimestamp: () => { state.summaryMetaAdvances++; return new Date(1_800_000_000_000 + state.summaryMetaAdvances).toISOString(); },
    summaryPayload: (source_id, updated_at, data, transport) => ({ version: transport.version, source_id, updated_at, data: transport.data }),
    summaryData: () => ({ fresh: true }),
    today: () => '2026-12-31',
    render: () => { state.renders++; },
    setSummaryStatus: message => { state.statuses.push(message); },
    markSummaryV2Accepted: () => { state.acceptedWrites++; return true; },
    recordSummarySuccess: () => { state.successWrites++; return true; },
    hm: () => '13:00',
    Date, JSON, Promise, AbortController,
    haFetch: (path, options) => { state.fetchCalls.push({ path, options }); return fetchImpl ? fetchImpl(path, options) : Promise.resolve({}); },
    scheduleSummaryDateRefresh() {},
    summaryWriterCurrent: g => state.storageWriter && g === state.storageWriterGeneration
  };
  const code = [
    fn('summaryWriterCurrent'), fn('scheduleSummarySync'), fn('requestFreshSummarySync'),
    fn('refreshSummaryDate'), fn('onSummaryResume'), fn('queueSummarySync'), fn('acquireStorageWriter')
  ].join('\n');
  const context = vm.createContext(state);
  vm.runInContext(code, context);
  return context;
}

test('read-only lifecycle and direct queue cannot schedule, send, or advance sync metadata', () => {
  const h = harness({ writer: false });
  h.onSummaryResume();
  h.refreshSummaryDate();
  h.scheduleSummarySync();
  h.requestFreshSummarySync();
  h.queueSummarySync({ stale: true });
  assert.equal(h.timers.size, 0);
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.summaryMetaAdvances, 0);
  assert.equal(h.successWrites, 0);
  assert.equal(h.acceptedWrites, 0);
  assert.equal(h.renders, 1, 'read-only date refresh may update the local view');
});

test('writer lifecycle schedules a fresh sync and successful send advances metadata', async () => {
  const h = harness({ writer: true });
  h.onSummaryResume();
  assert.equal(h.timers.size, 1);
  h.fire(500);
  assert.equal(h.fetchCalls.length, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.summaryMetaAdvances, 1);
  assert.equal(h.successWrites, 1);
  assert.equal(h.summaryInFlight, false);
});

test('in-flight response after writer generation changes cannot persist metadata or drain queued sync', async () => {
  let resolveFetch;
  const h = harness({ writer: true, fetchImpl: () => new Promise(resolve => { resolveFetch = resolve; }) });
  h.queueSummarySync({ v: 1 });
  h.queueSummarySync({ v: 2 });
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.summaryMetaAdvances, 1);
  h.storageWriter = false;
  h.storageWriterGeneration++;
  resolveFetch({ status: 'saved' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.successWrites, 0);
  assert.equal(h.acceptedWrites, 0);
  assert.equal(h.fetchCalls.length, 1, 'queued stale payload is not sent after ownership changes');
});

test('late Web Lock failure aborts stale request and invalidates its generation', async () => {
  let resolveFetch;
  const h = harness({ writer: true, fetchImpl: () => new Promise(resolve => { resolveFetch = resolve; }) });
  h.queueSummarySync({ v: 1 });
  const controller = h.summaryAbortController;
  const beforeGeneration = h.storageWriterGeneration;
  h.STORAGE_WRITER_LOCK = 'hermes-glute-log-v1-writer';
  h.navigator = { locks: { request(name, options, callback) { callback({ name }); return Promise.reject(new Error('provider lost lock')); } } };
  let acquired;
  h.acquireStorageWriter((owned, reason) => { acquired = { owned, reason }; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(acquired)), { owned: true, reason: 'acquired' });
  assert.equal(h.storageWriter, false);
  assert.equal(h.storageWriterGeneration, beforeGeneration + 2, 'acquisition and subsequent loss each invalidate the prior generation');
  assert.equal(controller.signal.aborted, true);
  resolveFetch({ status: 'saved' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.successWrites, 0);
  assert.equal(h.acceptedWrites, 0);
});

test('visible UI label matches 2.0.1 release metadata', () => {
  assert.match(html, /Hermes glute log v2\.0\.1/);
  assert.doesNotMatch(html, /Hermes glute log v5/);
});
