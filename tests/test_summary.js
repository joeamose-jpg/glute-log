"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const scriptStart = html.indexOf("<script>\n");
const scriptEnd = html.indexOf("</script>", scriptStart);
const app = html.slice(scriptStart + 8, scriptEnd);
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "missing app function: " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end === -1 ? app.length : end);
}
function makeContext(extra) {
  const context = Object.assign({ console }, extra || {});
  context.fuelEntriesFor = context.fuelEntriesFor || function (date) {
    const state = context.S || {};
    const day = state.fuelDays && state.fuelDays[date];
    if (day && Array.isArray(day.entries)) return day.entries;
    return state.intake && state.intake.date === date ? state.intake.entries || [] : [];
  };
  context.fuelTotals = context.fuelTotals || function (entries) {
    return entries.reduce((t, e) => { t.k += Number(e.k) || 0; t.p += Number(e.p) || 0; return t; }, { k: 0, p: 0 });
  };
  return vm.createContext(context);
}
function weekKey(s) {
  const d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function sampleState() {
  return {
    sessions: [
      { date: "2026-12-17", type: "A", ex: [{ name: "private movement", sets: [{ reps: 12 }] }] },
      { date: "2026-12-21", type: "A" },
      { date: "2026-12-22", type: "B" },
      { date: "not-a-date", type: "A" },
      { date: "2026-12-23", type: "Z" }
    ],
    sleep: { "2026-12-19": 6, "2026-12-22": 7.5, "bad-date": 9 },
    intake: { date: "2026-12-23", entries: [
      { n: "private meal name", k: 420, p: 22.25 }, { n: "another meal", k: 115, p: 8.25 }
    ] },
    settings: { perWeek: 3 }
  };
}

test("summary contains only coarse workout, sleep and daily nutrition fields", () => {
  const context = makeContext({
    S: sampleState(), today: () => "2026-12-23", weekKey,
    perWeek: () => 3
  });
  vm.runInContext(["summaryDateOk", "summaryData", "summaryPayload"].map(declaration).join("\n"), context);
  const data = JSON.parse(JSON.stringify(context.summaryData()));
  assert.deepEqual(data, {
    last_workout_date: "2026-12-22",
    last_workout_type: "B",
    workouts_this_week: 2,
    workout_goal: 3,
    sleep_date: "2026-12-22",
    sleep_hours: 7.5,
    nutrition_date: "2026-12-23",
    calories: 535,
    protein: 30.5
  });
  assert.equal(context.summaryDateOk("2026-02-31"), false);
  assert.equal(context.summaryDateOk("2026-12-23"), true);
  const payload = JSON.parse(JSON.stringify(context.summaryPayload("device-id", "2026-12-23T15:00:00.000Z", data)));
  assert.deepEqual(Object.keys(payload).sort(), ["data", "source_id", "updated_at", "version"]);
  assert.deepEqual(Object.keys(payload.data).sort(), [
    "calories", "last_workout_date", "last_workout_type", "nutrition_date", "protein", "sleep_date", "sleep_hours", "workout_goal", "workouts_this_week"
  ]);
  assert.equal(payload.version, 1);
  const emptySleep = sampleState(); emptySleep.sleep = { "bad-date": 9, "2026-02-31": 8 };
  const noSleepContext = makeContext({ S: emptySleep, today: () => "2026-12-23", weekKey, perWeek: () => 2 });
  vm.runInContext(["summaryDateOk", "summaryData"].map(declaration).join("\n"), noSleepContext);
  const noSleep = JSON.parse(JSON.stringify(noSleepContext.summaryData()));
  assert.equal(noSleep.sleep_date, null);
  assert.equal(noSleep.sleep_hours, null);
  const noSleepPayload = JSON.parse(JSON.stringify(context.summaryPayload("device-id", "2026-12-23T15:00:01.000Z", noSleep)));
  assert.equal(noSleepPayload.data.sleep_date, null);
  assert.equal(noSleepPayload.data.sleep_hours, null);
  const encoded = JSON.stringify(payload);
  assert.doesNotMatch(encoded, /private meal name|another meal|movement|sets|reps|url|token/i);
});

test("device source ID uses crypto and remains outside app data", () => {
  const store = new Map();
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const context = makeContext({
    SUMMARY_SOURCE_KEY: "source", localStorage,
    window: { crypto: { randomUUID: () => "secure-random-uuid" } }
  });
  vm.runInContext(declaration("getSummarySourceId"), context);
  assert.equal(context.getSummarySourceId(), "secure-random-uuid");
  assert.equal(context.getSummarySourceId(), "secure-random-uuid");
  assert.equal(JSON.stringify({ sessions: sampleState().sessions }).includes("secure-random-uuid"), false);
  const noCrypto = makeContext({ SUMMARY_SOURCE_KEY: "source", localStorage: { getItem: () => null, setItem() {} }, window: { crypto: {} } });
  vm.runInContext(declaration("getSummarySourceId"), noCrypto);
  assert.throws(() => noCrypto.getSummarySourceId(), /cannot create a secure device ID/i);
});

test("save schedules a debounced sync only when the summary actually changes and opt-in is on", () => {
  const scheduled = [], state = { summary: { count: 2 }, savedAt: 0 }, store = new Map([["enabled", "1"]]);
  const context = makeContext({
    S: state, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", summaryEnabled: true,
    summaryData: () => state.summary, summaryLastJson: JSON.stringify({ count: 2 }),
    scheduleSummarySync() { scheduled.push(true); }, clearTimeout() {}, summaryTimer: null, summaryFreshTimer: null,
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) }
  });
  vm.runInContext([declaration("summaryOptedIn"), declaration("save")].join("\n"), context);
  context.save();
  assert.equal(scheduled.length, 0, "unrelated save must not sync");
  context.S.summary = { count: 3 };
  context.save();
  assert.equal(scheduled.length, 1);
  store.set("enabled", "0"); context.summaryEnabled = false;
  context.S.summary = { count: 4 };
  context.save();
  assert.equal(scheduled.length, 1, "disabled sync must not queue");
});

