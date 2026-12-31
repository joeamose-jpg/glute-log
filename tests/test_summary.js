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
  const context = Object.assign({ console, storageWriter: true, storageWriterGeneration: 1, summaryAbortController: null, localReadFailed: false, saveFailed: false, setLocalSaveStatus() {}, setLastSaveMessage() {}, recordSummarySuccess() {}, SUMMARY_RESTORE_BLOCKED_KEY: "restore-blocked" }, extra || {});
  context.summaryWriterCurrent = context.summaryWriterCurrent || function (generation) { return context.storageWriter && generation === context.storageWriterGeneration; };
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

test("existing summary consent stays v1 and food details require a separate explicit opt-in", () => {
  const store = new Map();
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const state = sampleState(); state.settings.ha = { url: "https://ha.example" };
  const context = makeContext({
    S: state, today: () => "2026-12-23", weekKey, perWeek: () => 3,
    localStorage, SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "v2-url", summaryV2AcceptedUrl: null, URL
  });
  vm.runInContext([
    "summaryDateOk", "summaryFoodLog", "summaryData", "summaryPayload", "summaryTransport", "summaryFoodOptedIn",
    "summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted"
  ].map(declaration).join("\n"), context);
  const data = JSON.parse(JSON.stringify(context.summaryData()));
  assert.deepEqual(data, {
    last_workout_date: "2026-12-22", last_workout_type: "B", workouts_this_week: 2, workout_goal: 3,
    sleep_date: "2026-12-22", sleep_hours: 7.5, nutrition_date: "2026-12-23", calories: 535, protein: 30.5
  }, "existing summary has no food details by default");
  const payload = JSON.parse(JSON.stringify(context.summaryPayload("device-id", "2026-12-23T15:00:00.000Z", data)));
  assert.equal(payload.version, 1);
  assert.deepEqual(Object.keys(payload.data).sort(), ["calories", "last_workout_date", "last_workout_type", "nutrition_date", "protein", "sleep_date", "sleep_hours", "workout_goal", "workouts_this_week"]);
  assert.doesNotMatch(JSON.stringify(payload), /private meal name|another meal/);
  assert.equal(context.summaryDateOk("2026-02-31"), false);
  assert.equal(context.summaryDateOk("2026-12-23"), true);

  store.set("food-enabled", "1");
  const optedData = JSON.parse(JSON.stringify(context.summaryData()));
  assert.equal(optedData.food_log.entries[0].name, "private meal name");
  const v2 = JSON.parse(JSON.stringify(context.summaryPayload("device-id", "2026-12-23T15:00:01.000Z", optedData)));
  assert.equal(v2.version, 2);
  assert.deepEqual(Object.keys(v2.data).sort(), ["calories", "food_log", "last_workout_date", "last_workout_type", "nutrition_date", "protein", "sleep_date", "sleep_hours", "workout_goal", "workouts_this_week"]);
  assert.match(JSON.stringify(v2), /private meal name|another meal/);
  const emptySleep = sampleState(); emptySleep.sleep = { "bad-date": 9, "2026-02-31": 8 }; emptySleep.settings.ha = state.settings.ha;
  const noSleepContext = makeContext({ S: emptySleep, today: () => "2026-12-23", weekKey, perWeek: () => 2, localStorage, SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "v2-url", summaryV2AcceptedUrl: null, URL });
  vm.runInContext(["summaryDateOk", "summaryFoodLog", "summaryData", "summaryFoodOptedIn"].map(declaration).join("\n"), noSleepContext);
  const noSleep = noSleepContext.summaryData();
  assert.equal(noSleep.sleep_date, null);
  assert.equal(noSleep.sleep_hours, null);
});

