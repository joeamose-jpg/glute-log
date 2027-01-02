"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const scriptStart = html.indexOf("<script>\n");
const scriptEnd = html.indexOf("</script>", scriptStart);
const app = html.slice(scriptStart + 8, scriptEnd);
const context = vm.createContext({ S: { exerciseLibrary: [], sessions: [] }, render() {} });
vm.runInContext(fs.readFileSync(path.join(root, "data", "workout-library.js"), "utf8"), context);
const planStart = app.indexOf("  var EXERCISE_VIDEO_IDS = {");
const planEnd = app.indexOf("  var STAGE_NAME =", planStart);
assert.ok(planStart >= 0 && planEnd > planStart, "workout plan source found");
vm.runInContext(app.slice(planStart, planEnd), context);
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "application helper found: " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end === -1 ? app.length : end);
}
["allExercises", "planEx", "planForDraft", "stageOf", "beginWorkoutEdit"].forEach(name => vm.runInContext(declaration(name), context));

const workoutB = JSON.parse(JSON.stringify(context.PLAN.B));
const brdl = workoutB.ex.find(exercise => exercise.id === "brdl");
assert.ok(brdl, "Workout B uses the new bilateral exercise ID");
assert.equal(brdl.name, "Backpack Romanian deadlift");
assert.equal(brdl.sets, 3);
assert.equal(brdl.lo, 8);
assert.equal(brdl.hi, 12);
assert.equal(brdl.side, false, "the target is total reps, not reps per side");
["backpack in front", "soften your knees", "push your hips back", "neutral spine", "close to your legs", "stand tall"].forEach(cue => assert.ok(brdl.cue.includes(cue), "cue includes: " + cue));
assert.equal(Object.hasOwn(context.EXERCISE_VIDEO_IDS, "rdl"), false, "the mismatched single-leg clip is no longer offered");
assert.equal(Object.hasOwn(context.EXERCISE_VIDEO_IDS, "brdl"), false, "no unverified clip is attached to the bilateral movement");
assert.equal(workoutB.ex.some(exercise => exercise.id === "rdl"), false, "legacy single-leg move is not in the default plan");

const legacy = JSON.parse(JSON.stringify(context.LEGACY_EXERCISES[0]));
assert.equal(legacy.id, "rdl");
assert.equal(legacy.side, true);
assert.equal(legacy.name, "Single-leg Romanian deadlift");
const oldRoutine = context.WorkoutLibrary.normalizeRoutine({ id: "r-old", name: "Old hinge", items: [{ exerciseId: "rdl", sets: 3, lo: 8, hi: 12 }] }, context.allExercises());
assert.equal(JSON.parse(JSON.stringify(oldRoutine)).items[0].exerciseId, "rdl", "saved routine still resolves to its original exercise ID");
assert.equal(context.planEx("rdl").side, true, "legacy routine side semantics remain intact");
assert.equal(context.planEx("brdl").side, false);

// Old device-local workout rows remain read-only until the user chooses to edit/save.
const historical = { id: "s-old", date: "2026-12-30", type: "B", energy: null, mot: null, ex: [{ id: "rdl", name: "Single-leg Romanian deadlift", unit: "reps", sets: [{ reps: 10, load: 5 }] }] };
const historicalBefore = JSON.stringify(historical);
context.S.sessions = [historical];
context.beginWorkoutEdit("s-old");
assert.equal(JSON.stringify(historical), historicalBefore, "opening an old workout does not rewrite its device-local record");
assert.equal(context.workoutDraft.ex[0].id, "rdl");
assert.equal(context.workoutDraft.ex[0].side, true, "historical edit retains per-side semantics");

// Preserve a current unfinished draft from the old build, including its original per-side data.
const legacyDraft = { date: "2027-01-02", ex: { rdl: [{ reps: "10", load: "5", done: true }] } };
const legacyDraftBefore = JSON.stringify(legacyDraft);
const legacyDraftPlan = JSON.parse(JSON.stringify(context.planForDraft("B", legacyDraft)));
assert.ok(legacyDraftPlan.ex.some(exercise => exercise.id === "rdl"));
assert.equal(JSON.stringify(legacyDraft), legacyDraftBefore, "draft compatibility does not mutate stored entries");
const freshPlan = JSON.parse(JSON.stringify(context.planForDraft("B", { ex: { brdl: [] } })));
assert.ok(freshPlan.ex.some(exercise => exercise.id === "brdl"), "new drafts use the bilateral exercise");

// Per-side history must not be mistaken for total-rep progression on the new movement.
context.S.sessions = [{ type: "B", ex: [{ id: "rdl", sets: [{ reps: 12, load: 0 }, { reps: 12, load: 0 }, { reps: 12, load: 0 }] }] }];
assert.equal(context.stageOf(context.planEx("rdl")).stage, 2, "legacy history still informs its original progression");
assert.equal(context.stageOf(context.planEx("brdl")).stage, 1, "new total-rep exercise starts with its own progression");
console.log("workout-b-backpack-rdl: bilateral target/cues, wrong-video removal, legacy routines/history/drafts, and progression semantics passed");