test("fresh sync is debounced, reads the latest summary, and rechecks opt-in", () => {
  const store = new Map([["enabled", "1"]]), timers = new Map();
  let nextTimer = 0, value = { workouts_this_week: 1 };
  const calls = [];
  const context = makeContext({
    SUMMARY_ENABLED_KEY: "enabled", summaryEnabled: true, summaryTimer: null, summaryFreshTimer: null, summaryPending: null,
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) },
    clearTimeout(id) { timers.delete(id); },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    summaryData: () => value, queueSummarySync(data) { calls.push(data); }
  });
  vm.runInContext([declaration("summaryOptedIn"), declaration("requestFreshSummarySync")].join("\n"), context);
  context.requestFreshSummarySync();
  value = { workouts_this_week: 2 };
  context.requestFreshSummarySync();
  context.requestFreshSummarySync();
  assert.equal(timers.size, 1, "resume/open bursts collapse into one timer");
  const [timerId, timerFn] = [...timers.entries()][0];
  timers.delete(timerId); timerFn();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ workouts_this_week: 2 }]);
  store.set("enabled", "0");
  context.requestFreshSummarySync();
  assert.equal(timers.size, 0, "persisted opt-out blocks and cancels scheduled sync");
});

test("resume refreshes dates and schedules one fresh sync only while visible", () => {
  const called = [];
  const context = makeContext({
    document: { visibilityState: "hidden" },
    refreshSummaryDate() { called.push("date"); },
    requestFreshSummarySync() { called.push("sync"); }
  });
  vm.runInContext(declaration("onSummaryResume"), context);
  context.onSummaryResume();
  assert.deepEqual(called, []);
  context.document.visibilityState = "visible";
  context.onSummaryResume();
  assert.deepEqual(called, ["date", "sync"]);
});

test("day rollover rerenders and syncs only when the summary dates/data change", () => {
  let day = "2026-12-23", data = { nutrition_date: day }, renderCount = 0, syncCount = 0, timerCount = 0;
  const context = makeContext({
    summaryDayKey: "2026-12-23", summaryLastJson: JSON.stringify(data),
    today: () => day, render() { renderCount++; }, summaryData: () => data,
    summaryOptedIn: () => true, scheduleSummarySync() { syncCount++; }, scheduleSummaryDateRefresh() { timerCount++; }
  });
  vm.runInContext(declaration("refreshSummaryDate"), context);
  day = "2026-12-24"; data = { nutrition_date: null };
  context.refreshSummaryDate();
  context.refreshSummaryDate();
  assert.equal(renderCount, 1);
  assert.equal(syncCount, 1, "a daily summary change at midnight gets sent once");
  assert.equal(timerCount, 2, "rollover timer is continually re-armed");
  assert.equal(context.summaryDayKey, "2026-12-24");
});

test("privacy copy explains separate GitHub opt-in, repository history, and controls", () => {
  assert.match(html, /Home Assistant integration to be separately enabled/);
  assert.match(html, /sent to your private repository and made available to Toqi/);
  assert.match(html, /GitHub keeps previous versions/);
  assert.match(html, /all Home Assistant users may be able to see the summary/);
  assert.match(html, /Turn this checkbox off.*turn off the separate Home Assistant integration option/);
  assert.doesNotMatch(html, /does not connect to Toqi/);
});