test("accepted v2 stays v2 with an empty food log after explicit opt-out", () => {
  const store = new Map([["food-enabled", "0"], ["v2-url", "https://ha.example"]]);
  const context = makeContext({ S: { settings: { ha: { url: "https://ha.example/" } } }, localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) }, SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "v2-url", summaryV2AcceptedUrl: null, URL });
  vm.runInContext(["summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted", "summaryTransport"].map(declaration).join("\n"), context);
  const payload = context.summaryTransport({ last_workout_date: null, last_workout_type: null, workouts_this_week: 0, workout_goal: 2, sleep_date: null, sleep_hours: null, nutrition_date: null, calories: null, protein: null, food_log: { window_days: 7, truncated: false, entries: [{ name: "must not leak" }] } });
  assert.equal(payload.version, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.data.food_log)), { window_days: 7, truncated: false, entries: [] });
  assert.doesNotMatch(JSON.stringify(payload), /must not leak/);
});

test("v2 acceptance persists per receiver; disabling details sends an empty v2 snapshot", async () => {
  const store = new Map([["summary-enabled", "1"], ["food-enabled", "1"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const requests = [], deferred = [];
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example/", token: "token" } } },
    SUMMARY_ENABLED_KEY: "summary-enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "accepted", SUMMARY_SOURCE_KEY: "source", SUMMARY_UPDATED_KEY: "updated",
    summaryV2AcceptedUrl: null, summaryEnabled: true, summaryInFlight: false, summaryPending: null, summaryActiveJson: null, summaryLastUpdatedMs: 0,
    window: { isSecureContext: true, crypto: { randomUUID: () => "device" } }, location: { protocol: "https:" }, URL, localStorage, Date, Math, Uint8Array, Promise, clearTimeout,
    hm: () => "15:00", setSummaryStatus() {},
    haFetch(path, opts) { const payload = JSON.parse(opts.body); requests.push(payload); return new Promise(resolve => deferred.push(resolve)); }
  });
  vm.runInContext([
    "summaryOptedIn", "summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted", "markSummaryV2Accepted", "summaryTransport", "summaryPayload", "summarySecure", "getSummarySourceId", "nextSummaryTimestamp", "queueSummarySync"
  ].map(declaration).join("\n"), context);
  const data = { last_workout_date: null, last_workout_type: null, workouts_this_week: 1, workout_goal: 2, sleep_date: null, sleep_hours: null, nutrition_date: null, calories: null, protein: null, food_log: { window_days: 7, truncated: false, entries: [{ name: "private food", kcal: 12, protein_g: 1, carbs_g: 2, fat_g: 3 }] } };
  context.queueSummarySync(data);
  assert.equal(requests[0].version, 2);
  assert.match(JSON.stringify(requests[0]), /private food/);
  assert.equal(store.has("accepted"), false, "attempt alone does not mark v2 accepted");
  deferred[0]({ status: "saved" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.get("accepted"), "https://ha.example", "only a confirmed save persists v2 for this receiver");

  store.set("food-enabled", "0");
  context.queueSummarySync(data);
  assert.equal(requests[1].version, 2);
  assert.deepEqual(requests[1].data.food_log, { window_days: 7, truncated: false, entries: [] });
  assert.doesNotMatch(JSON.stringify(requests[1]), /private food/);
  deferred[1]({ status: "saved" });
  await new Promise(resolve => setImmediate(resolve));
});

test("old receiver rejection never marks v2 accepted and food-off returns to unchanged v1", () => {
  const store = new Map([["food-enabled", "1"]]);
  const context = makeContext({ S: { settings: { ha: { url: "https://ha.example" } } }, localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) }, SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "accepted", summaryV2AcceptedUrl: null, URL });
  vm.runInContext(["summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted", "summaryTransport"].map(declaration).join("\n"), context);
  const data = { last_workout_date: null, last_workout_type: null, workouts_this_week: 0, workout_goal: 2, sleep_date: null, sleep_hours: null, nutrition_date: null, calories: null, protein: null, food_log: { window_days: 7, truncated: false, entries: [{ name: "private food" }] } };
  assert.equal(context.summaryTransport(data).version, 2, "explicit selection chooses v2 only");
  store.set("food-enabled", "0");
  assert.equal(context.summaryTransport(data).version, 1, "rejected old receiver does not switch future syncs to v2");
  assert.equal(store.has("accepted"), false);
  assert.doesNotMatch(JSON.stringify(context.summaryTransport(data)), /food_log|private food/);
});

