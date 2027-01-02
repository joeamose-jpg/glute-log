"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const scriptStart = html.indexOf("<script>\n");
const scriptEnd = html.indexOf("</script>", scriptStart);
const app = html.slice(scriptStart + 8, scriptEnd);
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "missing backup helper: " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end === -1 ? app.length : end);
}
const context = vm.createContext({ console, today: () => "2026-12-30", URL });
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "data", "workout-library.js"), "utf8"), context);
const planStart = app.indexOf("  var EXERCISE_VIDEO_IDS = {");
const planEnd = app.indexOf("  var STAGE_NAME =", planStart);
vm.runInContext(app.slice(planStart, planEnd), context);
const names = ["blank", "validFuelDate", "fuelId", "legacyFuelEntries", "migrateFuelState", "isRecord", "validBackupId", "validBackupDate", "backupNumber", "newRecordId", "migrateReservedExerciseCollision", "chronological", "sortHistory", "allExercises", "loadLocal", "validateBackupState", "prepareBackupImport"];
vm.runInContext(names.map(declaration).join("\n"), context);

// Current-format export/import path: existing itemized history, legacy summary, saved favorite,
// and custom ingredients survive a JSON export/parse and the production prepareBackupImport.
const original = {
  sessions: [
    { id: "s1", date: "2026-12-28", type: "A", energy: null, mot: null, ex: [{ id: "ex1", name: "Squat", unit: "reps", sets: [{ reps: 8, load: 20 }] }] },
    { id: "s2", date: "2026-12-29", type: "B", energy: null, mot: null, ex: [{ id: "rdl", name: "Single-leg Romanian deadlift", unit: "reps", sets: [{ reps: 10, load: 5 }] }, { id: "ex2", name: "Bridge", unit: "reps", sets: [{ reps: 10, load: 0 }] }] },
    { id: "s3", date: "2026-12-30", type: "C", routineId: "r1", routineName: "Gentle set", energy: 4, mot: 3, ex: [{ id: "e1", name: "Box squat", unit: "reps", sets: [{ reps: 9, load: 0 }] }] }
  ],
  weights: [], measurements: [{ date: "2026-12-28", waistCm: 76.5, hipCm: null }], drafts: { B: { date: "2026-12-30", energy: null, mot: null, ex: { rdl: [{ reps: "10", load: "5", done: true }] } } }, sleep: {}, badges: {}, manualBusy: {}, pushed: {},
  intake: { date: "", entries: [] },
  fuelDays: { "2026-12-29": { entries: [{ id: "f1", n: "Spinach, baby, raw · 75 g", k: 12, p: 1.95, c: 0.15, f: 0.45, source: "CoFID estimate" }, { id: "f2", n: "Salt · 1 g", k: 0, p: 0, c: 0, f: 0 }, { id: "f3", n: "Unknown label", k: 0, p: 0, c: 0, f: 0, unknown: ["k"], source: "No calorie value recorded", copiedFromDate: "2026-12-28", copiedFromId: "older-source-id" }] } },
  fuelReconciled: { "2026-12-29": "keep" }, dayLog: { "2026-12-29": { k: 23, p: 1.1 } },
  meals: [{ id: "m1", name: "Spinach snack", servings: 1, favorite: true, lines: [{ id: "spinach", g: 75 }] }],
  customIng: [{ id: "c1", name: "Custom food", k: 10, p: 2, c: 3, f: 1 }],
  exerciseLibrary: [{ id: "e1", name: "Box squat", category: "squat", sets: 3, lo: 8, hi: 12, unit: "reps", side: false, cue: "Keep it comfortable", videoUrl: "" }, { id: "brdl", name: "My imported RDL", category: "hinge", sets: 3, lo: 8, hi: 12, unit: "reps", side: true, cue: "My old custom move", videoUrl: "" }],
  routines: [{ id: "r1", name: "Gentle set", items: [{ exerciseId: "e1", sets: 3, lo: 8, hi: 12 }] }, { id: "r-old", name: "Legacy hinge routine", items: [{ exerciseId: "rdl", sets: 3, lo: 8, hi: 12 }] }, { id: "r-brdl", name: "My custom routine", items: [{ exerciseId: "brdl", sets: 3, lo: 8, hi: 12 }] }],
  build: { name: "", servings: 1, lines: [], editId: null },
  settings: { kcal: 2000, protein: 120, perWeek: 2, ha: { url: "", token: "", cache: null, autoPush: false } },
  savedAt: 123
};
const exported = JSON.parse(JSON.stringify(original));
exported.settings.ha.token = "";
exported.settings.ha.cache = null;
const once = context.prepareBackupImport(JSON.parse(JSON.stringify(exported)));
const secondExport = JSON.parse(JSON.stringify(once));
secondExport.settings.ha.token = "";
secondExport.settings.ha.cache = null;
const twice = context.prepareBackupImport(JSON.parse(JSON.stringify(secondExport)));
assert.deepEqual(JSON.parse(JSON.stringify(twice.sessions)), original.sessions, "A/B and custom routine history stay intact");
assert.deepEqual(JSON.parse(JSON.stringify(twice.drafts)), original.drafts, "unfinished per-side workout drafts survive backup round trip");
assert.deepEqual(JSON.parse(JSON.stringify(twice.fuelDays)), original.fuelDays);
assert.deepEqual(JSON.parse(JSON.stringify(twice.fuelReconciled)), original.fuelReconciled);
assert.deepEqual(JSON.parse(JSON.stringify(twice.dayLog)), original.dayLog);
assert.deepEqual(JSON.parse(JSON.stringify(twice.meals)), original.meals);
assert.deepEqual(JSON.parse(JSON.stringify(twice.customIng)), original.customIng);
assert.deepEqual(JSON.parse(JSON.stringify(twice.exerciseLibrary)), original.exerciseLibrary, "pre-existing custom brdl IDs remain user exercises after default-ID strategy changes");
assert.deepEqual(JSON.parse(JSON.stringify(twice.routines)), original.routines, "pre-existing custom-brdl routines keep their exercise reference");
assert.deepEqual(JSON.parse(JSON.stringify(twice.measurements)), original.measurements, "optional measurements survive backup export/import");
assert.equal(twice.fuelDays["2026-12-29"].entries[1].c, 0, "zero macros remain zero after round trip");
assert.equal(twice.fuelDays["2026-12-29"].entries[2].copiedFromDate, "2026-12-28", "copy provenance survives backup/import");
assert.equal(twice.fuelDays["2026-12-29"].entries[2].copiedFromId, "older-source-id");
assert.equal(twice.settings.ha.token, "", "export/import never carries a HA token");