test("summary writes serialize, use increasing UTC timestamps, and stop after disable", async () => {
  const store = new Map([["enabled", "1"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const calls = [], deferred = [];
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example", token: "not-in-body" } } },
    SUMMARY_SOURCE_KEY: "source", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_UPDATED_KEY: "updated", summaryEnabled: true,
    summaryInFlight: false, summaryPending: null, summaryActiveJson: null, summaryLastUpdatedMs: 0, summaryTimer: null, summaryFreshTimer: null, clearTimeout,
    window: { isSecureContext: true, crypto: { randomUUID: () => "device-uuid" } },
    location: { protocol: "https:" }, URL, localStorage,
    Date, Math, Uint8Array, Promise,
    summaryPayload: undefined,
    summarySecure: undefined,
    hm: () => "15:00",
    setSummaryStatus() {},
    haFetch(path, opts) {
      calls.push({ path, payload: JSON.parse(opts.body), opts });
      return new Promise((resolve, reject) => deferred.push({ resolve, reject }));
    }
  });
  vm.runInContext([
    declaration("summaryOptedIn"), declaration("summaryPayload"), declaration("summarySecure"), declaration("getSummarySourceId"),
    declaration("nextSummaryTimestamp"), declaration("queueSummarySync")
  ].join("\n"), context);
  const first = { workouts_this_week: 1 }, latest = { workouts_this_week: 2 };
  context.queueSummarySync(first);
  context.queueSummarySync(first);
  context.queueSummarySync(latest);
  context.queueSummarySync(latest);
  assert.equal(calls.length, 1, "only one request may be in flight");
  assert.deepEqual(JSON.parse(JSON.stringify(context.summaryPending)), latest, "identical active or pending summaries are coalesced");
  assert.equal(calls[0].path, "/api/glute_log_health/summary");
  assert.equal(calls[0].payload.data.workouts_this_week, 1);
  assert.doesNotMatch(JSON.stringify(calls[0].payload), /not-in-body|https:\/\//);
  deferred[0].resolve({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2, "latest queued summary follows the prior request");
  assert.equal(calls[1].payload.data.workouts_this_week, 2);
  assert.ok(Date.parse(calls[1].payload.updated_at) > Date.parse(calls[0].payload.updated_at));
  context.queueSummarySync({ workouts_this_week: 3 });
  store.set("enabled", "0"); context.summaryEnabled = false;
  context.summaryPending = null;
  deferred[1].resolve({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2, "disable prevents any future queued request");
});

test("cross-tab opt-out cancels pending writes and is checked before every send", async () => {
  const store = new Map([["enabled", "1"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const calls = [], deferred = [];
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example", token: "token" } } },
    SUMMARY_SOURCE_KEY: "source", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_UPDATED_KEY: "updated",
    summaryEnabled: true, summaryInFlight: false, summaryPending: null, summaryActiveJson: null, summaryTimer: null, summaryFreshTimer: null, summaryLastUpdatedMs: 0,
    window: { isSecureContext: true, crypto: { randomUUID: () => "device" } }, location: { protocol: "https:" }, URL,
    localStorage, Date, Math, Uint8Array, Promise, clearTimeout,
    document: { getElementById: () => null }, hm: () => "15:00", setSummaryStatus() {},
    haFetch(path, opts) { calls.push(JSON.parse(opts.body)); return new Promise(resolve => deferred.push(resolve)); }
  });
  vm.runInContext([
    declaration("summaryOptedIn"), declaration("summaryPayload"), declaration("summarySecure"),
    declaration("getSummarySourceId"), declaration("nextSummaryTimestamp"), declaration("queueSummarySync"),
    declaration("handleSummaryStorage")
  ].join("\n"), context);
  context.queueSummarySync({ workouts_this_week: 1 });
  context.queueSummarySync({ workouts_this_week: 2 });
  assert.equal(calls.length, 1);
  store.set("enabled", "0");
  context.handleSummaryStorage({ key: "enabled" });
  assert.equal(context.summaryEnabled, false);
  assert.equal(context.summaryPending, null);
  deferred[0]({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1, "pending payload must not be sent after cross-tab disable");
  context.summaryEnabled = true; // stale in-memory UI state must not bypass persisted opt-out
  context.queueSummarySync({ workouts_this_week: 3 });
  assert.equal(calls.length, 1, "localStorage is checked before every send");
});

test("backup import helper disables opt-in before save and cancels queued work", () => {
  const store = new Map([["enabled", "1"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const state = { summary: { workouts: 1 }, savedAt: 0 }, scheduled = [];
  const context = makeContext({
    S: state, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", summaryEnabled: true,
    summaryTimer: 123, summaryFreshTimer: 456, summaryPending: { workouts: 99 }, summaryInFlight: false,
    summaryLastJson: JSON.stringify({ workouts: 1 }), localStorage, clearTimeout() {},
    setSummaryStatus() {}, summaryData: () => state.summary,
    scheduleSummarySync() { scheduled.push(true); }
  });
  vm.runInContext([declaration("stopSummarySyncForImport"), declaration("save")].join("\n"), context);
  context.stopSummarySyncForImport();
  assert.equal(store.get("enabled"), "0");
  assert.equal(context.summaryPending, null);
  context.save();
  assert.equal(scheduled.length, 0);
  const restoreSource = declaration("commitBackupImport");
  assert.ok(restoreSource.indexOf('localStorage.setItem(SUMMARY_ENABLED_KEY, "0");') < restoreSource.indexOf('localStorage.setItem(STORE_KEY, serialized);'), "import must disable sync before publishing restored data");
});

test("backup restore refuses saved-state changes since preview", () => {
  const context = makeContext({
    S: { settings: { ha: { url: "", token: "" } } }, STORE_KEY: "app",
    backupRestoreExpectedRaw: "preview-bytes", backupRestoreConflict: false,
    localStorage: { getItem: () => "newer-other-tab-bytes" }
  });
  vm.runInContext(declaration("commitBackupImport"), context);
  assert.throws(() => context.commitBackupImport({ settings: { ha: {} } }), /changed after this backup was previewed/i);
});

test("summary timestamps increase even within the same millisecond", () => {
  const store = new Map();
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  class FixedDate extends Date { static now() { return 1000; } }
  const context = makeContext({ SUMMARY_UPDATED_KEY: "updated", summaryLastUpdatedMs: 0, localStorage, Date: FixedDate });
  vm.runInContext(declaration("nextSummaryTimestamp"), context);
  const first = context.nextSummaryTimestamp(), second = context.nextSummaryTimestamp();
  assert.equal(first, "1970-01-01T00:00:01.001Z");
  assert.equal(second, "1970-01-01T00:00:01.002Z");
});

test("haFetch reports 401 and summary conflict 409 without placing credentials in JSON", async () => {
  const requests = [];
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example/", token: "secret-token" } } },
    fetch: async (url, opts) => {
      requests.push({ url, opts });
      const status = requests.length === 1 ? 200 : requests.length === 2 ? 401 : 409;
      return { status, ok: status >= 200 && status < 300, text: async () => "", headers: { get: () => "application/json" } };
    },
    Promise
  });
  vm.runInContext(declaration("haFetch"), context);
  await context.haFetch("/api/glute_log_health/summary", { method: "POST", body: JSON.stringify({ data: { protein: 20 } }) });
  assert.equal(requests[0].url, "https://ha.example/api/glute_log_health/summary");
  assert.equal(requests[0].opts.headers.Authorization, "Bearer secret-token");
  assert.doesNotMatch(requests[0].opts.body, /secret-token|ha\.example/);
  await assert.rejects(context.haFetch("/api/glute_log_health/summary"), /401/);
  await assert.rejects(context.haFetch("/api/glute_log_health/summary"), /summary \(409 conflict\)/i);
});

test("restore does not overwrite a concurrent update during rollback", () => {
  const state = { settings: { ha: { url: "", token: "" } }, sessions: [{ date: "old" }] };
  const old = JSON.stringify(state), newer = JSON.stringify({ ...state, sessions: [{ date: "newer" }] });
  const store = new Map([["app", old], ["enabled", "1"]]);
  let appReads = 0;
  const localStorage = {
    getItem(k) { if (k === "app" && ++appReads === 3) store.set("app", newer); return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); }, removeItem(k) { store.delete(k); }
  };
  const context = makeContext({ S: state, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", BACKUP_RECOVERY_KEY: "recovery", backupRestoreExpectedRaw: old, backupRestoreConflict: false, localStorage, isRecord: x => x !== null && typeof x === "object" && !Array.isArray(x), blank: () => ({ settings: { ha: {} } }) });
  vm.runInContext(declaration("commitBackupImport"), context);
  assert.throws(() => context.commitBackupImport({ settings: { ha: {} } }), /changed while restore/i);
  assert.equal(store.get("app"), newer);
  assert.equal(JSON.parse(store.get("recovery")).state.sessions[0].date, "old");
});