test("food-detail and accepted-version storage changes resync other tabs", () => {
  const store = new Map([["summary-enabled", "1"], ["food-enabled", "0"]]);
  const calls = [], nodes = { "ha-summary-enabled": { checked: false }, "ha-food-enabled": { checked: false } };
  const context = makeContext({
    SUMMARY_ENABLED_KEY: "summary-enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "accepted",
    summaryEnabled: false, summaryFoodEnabled: false, localStorage: { getItem: k => store.get(k) || null },
    document: { getElementById: id => nodes[id] || null }, requestFreshSummarySync() { calls.push("sync"); }, setSummaryStatus() {}
  });
  vm.runInContext(["summaryOptedIn", "summaryFoodOptedIn", "handleSummaryStorage"].map(declaration).join("\n"), context);
  store.set("food-enabled", "1");
  context.handleSummaryStorage({ key: "food-enabled" });
  assert.equal(nodes["ha-food-enabled"].checked, true);
  assert.equal(calls.length, 1);
  store.set("accepted", "https://ha.example");
  context.handleSummaryStorage({ key: "accepted" });
  assert.equal(calls.length, 2, "a v2 acceptance in another tab causes this tab to send v2 too");
  store.set("food-enabled", "0");
  context.handleSummaryStorage({ key: "food-enabled" });
  assert.equal(nodes["ha-food-enabled"].checked, false);
  assert.equal(calls.length, 3);
});

test("a v1 tab recovers a schema-downgrade conflict by retrying v2 with food off", async () => {
  const store = new Map([["summary-enabled", "1"], ["food-enabled", "0"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const requests = [];
  const data = { last_workout_date: null, last_workout_type: null, workouts_this_week: 1, workout_goal: 2, sleep_date: null, sleep_hours: null, nutrition_date: null, calories: null, protein: null, food_log: { window_days: 7, truncated: false, entries: [] } };
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example", token: "token" } } }, SUMMARY_ENABLED_KEY: "summary-enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "accepted", SUMMARY_SOURCE_KEY: "source", SUMMARY_UPDATED_KEY: "updated",
    summaryV2AcceptedUrl: null, summaryEnabled: true, summaryInFlight: false, summaryPending: null, summaryActiveJson: null, summaryLastUpdatedMs: 0,
    summaryData: () => data, window: { isSecureContext: true, crypto: { randomUUID: () => "device" } }, location: { protocol: "https:" }, URL, localStorage, Date, Math, Uint8Array, Promise, clearTimeout,
    hm: () => "15:00", setSummaryStatus() {},
    haFetch(path, opts) { requests.push(JSON.parse(opts.body)); if (requests.length === 1) return Promise.reject(Object.assign(new Error("schema downgrade"), { code: "schema_downgrade" })); return Promise.resolve({ status: "saved" }); }
  });
  vm.runInContext([
    "summaryOptedIn", "summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted", "markSummaryV2Accepted", "summaryTransport", "summaryPayload", "summarySecure", "getSummarySourceId", "nextSummaryTimestamp", "queueSummarySync"
  ].map(declaration).join("\n"), context);
  context.queueSummarySync(data);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].version, 1, "stale tab initially sends safe v1");
  assert.equal(requests[1].version, 2, "receiver's conflict proves v2 was previously accepted");
  assert.deepEqual(requests[1].data.food_log, { window_days: 7, truncated: false, entries: [] });
  assert.equal(store.get("accepted"), "https://ha.example");
});

