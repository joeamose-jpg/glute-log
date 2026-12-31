'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scriptStart = html.indexOf('<script>\n');
const scriptEnd = html.indexOf('</script>', scriptStart);
const app = html.slice(scriptStart + 8, scriptEnd);
function declaration(source, name) {
  const start = source.indexOf('  function ' + name + '(');
  assert.notEqual(start, -1, 'missing helper: ' + name);
  const end = source.indexOf('\n  function ', start + 1);
  return source.slice(start, end === -1 ? source.length : end);
}
const storageContext = vm.createContext({});
vm.runInContext(declaration(app, 'safeStorageWrite') + '\n' + declaration(app, 'localStorageErrorText'), storageContext);

// Save verification and quota messaging use synthetic storage only.
const values = new Map();
const storage = { setItem(k, v) { values.set(k, String(v)); }, getItem(k) { return values.has(k) ? values.get(k) : null; } };
assert.equal(storageContext.safeStorageWrite(storage, 'synthetic', '{"workouts":[]}').ok, true);
assert.equal(values.get('synthetic'), '{"workouts":[]}');
const full = { setItem() { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }, getItem() { return null; } };
const failed = storageContext.safeStorageWrite(full, 'synthetic', 'private synthetic payload');
assert.equal(failed.ok, false);
assert.match(storageContext.localStorageErrorText(failed.error), /not saved/i);
assert.match(storageContext.localStorageErrorText(failed.error), /storage is full/i);
const mismatch = { setItem() {}, getItem() { return 'different'; } };
assert.equal(storageContext.safeStorageWrite(mismatch, 'synthetic', 'expected').ok, false, 'write must verify the exact value');
assert.ok(app.includes('if (localReadFailed)'));
assert.ok(app.toLowerCase().includes('not saved'));
assert.ok(app.includes('window.addEventListener(\"beforeunload\"'));
assert.ok(app.includes('role=\"alert\"'));
assert.ok(app.includes('Show an occasional in-app backup reminder (optional; off by default)'));
assert.ok(app.includes('food names and per-entry details are off'));
assert.ok(app.includes('Last successful summary sync'));
assert.ok(app.includes('localReadFailed = false; saveFailed = false; setLastSaveMessage(S.savedAt);'), 'verified restore must recover save state and refresh last-saved status');
assert.ok(app.includes('error ? "assertive" : "polite"'), 'storage failure must be announced assertively');
assert.ok(app.includes('summaryErr ? "alert" : "status"'), 'initial sync errors must keep alert semantics after rerender');

// Run the actual worker with synthetic Cache API/network objects and check its scope.
const handlers = {};
const cacheAdds = [];
const deleted = [];
let networkCalls = 0;
const cache = {
  addAll(urls) { cacheAdds.push(...urls); return Promise.resolve(); },
  match(request) { return Promise.resolve(String(request).endsWith('/index.html') ? { fromCache: true } : null); },
  put() { return Promise.resolve(); }
};
const workerSelf = {
  registration: { scope: 'https://example.test/glute/' },
  location: { origin: 'https://example.test' },
  addEventListener(name, fn) { handlers[name] = fn; }
};
const workerContext = vm.createContext({
  self: workerSelf, URL, Promise,
  caches: { open() { return Promise.resolve(cache); }, keys() { return Promise.resolve(['hermes-glute-shell-old', 'other-app-cache']); }, delete(key) { deleted.push(key); return Promise.resolve(true); } },
  fetch() { networkCalls++; return Promise.resolve({ ok: true, type: 'basic', clone() { return {}; } }); }
});
const worker = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
vm.runInContext(worker, workerContext);
assert.ok(handlers.install && handlers.activate && handlers.fetch);
let installed;
handlers.install({ waitUntil(p) { installed = p; } });
installed.then(async () => {
  assert.ok(cacheAdds.includes('https://example.test/glute/data/cofid-foods.js'));
  assert.ok(cacheAdds.includes('https://example.test/glute/data/workout-library.js'), 'offline shell includes the local workout-library runtime');
  assert.ok(cacheAdds.includes('https://example.test/glute/index.html'));
  assert.equal(new Set(cacheAdds).size, cacheAdds.length, 'install list must not contain duplicate URLs');
  assert.ok(cacheAdds.every(url => url.startsWith('https://example.test/glute/')));
  let activation;
  handlers.activate({ waitUntil(p) { activation = p; } });
  await activation;
  assert.deepEqual(deleted, ['hermes-glute-shell-old'], 'only superseded app-shell caches may be deleted');
  let request = { method: 'GET', url: 'https://example.test/glute/data/cofid-foods.js' };
  let response;
  handlers.fetch({ request, respondWith(p) { response = p; } });
  await response;
  assert.equal(networkCalls, 1);
  response = null;
  handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.test/glute/' }, respondWith(p) { response = p; } });
  assert.deepEqual(await response, { fromCache: true }, 'offline app navigation must use the cached shell');
  response = null;
  handlers.fetch({ request: { method: 'POST', url: 'https://example.test/api/glute_log_health/summary' }, respondWith(p) { response = p; } });
  assert.equal(response, null, 'POST/private API requests must not be intercepted');
  response = null;
  handlers.fetch({ request: { method: 'GET', url: 'https://example.test/api/glute_log_health/summary' }, respondWith(p) { response = p; } });
  assert.equal(response, null, 'same-origin API data must not be intercepted');
  handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.test/api/glute_log_health/summary' }, respondWith(p) { response = p; } });
  assert.equal(response, null, 'API navigations must not be mapped to the app shell');
  response = null;
  handlers.fetch({ request: { method: 'GET', url: 'https://world.openfoodfacts.org/api/search' }, respondWith(p) { response = p; } });
  assert.equal(response, null, 'external searches must not be intercepted');
  assert.doesNotMatch(worker, /self\.skipWaiting\s*\(|self\.clients\.claim\s*\(/);
  console.log('local-safety: quota and verify failures, fail-closed UI, optional reminder, sync status, static-only cache and draft-safe updates passed');
}).catch(error => { console.error(error); process.exitCode = 1; });