// Legacy validators accepted arbitrary user IDs, so explicitly exercise a collision with the new
// reserved ID. Import remaps the custom exercise and all old references before normalization.
const collisionBackup = context.prepareBackupImport({
  exerciseLibrary: [{ id: "sys_brdl_v1", name: "My old custom hinge", category: "hinge", sets: 2, lo: 6, hi: 10, unit: "reps", side: true, cue: "Old custom cue", videoUrl: "" }],
  sessions: [{ id: "s-collision", date: "2026-12-29", type: "B", energy: null, mot: null, ex: [{ id: "sys_brdl_v1", name: "My old custom hinge", unit: "reps", sets: [{ reps: 8, load: 4 }] }] }],
  drafts: { B: { date: "2026-12-30", energy: null, mot: null, ex: { sys_brdl_v1: [{ reps: "8", load: "4", done: true }] } } },
  routines: [{ id: "r-collision", name: "Old custom hinge routine", items: [{ exerciseId: "sys_brdl_v1", sets: 2, lo: 6, hi: 10 }] }]
});
const remappedCustom = collisionBackup.exerciseLibrary.find(e => e.name === "My old custom hinge");
assert.ok(remappedCustom && remappedCustom.id !== "sys_brdl_v1" && /^e\d/.test(remappedCustom.id), "collision gets a fresh ID from the existing custom-ID mechanism");
assert.equal(collisionBackup.routines[0].items[0].exerciseId, remappedCustom.id, "custom routine reference follows collision remap");
assert.equal(collisionBackup.sessions[0].ex[0].id, remappedCustom.id, "historical custom workout reference follows collision remap");
assert.equal(collisionBackup.drafts.B.ex[remappedCustom.id][0].reps, "8", "unfinished draft data follows collision remap");
assert.equal(Object.hasOwn(collisionBackup.drafts.B.ex, "sys_brdl_v1"), false, "old draft key is removed only after its entries are copied");
assert.equal(collisionBackup.exerciseLibrary[0].name, "My old custom hinge", "collision migration keeps the user's exercise unchanged");