test("food detail sync is seven-day bounded, capped, sanitized, and distinguishes missing from zero", () => {
  const entries = Array.from({ length: 31 }, (_, i) => ({ n: "food " + i, k: i, p: i === 30 ? 0 : 1, c: 2, f: 3 }));
  entries.push({ n: "bad\u0000 name", k: "0", p: 0, c: 0, f: 0 });
  const context = makeContext({
    S: { fuelDays: {
      "2026-12-16": { entries: [{ n: "outside window", k: 1, p: 1, c: 1, f: 1 }] },
      "2026-12-17": { entries: [{ n: "older food", k: 10, p: 0, c: null, f: 0 }] },
      "2026-12-23": { entries },
      "2026-12-24": { entries: [{ n: "future food", k: 1, p: 1, c: 1, f: 1 }] }
    }},
    today: () => "2026-12-23"
  });
  vm.runInContext(["summaryDateOk", "summaryFoodLog"].map(declaration).join("\n"), context);
  const log = JSON.parse(JSON.stringify(context.summaryFoodLog("2026-12-23")));
  assert.equal(log.window_days, 7);
  assert.equal(log.truncated, true);
  assert.equal(log.entries.length, 24);
  assert.equal(log.entries[0].name, "food 8");
  assert.equal(log.entries.at(-1).name, "bad name");
  assert.equal(log.entries.some(e => /outside window|future food|older food/.test(e.name)), false);
  assert.equal(log.entries.at(-2).protein_g, 0, "zero remains a numeric zero");
  assert.equal(log.entries.at(-1).kcal, null, "invalid or missing values serialize as null");
  const smallContext = makeContext({ S: { fuelDays: { "2026-12-17": { entries: [{ n: "older food", k: 10, p: 0, c: null, f: 0 }] } } }, today: () => "2026-12-23" });
  vm.runInContext(["summaryDateOk", "summaryFoodLog"].map(declaration).join("\n"), smallContext);
  assert.deepEqual(JSON.parse(JSON.stringify(smallContext.summaryFoodLog("2026-12-23"))).entries[0],
    { date: "2026-12-17", name: "older food", kcal: 10, protein_g: 0, carbs_g: null, fat_g: 0 });
  const worstContext = makeContext({
    S: { fuelDays: { "2026-12-23": { entries: Array.from({ length: 24 }, () => ({ n: '"\\'.repeat(80), k: 100000, p: 100000, c: 100000, f: 100000 })) } } },
    today: () => "2026-12-23"
  });
  vm.runInContext(["summaryDateOk", "summaryFoodLog"].map(declaration).join("\n"), worstContext);
  const worstLog = worstContext.summaryFoodLog("2026-12-23");
  const worstPayload = { version: 2, source_id: "device-id", updated_at: "2026-12-23T15:00:00.000Z", data: {
    last_workout_date: null, last_workout_type: null, workouts_this_week: 0, workout_goal: 2,
    sleep_date: null, sleep_hours: null, nutrition_date: "2026-12-23", calories: 2400000, protein: 2400000, food_log: worstLog
  } };
  assert.ok(Buffer.byteLength(JSON.stringify(worstPayload), "utf8") < 16000, "bounded payload stays below the receiver's 16 KB body limit");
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
    S: state, STORE_KEY: "app", storageWriter: true, lastSeenStoredRaw: null, SUMMARY_ENABLED_KEY: "enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", summaryEnabled: true, summaryFoodEnabled: true,
    summaryData: () => state.summary, summaryLastJson: JSON.stringify({ count: 2 }),
    scheduleSummarySync() { scheduled.push(true); }, clearTimeout() {}, summaryTimer: null, summaryFreshTimer: null,
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) }
  });
  vm.runInContext([declaration("summaryOptedIn"), declaration("safeStorageWrite"), declaration("save")].join("\n"), context);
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

test("privacy copy explains separate food consent, v2 receiver requirement and retained history", () => {
  assert.match(html, /Allow private workout, sleep and nutrition summary sync/);
  assert.match(html, /Separately allow food-detail sharing \(off by default\)/);
  assert.match(html, /last 7 days, capped at the 24 newest entries/);
  assert.match(html, /Enable only after Home Assistant’s health-summary receiver has been upgraded for v2/);
  assert.match(html, /keeps sending an empty food log/);
  assert.match(html, /older copies may remain in private GitHub history/);
  assert.match(html, /Your saved meals on this device are not deleted/);
  assert.match(html, /Home Assistant integration to be separately enabled/);
  assert.doesNotMatch(html, /Allow private workout, sleep and food-detail sync/);
});

