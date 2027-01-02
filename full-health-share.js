(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FullHealthShare = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  var MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
  // Reserve room for the GitHub document envelope and ensure the reader's whole-document cap.
  var MAX_BYTES = MAX_DOCUMENT_BYTES - 1024;
  var FULL_KEYS = ["sessions", "weights", "measurements", "drafts", "exerciseLibrary", "routines", "intake", "fuelDays", "fuelReconciled", "dayLog", "sleep", "meals", "customIng", "build", "badges", "settings"];
  var ROOT_SKIP = ["manualBusy", "pushed", "savedAt"];
  var food = { id: "string?", n: "string!", k: "number!", p: "number!", c: "number!", f: "number!", unknown: ["macroKey"], source: "string?", copiedFromDate: "string?", copiedFromId: "string?" };
  var set = { reps: "number!", load: "number!" };
  var exerciseRecord = { id: "string!", name: "string!", unit: "unit!", sets: [set] };
  var schemas = {
    session: { id: "string!", date: "string!", type: "workoutType!", energy: "nullableNumber!", mot: "nullableNumber!", routineId: "string?", routineName: "string?", ex: [exerciseRecord] },
    weight: { date: "string!", kg: "number!", id: "string?" },
    measurement: { date: "string!", waistCm: "nullableNumber?", hipCm: "nullableNumber?", id: "string?" },
    draft: { date: "string!", energy: "nullableNumber?", mot: "nullableNumber?", ex: { map: [ { done: "boolean!", reps: "string!", load: "string!" } ] } },
    library: { id: "string!", name: "string!", cue: "string!", unit: "unit!", side: "boolean!", category: "string!", sets: "number!", lo: "number!", hi: "number!", videoUrl: "string!" },
    routineItem: { exerciseId: "string!", sets: "number!", lo: "number!", hi: "number!" },
    routine: { id: "string!", name: "string!", items: ["routineItem"] },
    intake: { date: "string!", entries: [food] },
    fuelDay: { entries: [food] },
    dayTotals: { k: "number!", p: "number!" },
    mealLine: { id: "string!", g: "number!" },
    meal: { id: "string!", name: "string!", servings: "number!", lines: ["mealLine"], favorite: "boolean!" },
    ingredient: { id: "string!", name: "string!", k: "number!", p: "number!", c: "number!", f: "number!", sourceCoFIDCode: "string?" },
    buildLine: { id: "string!", g: "number!" },
    build: { name: "string!", servings: "number!", lines: ["buildLine"], editId: "nullableString!" },
    settings: { kcal: "nullableNumber?", protein: "nullableNumber?", perWeek: "number!" },
    summary: { last_workout_date: "nullableString!", last_workout_type: "nullableString!", workouts_this_week: "number!", workout_goal: "number!", sleep_date: "nullableString!", sleep_hours: "nullableNumber!", nutrition_date: "nullableString!", calories: "nullableNumber!", protein: "nullableNumber!", food_log: { window_days: "number!", truncated: "boolean!", entries: [{ date: "string!", name: "string!", kcal: "nullableNumber!", protein_g: "nullableNumber!", carbs_g: "nullableNumber!", fat_g: "nullableNumber!" }] } }
  };
  function fail(path, reason) { throw new Error("Full health sharing stopped: " + path + " " + reason + ". Review the saved data or update the app; nothing was sent."); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function rec(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  function primitive(value, type, path) {
    var optional = type.charAt(type.length - 1) === "?"; if (optional) type = type.slice(0, -1);
    if (value === undefined && optional) return undefined;
    if (type === "nullableNumber") { if (value === null || typeof value === "number" && isFinite(value)) return value; fail(path, "has an invalid number"); }
    if (type === "nullableString") { if (value === null || typeof value === "string") return value; fail(path, "has invalid text"); }
    if (type === "number") { if (typeof value === "number" && isFinite(value)) return value; fail(path, "has an invalid number"); }
    if (type === "string") { if (typeof value === "string") return value; fail(path, "has invalid text"); }
    if (type === "boolean") { if (typeof value === "boolean") return value; fail(path, "has an invalid flag"); }
    if (type === "unit") { if (value === "reps" || value === "sec") return value; fail(path, "has an invalid unit"); }
    if (type === "workoutType") { if (value === "A" || value === "B" || value === "C") return value; fail(path, "has an invalid workout type"); }
    if (type === "macroKey") { if (["k", "p", "c", "f"].indexOf(value) >= 0) return value; fail(path, "has an invalid nutrient marker"); }
    fail(path, "has an unsupported value");
  }
  function clean(value, spec, path) {
    if (typeof spec === "string" && schemas[spec]) spec = schemas[spec];
    if (typeof spec === "string") return primitive(value, spec, path);
    if (Array.isArray(spec)) {
      if (!Array.isArray(value)) fail(path, "must be a list");
      return value.map(function (item, i) { return clean(item, spec[0], path + "[" + i + "]"); });
    }
    if (spec && spec.map) {
      if (!rec(value)) fail(path, "must be a record");
      var mapped = Object.create(null);
      Object.keys(value).forEach(function (key) { if (key === "__proto__" || key === "constructor" || key === "prototype") fail(path, "contains an unsafe key"); mapped[key] = clean(value[key], spec.map, path + "." + key); });
      return mapped;
    }
    if (!rec(value)) fail(path, "must be a record");
    var out = Object.create(null), allowed = Object.keys(spec);
    Object.keys(value).forEach(function (key) { if (allowed.indexOf(key) < 0) fail(path + "." + key, "is not an approved health-data field"); });
    allowed.forEach(function (key) {
      var field = spec[key], required = typeof field === "string" && field.charAt(field.length - 1) === "!";
      if (required) field = field.slice(0, -1);
      if (!own(value, key)) { if (required) fail(path + "." + key, "is missing"); return; }
      var v = clean(value[key], field, path + "." + key); if (v !== undefined) out[key] = v;
    });
    return out;
  }
  function cleanMap(value, schemaName, path, keyCheck) {
    if (!rec(value)) fail(path, "must be a record");
    var out = Object.create(null);
    Object.keys(value).forEach(function (key) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") fail(path, "contains an unsafe key");
      if (keyCheck && !keyCheck(key)) fail(path + "." + key, "has an invalid record key");
      out[key] = typeof schemaName === "function" ? schemaName(value[key], path + "." + key) : clean(value[key], schemas[schemaName], path + "." + key);
    });
    return out;
  }
  function dateKey(key) { return /^\d{4}-\d\d-\d\d$/.test(key) && !isNaN(Date.parse(key + "T00:00:00Z")) && new Date(key + "T00:00:00Z").toISOString().slice(0, 10) === key; }
  function cleanFullHealth(state) {
    if (!rec(state)) fail("state", "is not a record");
    var allowedRoot = FULL_KEYS.concat(ROOT_SKIP);
    Object.keys(state).forEach(function (key) { if (allowedRoot.indexOf(key) < 0) fail("state." + key, "is an unknown field; refusing to discard possible private data"); });
    FULL_KEYS.forEach(function (key) { if (!own(state, key)) fail("state." + key, "is missing"); });
    var out = Object.create(null);
    out.sessions = clean(state.sessions, ["session"], "sessions");
    out.weights = clean(state.weights, [{ date: "string!", kg: "number!", id: "string?" }], "weights");
    out.measurements = clean(state.measurements, [{ date: "string!", waistCm: "nullableNumber?", hipCm: "nullableNumber?", id: "string?" }], "measurements");
    out.measurements.forEach(function (row, i) { if (row.waistCm == null && row.hipCm == null) fail("measurements[" + i + "]", "must include at least one value"); });
    out.drafts = cleanMap(state.drafts, "draft", "drafts");
    Object.keys(out.drafts).forEach(function (key) { if (key !== "A" && key !== "B") fail("drafts." + key, "has an invalid workout type"); });
    out.exerciseLibrary = clean(state.exerciseLibrary, ["library"], "exerciseLibrary");
    out.routines = clean(state.routines, ["routine"], "routines");
    out.intake = clean(state.intake, "intake", "intake");
    out.fuelDays = cleanMap(state.fuelDays, "fuelDay", "fuelDays", dateKey);
    out.fuelReconciled = cleanMap(state.fuelReconciled, function (v, path) { if (["keep", "replace", "itemized"].indexOf(v) < 0) fail(path, "has an invalid reconciliation value"); return v; }, "fuelReconciled", dateKey);
    out.dayLog = cleanMap(state.dayLog, "dayTotals", "dayLog", dateKey);
    out.sleep = cleanMap(state.sleep, function (v, path) { return primitive(v, "number", path); }, "sleep", dateKey);
    out.meals = clean(state.meals, ["meal"], "meals");
    out.customIng = clean(state.customIng, ["ingredient"], "customIng");
    out.build = clean(state.build, "build", "build");
    out.badges = cleanMap(state.badges, function (v, path) { return primitive(v, "string", path); }, "badges");
    // The source settings object is scanned for unknown keys, but the known HA object is intentionally never read/copied.
    if (!rec(state.settings)) fail("settings", "must be a record");
    Object.keys(state.settings).forEach(function (key) { if (["kcal", "protein", "perWeek", "ha"].indexOf(key) < 0) fail("settings." + key, "is an unknown field; refusing to discard possible private data"); });
    var approvedSettings = { kcal: state.settings.kcal, protein: state.settings.protein, perWeek: state.settings.perWeek };
    out.settings = clean(approvedSettings, "settings", "settings");
    return out;
  }
  function byteLength(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }
  function buildPayload(summary, sourceId, updatedAt, state) {
    if (!rec(summary)) fail("summary", "is unavailable");
    var summaryKeys = ["last_workout_date", "last_workout_type", "workouts_this_week", "workout_goal", "sleep_date", "sleep_hours", "nutrition_date", "calories", "protein", "food_log"];
    Object.keys(summary).forEach(function (key) { if (summaryKeys.indexOf(key) < 0) fail("summary." + key, "is not an approved summary field"); });
    var rawSummary = Object.create(null);
    summaryKeys.forEach(function (key) { if (own(summary, key)) rawSummary[key] = summary[key]; });
    if (!own(rawSummary, "food_log")) rawSummary.food_log = { window_days: 7, truncated: false, entries: [] };
    var cleanSummary = clean(rawSummary, schemas.summary, "summary");
    var payload = { version: 3, source_id: sourceId, updated_at: updatedAt, data: cleanSummary };
    payload.data.full_health = cleanFullHealth(state);
    var serialized = JSON.stringify(payload), bytes = byteLength(serialized);
    if (bytes > MAX_BYTES) throw new Error("Full health sharing stopped: snapshot exceeds 2 MB; nothing was sent. Remove or export older records before trying again.");
    return { payload: payload, json: serialized, bytes: bytes };
  }
  return { buildPayload: buildPayload, sanitize: cleanFullHealth, MAX_BYTES: MAX_BYTES, FULL_KEYS: FULL_KEYS.slice() };
}));
