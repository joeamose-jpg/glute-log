// Synthetic, browser-free tests for the history record operations in index.html.
// Extracts the app's actual functions; all state is synthetic and remains local to this test process.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
const scriptStart = html.indexOf("<script>\n");
const scriptEnd = html.indexOf("</script>", scriptStart);
const app = html.slice(scriptStart + 8, scriptEnd);
const context = {
  S: { sessions: [], weights: [], sleep: {}, settings: { perWeek: 2 }, intake: { date: "", entries: [] }, fuelDays: {} },
  sleepEditDate: null, sleepEditValue: "", weightEditId: null, weightEditDate: null, weightEditSt: "", weightEditLb: "", workoutEditId: null, workoutDraft: null,
  PLAN: { A: { name: "Workout A", ex: [{ id: "sq", name: "Squat", unit: "reps" }] }, B: { name: "Workout B", ex: [{ id: "row", name: "Row", unit: "reps" }] } },
  today: () => "2026-12-24",
  summaryFoodOptedIn: () => false, // Historical-record tests keep private food export disabled.
  weekKey: d => d.slice(0, 8) + "22",
  perWeek: () => 2,
  planEx(id) { return [...context.PLAN.A.ex, ...context.PLAN.B.ex].find(x => x.id === id) || null; },
  save() { context.saved = (context.saved || 0) + 1; },
  checkBadges() {}, scheduleReconcile() {}, render() {}, toast(m) { context.lastToast = m; },
  esc(s) { return String(s); }, fmtDate(s) { return s; }, kgToStLb(n) { return n.toFixed(1) + " kg"; },
  addDays(s, n) { return s; },
  Date, Math, Number, String, Object, Array, isFinite, JSON
};
vm.createContext(context);
function runBetween(from, to) {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `source section found: ${from}`);
  vm.runInContext(app.slice(a, b), context, { filename: "history/index.html" });
}
runBetween("  function strictNum(", "  function r0(");
runBetween("  function lastSession(type)", "  function lastEx(");
runBetween("  function curKg()", "  function planEx(");
runBetween("  function sleepRecordsHtml()", "  function viewLog()");
runBetween("  function summaryDateOk(", "  function summaryPayload(");
// The integrated summary now obtains nutrition through the per-day fuel store,
// with a legacy intake fallback. Extract those real app helpers as well.
runBetween("  function fuelEntriesFor(", "  function fuelHasDayLog(");

// Strict date and numeric guards; rejected writes leave state untouched.
assert.equal(context.validRecordDate("2026-02-29"), false);
assert.equal(context.validRecordDate("2026-12-25"), false);
assert.equal(context.validRecordDate("2026-12-24"), true);
assert.equal(context.strictNum("7.5"), 7.5);
assert.equal(context.strictNum("7hours"), null);
assert.equal(context.upsertSleepRecord("2026-12-09", "7.3", null), "Enter sleep from 0.5 to 16 hours");
assert.ok(context.upsertWeightRecord("2026-12-01", "10", "2.34", null).error);
assert.equal(context.upsertSleepRecord("2026-12-25", 7, null), "Choose a real date up to today");
assert.deepEqual(JSON.parse(JSON.stringify(context.S.sleep)), {});

// Sleep upsert/edit-by-date/delete preserves unrelated days.
assert.equal(context.upsertSleepRecord("2026-12-10", "6.5", null), null);
assert.equal(context.upsertSleepRecord("2026-12-11", "8", null), null);
assert.equal(context.upsertSleepRecord("2026-12-12", "7.5", "2026-12-10"), null);
assert.deepEqual(JSON.parse(JSON.stringify(context.S.sleep)), { "2026-12-11": 8, "2026-12-12": 7.5 });
// Moving an edited sleep record onto a populated date must not silently replace it.
const beforeSleepCollision = JSON.stringify(context.S.sleep);
assert.match(context.upsertSleepRecord("2026-12-11", "6", "2026-12-12"), /already recorded/);
assert.equal(JSON.stringify(context.S.sleep), beforeSleepCollision);
context.deleteSleepRecord("2026-12-11");
assert.deepEqual(JSON.parse(JSON.stringify(context.S.sleep)), { "2026-12-12": 7.5 });
assert.ok(context.sleepRecordsHtml().includes("data-sleep-edit=\"2026-12-12\""));

// Weight validation, stable ID editing, chronological order, same-date upsert and delete.
assert.ok(context.upsertWeightRecord("2026-12-01", "10", "14", null).error);
assert.ok(context.upsertWeightRecord("2026-12-01", "10", "2", null).record);
assert.equal(context.upsertWeightRecord("2026-12-26", "10", "2", null).error, "Choose a real date up to today");
assert.equal(context.S.weights.length, 1);
const weightId = context.S.weights[0].id;
context.upsertWeightRecord("2026-12-20", "11", "0", null);
assert.deepEqual(context.S.weights.map(w => w.date), ["2026-12-01", "2026-12-20"]);
const editedWeight = context.upsertWeightRecord("2026-12-15", "10", "4", weightId);
assert.equal(editedWeight.record.id, weightId);
assert.deepEqual(context.S.weights.map(w => w.date), ["2026-12-15", "2026-12-20"]);
assert.equal(context.S.weights.at(-1).kg, context.S.weights[1].kg);
context.deleteWeightRecord(weightId);
assert.deepEqual(context.S.weights.map(w => w.date), ["2026-12-20"]);
assert.ok(context.weightRecordsHtml().includes("data-weight-edit="));
// Moving an edited weigh-in onto another populated date must not silently delete that record.
context.S.weights = [
  { id: "weight-move", date: "2026-12-01", kg: 50 },
  { id: "weight-keep", date: "2026-12-20", kg: 56 }
];
const beforeWeightCollision = JSON.stringify(context.S.weights);
const collision = context.upsertWeightRecord("2026-12-20", "10", "4", "weight-move");
assert.match(collision.error, /already exists/);
assert.equal(JSON.stringify(context.S.weights), beforeWeightCollision);

