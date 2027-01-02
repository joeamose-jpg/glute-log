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
const names = ["blank", "validFuelDate", "fuelId", "legacyFuelEntries", "migrateFuelState", "isRecord", "validBackupId", "validBackupDate", "backupNumber", "validateBackupState", "prepareBackupImport"];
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
  exerciseLibrary: [{ id: "e1", name: "Box squat", category: "squat", sets: 3, lo: 8, hi: 12, unit: "reps", side: false, cue: "Keep it comfortable", videoUrl: "" }],
  routines: [{ id: "r1", name: "Gentle set", items: [{ exerciseId: "e1", sets: 3, lo: 8, hi: 12 }] }, { id: "r-old", name: "Legacy hinge routine", items: [{ exerciseId: "rdl", sets: 3, lo: 8, hi: 12 }] }],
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
assert.deepEqual(JSON.parse(JSON.stringify(twice.exerciseLibrary)), original.exerciseLibrary);
assert.deepEqual(JSON.parse(JSON.stringify(twice.routines)), original.routines);
assert.deepEqual(JSON.parse(JSON.stringify(twice.measurements)), original.measurements, "optional measurements survive backup export/import");
assert.equal(twice.fuelDays["2026-12-29"].entries[1].c, 0, "zero macros remain zero after round trip");
assert.equal(twice.fuelDays["2026-12-29"].entries[2].copiedFromDate, "2026-12-28", "copy provenance survives backup/import");
assert.equal(twice.fuelDays["2026-12-29"].entries[2].copiedFromId, "older-source-id");
assert.equal(twice.settings.ha.token, "", "export/import never carries a HA token");

// Legacy backups with only intake still migrate into the canonical per-day collection.
const legacy = context.prepareBackupImport({
  sessions: [], intake: { date: "2026-12-29", entries: [{ n: "Old food", k: 100, p: 4, c: 20, f: 0 }] },
  protein: undefined, dayLog: {}, meals: [], customIng: [], settings: { ha: {} }
});
assert.deepEqual(JSON.parse(JSON.stringify(legacy.fuelDays["2026-12-29"].entries.map(e => [e.n, e.k, e.p, e.c, e.f]))), [["Old food", 100, 4, 20, 0]]);
assert.throws(() => context.prepareBackupImport({ sessions: [], exerciseLibrary: [{ id: "e2", name: "Bad", category: "squat", sets: 3, lo: 8, hi: 10, unit: "reps", side: false, cue: "", videoUrl: "javascript:alert(1)" }] }), /video link/);
assert.throws(() => context.prepareBackupImport({ sessions: [], routines: [{ id: "r2", name: "Bad", items: [{ exerciseId: "missing", sets: 3, lo: 8, hi: 10 }] }] }), /exercise reference/);
console.log("backup-roundtrip: legacy compatibility, custom routines/exercises, unsafe-link rejection, food history and JSON round trip passed");
