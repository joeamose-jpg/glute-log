"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(require.resolve("../index.html"), "utf8");
const app = html.slice(html.indexOf("<script>\n") + 8, html.indexOf("</script>", html.indexOf("<script>\n")));
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "missing function " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end < 0 ? app.length : end);
}
const logs = [];
const c = vm.createContext({
  S: {}, workoutDraft: null, workoutEditId: null, fuelDate: "2026-12-31",
  today: () => "2026-12-31", weekKey: d => d >= "2026-12-28" ? "current" : "prior", perWeek: () => 3,
  summaryDateOk: d => /^2026-12-(?:[0-2][0-9]|3[01])$/.test(d),
  latestRecord: xs => xs.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1) || null,
  chronological: (a, b) => a.date.localeCompare(b.date),
  summaryFoodOptedIn: () => false, summaryOptedIn: () => false, summaryFoodLog: () => ({ entries: [] }),
  fuelEntriesFor: d => c.S.fuelDays?.[d]?.entries || [], fuelCanMutate: () => true, fuelNeedsReconcile: () => false,
  addDays: (d, n) => { const v = new Date(d + "T12:00:00Z"); v.setUTCDate(v.getUTCDate() + n); return v.toISOString().slice(0, 10); },
  fuelId: (() => { let n = 0; return () => "fx" + (++n); })(),
  fuelHasDayLog: d => Object.prototype.hasOwnProperty.call(c.S.dayLog || {}, d),
  fuelTotals: es => es.reduce((t, x) => ({ k: t.k + (Number(x.k) || 0), p: t.p + (Number(x.p) || 0) }), { k: 0, p: 0 }),
  r0: Math.round, r1: x => Math.round(x * 10) / 10,
  validFuelDate: () => true, validRecordDate: () => true,
  strictNum: x => x === "" ? null : Number.isFinite(Number(x)) ? Number(x) : null,
  validRating: () => true, planEx: () => ({ id: "e1", name: "New definition", unit: "sec", side: false, cue: "", videoUrl: "" }),
  routineById: () => ({ id: "r1", name: "Renamed routine" }),
  render: () => {}, save: () => { logs.push("save"); }, sortHistory: () => {}, checkBadges: () => {}, scheduleReconcile: () => {},
  toast: x => logs.push(x), newRecordId: () => "new", fmtDate: x => x,
  window: { confirm: () => c.confirmAnswer }
});
vm.runInContext([
  declaration("nextType"), declaration("customProgressionText"), declaration("summaryData"), declaration("summaryPreviewText"),
  declaration("copyPreviousDayFoods"), declaration("updDay"), declaration("logEntry"),
  declaration("beginWorkoutEdit"), declaration("saveHistoricalWorkout"), declaration("removeMeasurements")
].join("\n"), c, { filename: "correctness-regressions-source.js" });

// C sessions do not steer the next standard workout A/B.
c.S = { sessions: [{ type: "B", date: "2026-12-30" }, { type: "C", date: "2026-12-31" }] };
assert.equal(c.nextType(), "A");

// Routine advice reflects its own targets; historical logs are not falsely compared to unstored targets.
c.S.sessions = [];
let advice = c.customProgressionText({ id: "e1", unit: "reps" }, { sets: 4, lo: 6, hi: 9 });
assert.match(advice, /4 sets of 6–9 reps/);
c.S.sessions = [{ date: "2026-12-30", ex: [{ id: "e1", sets: [{ reps: 9, load: 5 }] }] }];
advice = c.customProgressionText({ id: "e1", unit: "reps" }, { sets: 4, lo: 6, hi: 9 });
assert.match(advice, /Historical routine targets were not saved/);
assert.doesNotMatch(advice, /Every target set reached|add reps or load gradually/);
assert.match(advice, /progression advice for this entry is unavailable/);

// Summary wire shape remains A/B-only for last type/date while C contributes to total.
c.S = { sessions: [{ type: "A", date: "2026-12-20" }, { type: "B", date: "2026-12-30" }, { type: "C", date: "2026-12-31" }], sleep: {}, fuelDays: {} };
let summary = c.summaryData();
assert.equal(summary.last_workout_type, "B");
assert.equal(summary.last_workout_date, "2026-12-30");
assert.equal(summary.workouts_this_week, 2);
assert.match(c.summaryPreviewText(), /custom workouts count toward total; last workout type\/date above reports A\/B only/);