// Workout create/edit by ID validates all measurements and re-sorts history.
context.S.sessions = [
  { id: "later", date: "2026-12-20", type: "B", energy: 4, mot: 3, ex: [{ id: "row", name: "Row", unit: "reps", sets: [{ reps: 8, load: 2 }] }] },
  { id: "older", date: "2026-12-01", type: "A", energy: null, mot: null, ex: [{ id: "sq", name: "Squat", unit: "reps", sets: [{ reps: 8, load: 0 }] }] }
];
context.sortHistory();
context.workoutEditId = null;
context.workoutDraft = { date: "2026-12-10", type: "A", energy: "5", mot: "", ex: [{ id: "sq", name: "Squat", unit: "reps", sets: [{ reps: "10", load: "2.5" }] }] };
context.saveHistoricalWorkout();
assert.deepEqual(context.S.sessions.map(s => s.date), ["2026-12-01", "2026-12-10", "2026-12-20"]);
const added = context.S.sessions.find(s => s.date === "2026-12-10");
assert.equal(added.energy, 5); assert.equal(added.mot, null); assert.equal(added.ex[0].sets[0].load, 2.5);
const keepId = added.id;
context.workoutEditId = keepId;
context.workoutDraft = { date: "2026-12-22", type: "B", energy: "2", mot: "4", ex: [{ id: "row", name: "Row", unit: "reps", sets: [{ reps: "12", load: "3" }] }] };
context.saveHistoricalWorkout();
const moved = context.S.sessions.find(s => s.id === keepId);
assert.equal(moved.date, "2026-12-22"); assert.equal(moved.type, "B"); assert.equal(moved.ex[0].sets[0].reps, 12);
const beforeInvalid = JSON.stringify(context.S.sessions);
context.workoutEditId = keepId;
context.workoutDraft = { date: "2026-12-23", type: "A", energy: "", mot: "", ex: [{ id: "sq", name: "Squat", unit: "reps", sets: [{ reps: "1.5", load: "0" }] }] };
context.saveHistoricalWorkout();
assert.equal(JSON.stringify(context.S.sessions), beforeInvalid);
assert.match(context.lastToast, /reps\/seconds and load/);
assert.equal(context.summaryData().last_workout_date, "2026-12-22");
assert.equal(context.summaryData().last_workout_type, "B");
context.deleteWorkoutRecord(keepId);
assert.ok(!context.S.sessions.some(s => s.id === keepId));
assert.deepEqual(context.S.sessions.map(s => s.date), ["2026-12-01", "2026-12-20"]);
// Read paths must still choose chronological latest when legacy/imported arrays are out of order.
context.S.sessions.reverse();
context.S.weights = [{ id: "weight-new", date: "2026-12-20", kg: 56 }, { id: "weight-old", date: "2026-12-01", kg: 52 }];
assert.equal(context.lastSession("B").date, "2026-12-20");
assert.equal(context.nextType(), "A");
assert.equal(context.curKg(), 56);
assert.equal(context.summaryData().last_workout_date, "2026-12-20");
// Integrated nutrition summary reads the current day's itemized fuel data,
// without changing any sleep, weight, or workout records.
const historySnapshot = JSON.stringify({ sessions: context.S.sessions, weights: context.S.weights, sleep: context.S.sleep });
context.S.fuelDays = { "2026-12-24": { entries: [
  { n: "Synthetic oats", k: 250, p: 12.25, c: 30, f: 6 },
  { n: "Synthetic soya", k: 40, p: 3.25, c: 4, f: 1 }
] } };
let integratedSummary = context.summaryData();
assert.equal(integratedSummary.nutrition_date, "2026-12-24");
assert.equal(integratedSummary.calories, 290);
assert.equal(integratedSummary.protein, 15.5);
assert.equal(JSON.stringify({ sessions: context.S.sessions, weights: context.S.weights, sleep: context.S.sleep }), historySnapshot);
// Existing legacy intake fallback still works when no per-day fuel record exists.
context.S.fuelDays = {};
context.S.intake = { date: "2026-12-24", entries: [{ k: 110, p: 8.25, c: 10, f: 2 }] };
integratedSummary = context.summaryData();
assert.equal(integratedSummary.calories, 110);
assert.equal(integratedSummary.protein, 8.3);
context.workoutDraft = null; context.workoutEditId = null;
assert.ok(context.workoutFormHtml().includes("workout-new"));
console.log("PASS: historical sleep/weight/workout CRUD, validation, identity, order and summary tests");
