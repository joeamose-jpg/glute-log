"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = html.slice(html.indexOf("<script>\n") + 9, html.indexOf("</script>", html.indexOf("<script>\n")));
function declaration(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.notEqual(start, -1, "missing helper " + name);
  const end = app.indexOf("\n  function ", start + 1);
  return app.slice(start, end < 0 ? app.length : end);
}
const ingredient = { id: "c123", name: "Custom oats", k: 100, p: 20, c: 4, f: 6 };
let context;
context = vm.createContext({
  S: { customIng: [ingredient], meals: [], build: { lines: [] } },
  DEFAULT_ING: [],
  allIng: () => context.S.customIng,
  ingById: id => context.S.customIng.find(x => x.id === id) || null,
  macText: x => JSON.stringify(x)
});
vm.runInContext([
  declaration("missingIngredientIds"), declaration("ingredientDeletionBlockers"),
  declaration("sumLines"), declaration("perServing"), declaration("mealNutritionForLog"),
  declaration("mealNutritionText")
].join("\n"), context);

const originalLines = [{ id: "c123", g: 100 }];
assert.deepEqual(JSON.parse(JSON.stringify(context.sumLines(originalLines))), { k: 100, p: 20, c: 4, f: 6 });
assert.deepEqual(JSON.parse(JSON.stringify(context.mealNutritionForLog(originalLines, 2))), { k: 50, p: 10, c: 2, f: 3 });

// Reproduce legacy/broken reference after ingredient deletion: old code skipped this line -> zero totals.
context.S.customIng = [];
context.S.meals = [{ id: "m1", name: "Saved oats", lines: originalLines }];
assert.deepEqual(Array.from(context.missingIngredientIds(originalLines)), ["c123"]);
assert.equal(context.sumLines(originalLines), null, "a missing reference cannot be converted into zero totals");
assert.equal(context.mealNutritionForLog(originalLines, 1), null, "saved meal cannot obtain loggable nutrition");
assert.match(context.mealNutritionText(originalLines, 1), /Nutrition unavailable/);
assert.deepEqual(Array.from(context.ingredientDeletionBlockers("c123")), ["Saved oats"]);

// Also block deletion for an unsaved build and permit it once every reference is removed.
context.S.meals = [];
context.S.build.lines = originalLines;
assert.deepEqual(Array.from(context.ingredientDeletionBlockers("c123")), ["meal currently being built"]);
context.S.build.lines = [];
assert.deepEqual(Array.from(context.ingredientDeletionBlockers("c123")), []);

// Missing/invalid nutrition must stay invalid, but real numeric zero is valid and preserved.
context.S.customIng = [{ id: "zero", name: "Known zero", k: 0, p: 0, c: 0, f: 0 }, { id: "unknown", name: "Unknown", k: 5, p: null, c: 0, f: 0 }];
assert.deepEqual(JSON.parse(JSON.stringify(context.sumLines([{ id: "zero", g: 50 }]))), { k: 0, p: 0, c: 0, f: 0 });
assert.equal(context.sumLines([{ id: "unknown", g: 100 }]), null, "unknown macro cannot be treated as zero");
assert.equal(context.sumLines([]), null, "empty meals are not loggable zero meals");
assert.equal(context.sumLines([{ id: "zero", g: 0 }]), null, "zero amount is invalid");

// Verify the UI action paths use the guards before their write/log calls.
assert.match(app, /if \(!mealPayload\) \{ toast\(fuelMealSelection\(m, fuelMealPortionState\(m\.id\)\)\.reason/);
assert.match(app, /if \(!buildNutrition\) \{ toast\("Cannot log this meal:/);
assert.match(app, /if \(!sumLines\(S\.build\.lines\)\) \{ toast\("Cannot save this meal:/);
assert.match(app, /var blockedUses = ingredientDeletionBlockers\(idel\.dataset\.idel\);\s*if \(blockedUses\.length\) \{ toast\("Cannot remove ingredient:/);
assert.match(app, /Missing ingredient.*has no saved nutrition/s);
assert.match(app, /e\.key === "Enter".*cofid-search-query/);
assert.match(app, /firstReview\.focus\(\)/);
console.log("meal-reference: missing-reference regression, deletion blockers, zero-vs-unknown macros, and UI guards passed");