// Repeated copy is idempotent, including unknown-vs-known-zero nutrients.
c.S = { fuelDays: { "2026-12-30": { entries: [{ id: "source-1", n: "Snack", k: 0, p: 4, c: 0, f: 0, unknown: ["k", "c"] }, { id: "source-2", n: "Snack", k: 0, p: 4, c: 0, f: 0, unknown: ["k", "c"] }] } }, dayLog: {}, fuelReconciled: {} };
assert.equal(c.copyPreviousDayFoods(), 2);
assert.equal(c.copyPreviousDayFoods(), 0);
assert.equal(c.S.fuelDays["2026-12-31"].entries.length, 2);
assert.deepEqual(JSON.parse(JSON.stringify(c.S.fuelDays["2026-12-31"].entries.map(x => x.copiedFromId))), ["source-1", "source-2"]);
assert.deepEqual(JSON.parse(JSON.stringify(c.S.fuelDays["2026-12-31"].entries[0].unknown)), ["k", "c"]);
assert.match(html, /Repeated taps skip entries already copied from that date/);
c.S = { fuelDays: { "2026-12-30": { entries: [{ n: "Same legacy item", k: 1, p: 1, c: 0, f: 0 }, { n: "Same legacy item", k: 1, p: 1, c: 0, f: 0 }] } }, dayLog: {}, fuelReconciled: {} };
assert.equal(c.copyPreviousDayFoods(), 2, "identical legacy entries still copy as separate items");
assert.deepEqual(JSON.parse(JSON.stringify(c.S.fuelDays["2026-12-31"].entries.map(x => x.copiedFromId))), ["legacy-0", "legacy-1"]);
assert.equal(c.copyPreviousDayFoods(), 0);

// Blank manual nutrient values persist as unknown, not zero, and the HA-safe summary withholds totals.
c.S = { fuelDays: {}, dayLog: {}, fuelReconciled: {}, sessions: [], sleep: {} };
assert.equal(c.logEntry("Synthetic label", { k: null, p: 3, c: null, f: 0 }, "2026-12-31"), true);
const food = c.S.fuelDays["2026-12-31"].entries[0];
assert.deepEqual(JSON.parse(JSON.stringify(food.unknown)), ["k", "c"]);
assert.equal(food.f, 0, "explicit zero remains known zero");
assert.equal(Object.hasOwn(c.S.dayLog, "2026-12-31"), false, "unknown totals are never written as zero daily totals");
assert.equal(c.summaryData().nutrition_date, null);
assert.match(html, /Unknown nutrients may be left blank; they stay marked unknown, not zero/);

// Historical edit keeps exercise and routine snapshots even when current definitions changed.
c.S = { sessions: [{ id: "s1", date: "2026-12-20", type: "C", routineId: "r1", routineName: "Old routine", energy: 3, mot: 4, ex: [{ id: "e1", name: "Old exercise", unit: "reps", sets: [{ reps: 8, load: 0 }] }] }] };
c.beginWorkoutEdit("s1");
assert.equal(c.workoutDraft.ex[0].name, "Old exercise");
assert.equal(c.workoutDraft.ex[0].unit, "reps");
c.saveHistoricalWorkout();
assert.equal(c.S.sessions[0].ex[0].name, "Old exercise");
assert.equal(c.S.sessions[0].ex[0].unit, "reps");
assert.equal(c.S.sessions[0].routineName, "Old routine");

// Measurement removal asks first; cancel preserves state, confirm removes the date.
c.S = { measurements: [{ date: "2026-12-20", waistCm: 70 }, { date: "2026-12-21", hipCm: 90 }] };
c.confirmAnswer = false;
assert.equal(c.removeMeasurements("2026-12-20"), false);
assert.equal(c.S.measurements.length, 2);
c.confirmAnswer = true;
assert.equal(c.removeMeasurements("2026-12-20"), true);
assert.deepEqual(JSON.parse(JSON.stringify(c.S.measurements)), [{ date: "2026-12-21", hipCm: 90 }]);
console.log("correctness-regressions: snapshots, A/B sequencing, routine-specific advice, summary limits, idempotent copy, unknown nutrients, confirmed measurement removal passed");