test("summary writes serialize, use increasing UTC timestamps, and stop after disable", async () => {
  const store = new Map([["enabled", "1"], ["food-enabled", "1"]]);
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)) };
  const calls = [], deferred = [];
  const context = makeContext({
    S: { settings: { ha: { url: "https://ha.example", token: "not-in-body" } } },
    SUMMARY_SOURCE_KEY: "source", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_UPDATED_KEY: "updated", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "v2-url", summaryV2AcceptedUrl: null, summaryEnabled: true,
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
    declaration("summaryOptedIn"), declaration("summaryPayload"), declaration("summaryTransport"), declaration("summaryFoodOptedIn"), declaration("summaryReceiverAddress"), declaration("summaryV2Accepted"), declaration("summarySecure"), declaration("getSummarySourceId"),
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
    SUMMARY_SOURCE_KEY: "source", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_UPDATED_KEY: "updated", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", SUMMARY_V2_ACCEPTED_KEY: "v2-url", summaryV2AcceptedUrl: null,
    summaryEnabled: true, summaryInFlight: false, summaryPending: null, summaryActiveJson: null, summaryTimer: null, summaryFreshTimer: null, summaryLastUpdatedMs: 0,
    window: { isSecureContext: true, crypto: { randomUUID: () => "device" } }, location: { protocol: "https:" }, URL,
    localStorage, Date, Math, Uint8Array, Promise, clearTimeout,
    document: { getElementById: () => null }, hm: () => "15:00", setSummaryStatus() {},
    haFetch(path, opts) { calls.push(JSON.parse(opts.body)); return new Promise(resolve => deferred.push(resolve)); }
  });
  vm.runInContext([
    declaration("summaryOptedIn"), declaration("summaryPayload"), declaration("summaryTransport"), declaration("summaryFoodOptedIn"), declaration("summaryReceiverAddress"), declaration("summaryV2Accepted"), declaration("summarySecure"),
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
    S: state, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", summaryEnabled: true, summaryFoodEnabled: true,
    summaryTimer: 123, summaryFreshTimer: 456, summaryPending: { workouts: 99 }, summaryInFlight: false,
    summaryLastJson: JSON.stringify({ workouts: 1 }), localStorage, clearTimeout() {},
    setSummaryStatus() {}, summaryData: () => state.summary,
    scheduleSummarySync() { scheduled.push(true); }
  });
  vm.runInContext([declaration("stopSummarySyncForImport"), declaration("save")].join("\n"), context);
  context.stopSummarySyncForImport();
  assert.equal(store.get("enabled"), "0");
  assert.equal(store.get("food-enabled"), "0");
  assert.equal(context.summaryFoodEnabled, false);
  assert.equal(context.summaryPending, null);
  context.save();
  assert.equal(scheduled.length, 0);
  const restoreSource = declaration("commitBackupImport");
  assert.ok(restoreSource.indexOf('localStorage.setItem(SUMMARY_FOOD_ENABLED_KEY, "0");') < restoreSource.indexOf('localStorage.setItem(STORE_KEY, serialized);'), "import must disable food sharing before publishing restored data");
});

