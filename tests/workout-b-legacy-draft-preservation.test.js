"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const scriptStart = html.indexOf("<script>\n");
const app = html.slice(scriptStart + 8, html.indexOf("</script>", scriptStart));
const context = vm.createContext({ S: { exerciseLibrary: [], sessions: [] }, render() {}, today: () => "2027-01-02" });
vm.runInContext(fs.readFileSync(path.join(root, "data", "workout-library.js"), "utf8"), context);
const planStart = app.indexOf("  var EXERCISE_VIDEO_IDS = {");
const planEnd = app.indexOf("  var STAGE_NAME =", planStart);
vm.runInContext(app.slice(planStart, planEnd), context);
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "application helper found: " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end === -1 ? app.length : end);
}
["allExercises", "planEx", "emptyDraftSets", "draftRowsAreBlank", "ensureDraftExercise", "planForDraft", "unfinishedDraftAfterSession", "finishSession"].forEach(name => vm.runInContext(declaration(name), context));
context.num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

const emptyLegacyRows = [
  { reps: "", load: "", done: false },
  { reps: "", load: "", done: false },
  { reps: "", load: "", done: false }
];
const emptyDraft = {
  date: "2027-01-02", energy: 4, mot: 3,
  ex: { rdl: JSON.parse(JSON.stringify(emptyLegacyRows)), hip: [{ reps: "11", load: "8", done: false }] }
};
const emptyLegacyBefore = JSON.stringify(emptyDraft.ex.rdl);
const otherEntryBefore = JSON.stringify(emptyDraft.ex.hip);
const emptyPlan = context.planForDraft("B", emptyDraft);
assert.ok(emptyPlan.ex.some(e => e.id === "sys_brdl_v1"), "the new bilateral movement is available for today's draft");
assert.ok(!emptyPlan.ex.some(e => e.id === "rdl"), "known-empty legacy rows do not displace today's new movement");
assert.equal(emptyDraft.ex.sys_brdl_v1.length, 3, "missing bilateral rows are initialized");
assert.equal(JSON.stringify(emptyDraft.ex.rdl), emptyLegacyBefore, "hidden old blank rows remain stored unchanged");
assert.equal(JSON.stringify(emptyDraft.ex.hip), otherEntryBefore, "other workout rows and values remain unchanged");
assert.equal(emptyDraft.energy, 4);
assert.equal(emptyDraft.mot, 3);

const partialBilateral = [{ reps: "7", load: "2", done: false }];
const partialDraft = { date: "2027-01-02", ex: { rdl: [{ reps: "", load: "", done: false }, { reps: "8", load: "4", done: false }], sys_brdl_v1: partialBilateral } };
const partialLegacyBefore = JSON.stringify(partialDraft.ex.rdl);
const partialBilateralBefore = JSON.stringify(partialDraft.ex.sys_brdl_v1);
const partialPlan = context.planForDraft("B", partialDraft);
assert.ok(partialPlan.ex.some(e => e.id === "rdl") && partialPlan.ex.some(e => e.id === "sys_brdl_v1"), "a nonblank unfinished legacy exercise and today's new move are both shown");
assert.equal(JSON.stringify(partialDraft.ex.rdl), partialLegacyBefore, "partial per-side data remains byte-for-byte equivalent");
assert.equal(JSON.stringify(partialDraft.ex.sys_brdl_v1), partialBilateralBefore, "existing new-movement draft rows are not replaced");
assert.ok(partialPlan.ex.find(e => e.id === "rdl").side, "the legacy section retains per-side semantics");
assert.equal(partialPlan.ex.find(e => e.id === "sys_brdl_v1").side, false, "the new section uses total-rep semantics");

// Finish a mixed draft: completed sets are saved under their own IDs/semantics, while
// typed-but-unfinished values remain available in a same-day residual draft.
const historical = { id: "old-history", date: "2026-12-30", type: "B", energy: null, mot: null, ex: [{ id: "rdl", sets: [{ reps: 12, load: 5 }] }] };
const historicalBefore = JSON.stringify(historical);
const draft = {
  date: "2027-01-02", energy: 5, mot: 4,
  ex: {
    rdl: [{ reps: "10", load: "5", done: true }, { reps: "7", load: "3", done: false }, { reps: "", load: "", done: false }],
    sys_brdl_v1: [{ reps: "9", load: "4", done: true }, { reps: "", load: "", done: false }, { reps: "", load: "", done: false }],
    unrelated: [{ reps: "6", load: "2", done: false }]
  }
};
const unfinishedLegacyBefore = JSON.stringify(draft.ex.rdl[1]);
const unrelatedBefore = JSON.stringify(draft.ex.unrelated);
context.S = { sessions: [historical], drafts: { B: draft } };
context.viewType = "B";
context.draftFor = type => context.S.drafts[type];
context.sortHistory = () => {};
context.nextType = () => "A";
context.save = () => {};
context.toast = () => {};
context.checkBadges = () => {};
context.scheduleReconcile = () => {};
context.window = { scrollTo() {} };
context.finishSession();
const saved = context.S.sessions.find(s => s.date === "2027-01-02");
assert.ok(saved, "a finished session is recorded");
assert.deepEqual(JSON.parse(JSON.stringify(saved.ex.map(e => e.id).sort())), ["rdl", "sys_brdl_v1"], "legacy and bilateral sets are logged separately");
assert.equal(saved.ex.find(e => e.id === "rdl").sets[0].reps, 10, "legacy set reps remain per-side source data");
assert.equal(saved.ex.find(e => e.id === "rdl").sets[0].load, 5);
assert.equal(saved.ex.find(e => e.id === "sys_brdl_v1").sets[0].reps, 9, "bilateral reps are saved under the new ID");
assert.equal(saved.ex.find(e => e.id === "sys_brdl_v1").sets[0].load, 4);
assert.equal(JSON.stringify(historical), historicalBefore, "finishing today's workout does not alter past sessions");
const residual = context.S.drafts.B;
assert.ok(residual, "typed unfinished values remain in a same-day residual draft");
assert.equal(JSON.stringify(residual.ex.rdl[1]), unfinishedLegacyBefore, "unticked legacy reps/load are preserved exactly");
assert.equal(JSON.stringify(residual.ex.unrelated), unrelatedBefore, "unrelated draft rows remain untouched");
assert.equal(residual.ex.rdl[0].reps, "", "already-saved legacy reps are not offered for accidental duplicate logging");
assert.equal(residual.ex.sys_brdl_v1[0].reps, "", "already-saved bilateral reps are not offered for accidental duplicate logging");
assert.equal(residual.energy, 5);
assert.equal(residual.mot, 4);
assert.ok(context.planForDraft("B", residual).ex.some(e => e.id === "rdl"), "the remaining unfinished legacy move stays visible");

const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
assert.match(sw, /CACHE_NAME = CACHE_PREFIX \+ '2\.0\.3'/, "the app-shell cache version is bumped");
console.log("workout-b-legacy-draft-preservation: blank/partial drafts, history, finish-session semantics, and cache version passed");