// Device-local startup takes the same collision path before normalization and persists the remap
// only through the normal verified storage write, retaining every old record and set.
let localRaw = JSON.stringify({
  sessions: [{ id: "s-local", date: "2026-12-29", type: "B", energy: null, mot: null, ex: [{ id: "sys_brdl_v1", name: "Local custom hinge", unit: "reps", sets: [{ reps: 7, load: 3 }] }] }],
  weights: [], drafts: { B: { date: "2026-12-30", energy: null, mot: null, ex: { sys_brdl_v1: [{ reps: "7", load: "3", done: true }] } } },
  exerciseLibrary: [{ id: "sys_brdl_v1", name: "Local custom hinge", category: "hinge", sets: 2, lo: 6, hi: 10, unit: "reps", side: true, cue: "Keep my movement", videoUrl: "" }],
  routines: [{ id: "r-local", name: "Local routine", items: [{ exerciseId: "sys_brdl_v1", sets: 2, lo: 6, hi: 10 }] }]
});
const storage = { getItem: key => key === "hermes-glute-log-v1" ? localRaw : null, setItem: (key, value) => { if (key === "hermes-glute-log-v1") localRaw = String(value); } };
context.localStorage = storage; context.STORE_KEY = "hermes-glute-log-v1"; context.lastSeenStoredRaw = null;
context.localReadFailed = false; context.S = context.blank(); context.setLastSaveMessage = () => {}; context.setLocalSaveStatus = () => {};
context.safeStorageWrite = (store, key, value) => { store.setItem(key, value); return { ok: true }; };
const originalFuelMigration = context.migrateFuelState;
context.migrateFuelState = () => false;
context.loadLocal(true);
context.migrateFuelState = originalFuelMigration;
const localState = JSON.parse(localRaw);
const localId = localState.exerciseLibrary[0].id;
assert.ok(localId !== "sys_brdl_v1", "device-local colliding custom exercise gets a new ID before library normalization");
assert.equal(localState.routines[0].items[0].exerciseId, localId, "device-local saved routine follows the ID remap");
assert.equal(localState.sessions[0].ex[0].id, localId, "device-local history follows the ID remap");
assert.equal(localState.sessions[0].ex[0].sets[0].reps, 7, "device-local workout sets remain unchanged");
assert.equal(localState.drafts.B.ex[localId][0].reps, "7", "device-local draft entries follow the ID remap");



// Legacy backups with only intake still migrate into the canonical per-day collection.
const legacy = context.prepareBackupImport({
  sessions: [], intake: { date: "2026-12-29", entries: [{ n: "Old food", k: 100, p: 4, c: 20, f: 0 }] },
  protein: undefined, dayLog: {}, meals: [], customIng: [], settings: { ha: {} }
});
assert.deepEqual(JSON.parse(JSON.stringify(legacy.fuelDays["2026-12-29"].entries.map(e => [e.n, e.k, e.p, e.c, e.f]))), [["Old food", 100, 4, 20, 0]]);
assert.throws(() => context.prepareBackupImport({ sessions: [], exerciseLibrary: [{ id: "e2", name: "Bad", category: "squat", sets: 3, lo: 8, hi: 10, unit: "reps", side: false, cue: "", videoUrl: "javascript:alert(1)" }] }), /video link/);
assert.throws(() => context.prepareBackupImport({ sessions: [], routines: [{ id: "r2", name: "Bad", items: [{ exerciseId: "missing", sets: 3, lo: 8, hi: 10 }] }] }), /exercise reference/);
console.log("backup-roundtrip: legacy compatibility, custom routines/exercises, unsafe-link rejection, food history and JSON round trip passed");