test("failed backup restore rolls food consent back and next v2 payload keeps food details", () => {
  const previous = { settings: { ha: { url: "https://ha.example", token: "kept-secret" } }, sessions: [], fuelDays: { "2026-12-31": { entries: [{ n: "oats", k: 250, p: 10, c: 40, f: 5 }] } } };
  const priorRaw = JSON.stringify(previous), incoming = { settings: { ha: {} }, sessions: [], fuelDays: {} };
  const store = new Map([["app", priorRaw], ["summary", "1"], ["food", "1"], ["accepted", "https://ha.example"]]);
  let appReads = 0;
  const localStorage = {
    getItem(key) {
      if (key === "app") {
        appReads++;
        // The imported value is present, but fail its read-after-write check to exercise real rollback.
        if (appReads === 4) return "readback-mismatch";
      }
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); }
  };
  const context = makeContext({
    S: previous, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "summary", SUMMARY_FOOD_ENABLED_KEY: "food", SUMMARY_V2_ACCEPTED_KEY: "accepted", BACKUP_RECOVERY_KEY: "recovery",
    SUMMARY_SOURCE_KEY: "source", SUMMARY_UPDATED_KEY: "updated", summaryEnabled: true, summaryFoodEnabled: true, summaryV2AcceptedUrl: "https://ha.example",
    backupRestoreExpectedRaw: priorRaw, backupRestoreConflict: false, summaryInFlight: false, summaryTimer: null, summaryPending: null, summaryDayTimer: null, recTimer: null, recAgain: false,
    localStorage, URL, isRecord: value => value !== null && typeof value === "object" && !Array.isArray(value),
    blank: () => ({ settings: { ha: { url: "", token: "", cache: null, autoPush: false } } }), setSummaryStatus() {}, summaryData: () => ({}),
    clearTimeout() {}, today: () => "2026-12-31"
  });
  vm.runInContext([
    "commitBackupImport", "summaryFoodOptedIn", "summaryReceiverAddress", "summaryV2Accepted", "summaryTransport", "summaryPayload"
  ].map(declaration).join("\n"), context);
  assert.throws(() => context.commitBackupImport(incoming), /Restored data could not be verified.*current data was rolled back/i);
  assert.equal(store.get("app"), priorRaw);
  assert.equal(store.get("summary"), "1");
  assert.equal(store.get("food"), "1", "food consent is restored, not left off after failed import");
  assert.equal(context.summaryFoodEnabled, true);
  assert.equal(context.S, previous, "the prior in-memory app state remains active");

  const data = {
    last_workout_date: null, last_workout_type: null, workouts_this_week: 0, workout_goal: 2,
    sleep_date: null, sleep_hours: null, nutrition_date: "2026-12-31", calories: 250, protein: 10,
    food_log: { window_days: 7, truncated: false, entries: [{ date: "2026-12-31", name: "oats", kcal: 250, protein_g: 10, carbs_g: 40, fat_g: 5 }] }
  };
  const payload = JSON.parse(JSON.stringify(context.summaryPayload("device", "2026-12-31T11:00:00.000Z", data)));
  assert.equal(payload.version, 2);
  assert.equal(payload.data.food_log.entries[0].name, "oats", "next v2 snapshot keeps private food log instead of clearing remote history");
});

test("backup restore refuses saved-state changes since preview", () => {
  const context = makeContext({
    S: { settings: { ha: { url: "", token: "" } } }, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled",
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
      return { status, ok: status >= 200 && status < 300, text: async () => status === 409 ? JSON.stringify({ error: "schema_downgrade" }) : "", headers: { get: () => "application/json" } };
    },
    Promise
  });
  vm.runInContext(declaration("haFetch"), context);
  await context.haFetch("/api/glute_log_health/summary", { method: "POST", body: JSON.stringify({ data: { protein: 20 } }) });
  assert.equal(requests[0].url, "https://ha.example/api/glute_log_health/summary");
  assert.equal(requests[0].opts.headers.Authorization, "Bearer secret-token");
  assert.doesNotMatch(requests[0].opts.body, /secret-token|ha\.example/);
  await assert.rejects(context.haFetch("/api/glute_log_health/summary"), /401/);
  await assert.rejects(context.haFetch("/api/glute_log_health/summary"), error => /summary \(409 conflict\)/i.test(error.message) && error.code === "schema_downgrade");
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
  const context = makeContext({ S: state, STORE_KEY: "app", SUMMARY_ENABLED_KEY: "enabled", SUMMARY_FOOD_ENABLED_KEY: "food-enabled", BACKUP_RECOVERY_KEY: "recovery", backupRestoreExpectedRaw: old, backupRestoreConflict: false, localStorage, clearTimeout() {}, summaryTimer: null, summaryPending: null, isRecord: x => x !== null && typeof x === "object" && !Array.isArray(x), blank: () => ({ settings: { ha: {} } }) });
  vm.runInContext(declaration("commitBackupImport"), context);
  assert.throws(() => context.commitBackupImport({ settings: { ha: {} } }), /changed while restore/i);
  assert.equal(store.get("app"), newer);
  assert.equal(store.get("restore-blocked"), "1", "uncertain rollback blocks sync instead of risking an empty v2 snapshot");
  assert.equal(store.get("enabled"), "0", "fail-closed path disables summary transport until details are re-consented");
  assert.equal(JSON.parse(store.get("recovery")).state.sessions[0].date, "old");
});
