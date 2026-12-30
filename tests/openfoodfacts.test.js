"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const start = html.indexOf("  var FuelFood =");
const end = html.indexOf("\n  var REST_SECONDS", start);
assert.notEqual(start, -1, "FuelFood helper exists");
assert.notEqual(end, -1, "FuelFood helper ends before app state");
const helperContext = vm.createContext({});
vm.runInContext(html.slice(start, end) + "\nthis.FuelFood = FuelFood;", helperContext);
const FuelFood = helperContext.FuelFood;
const foods = FuelFood.openFoodFactsProducts([
  { code: "5000159484695", name: "Beans", brand: "Example", kcal: 82.4, protein: 4.5, carbs: 12.2, fat: null, basis: "100g" },
  { code: "5000159484696", name: "Oat drink", brand: "Example", kcal: 45, protein: 1, carbs: 6.5, fat: 1.5, basis: "100ml" },
  { code: "5000159484697", name: "Missing basis", kcal: 10, protein: 1, carbs: 2, fat: 3 },
  { code: "bad", name: "Ignore", kcal: 10, protein: 1, carbs: 2, fat: 3, basis: "100g" },
  { code: "5000159484698", name: "Zero", kcal: 0, protein: 0, carbs: 0, fat: 0, basis: "100g" }
]);
assert.equal(foods.length, 3);
assert.equal(foods[0].url, "https://world.openfoodfacts.org/product/5000159484695");
assert.equal(foods[0].kcal, 82.4);
assert.equal(foods[0].fat, null, "unknown fat stays null");
assert.equal(foods[1].basis, "100ml", "liquid basis is preserved");
assert.equal(foods[2].kcal, 0, "real zero remains zero");
const scaled = FuelFood.portion(foods[0], 75);
assert.equal(scaled.kcal, 61.8);
assert.equal(scaled.protein, 3.38);
assert.equal(scaled.carbs, 9.15);
assert.equal(scaled.fat, null);
const scaledMl = FuelFood.portion(foods[1], 200);
assert.equal(scaledMl.kcal, 90);
assert.equal(scaledMl.protein, 2);
assert.equal(FuelFood.portion(foods[0], 0), null);
assert.equal(FuelFood.openFoodFactsProducts(Array.from({ length: 12 }, (_, i) => ({ code: String(5000000000000 + i), name: "Food", basis: "100g" }))).length, 10);

// Block physically impossible declared macro values and an explicit conservative energy ceiling.
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", protein: 100, carbs: 0, fat: 0, kcal: 900 }))), []);
assert.match(FuelFood.plausibilityIssues({ basis: "100g", protein: 100.1, carbs: null, fat: 0, kcal: 0 })[0], /exceeds 100 g/);
assert.match(FuelFood.plausibilityIssues({ basis: "100ml", protein: 0, carbs: 0, fat: 0, kcal: 900.1 })[0], /exceeds the conservative 900 kcal ceiling/);
assert.match(FuelFood.plausibilityIssues({ basis: "100g", protein: 40, carbs: 40, fat: 20.1 })[0], /combined protein, carbohydrate, and fat/);
const oatsIssue = FuelFood.plausibilityIssues({ basis: "100g", kcal: 1.543, protein: 12.1, carbs: 56.1, fat: 8.4 });
assert.equal(oatsIssue.length, 1);
assert.match(oatsIssue[0], /at least 50 kcal below a rough minimum of 178.4 kcal/);
assert.match(oatsIssue[0], /verify the pack, including any fibre\/polyols/);
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 130, protein: 5, carbs: 50, fat: 10 }))), [], "a plausible lower energy value within 50 kcal of the conservative rough floor is not flagged");
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 110.01, protein: 5, carbs: 50, fat: 10 }))), [], "a gap below the explicit 50 kcal threshold is not flagged");
assert.match(FuelFood.plausibilityIssues({ basis: "100g", kcal: 110, protein: 5, carbs: 50, fat: 10 })[0], /at least 50 kcal below/, "the exact threshold is flagged for pack verification");
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 0, protein: null, carbs: null, fat: null }))), [], "unknown macros do not become zero-based evidence");
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 50, protein: 0, carbs: null, fat: 0 }))), [], "partial known zero macros are handled without inventing missing values");
assert.equal(FuelFood.openFoodFactsProducts([{ code: "5000159484699", name: "Impossible", basis: "100g", protein: 120 }])[0].plausibilityIssues.length, 2);
assert.equal(FuelFood.packagedLogName(foods[0], 75), "OFF 5000159484695 · Example Beans · 75 g");
assert.match(FuelFood.packagedLogName(foods[1], 250), /250 ml$/, "liquid unit persists in legacy food-name field");
assert.ok(FuelFood.packagedLogName({ code: "12345678", name: "x".repeat(500), basis: "100g" }, 2000).length <= 80);

assert.match(html, /if \(t\.closest\("#packaged-search"\)\) \{ searchPackaged\(\); return; \}/);
assert.match(html, /if \(e\.key === "Enter" && e\.target && e\.target\.id === "packaged-search-query"\)/);
assert.match(html, /Nothing is logged until you review a portion and press Add food/);
assert.match(html, /Search-a-licious API/);
assert.equal((html.match(/function packagedLookupHtml\(/g) || []).length, 1, "there is one current packaged lookup renderer");
assert.match(html, /function updatePackagedLookupDom\(\)/);
assert.doesNotMatch(html, /function searchPackaged\(\)[\s\S]{0,1500}\brender\(\);/, "network UI updates do not rerender and wipe the food-entry form");
assert.match(html, /if \(searchId !== packagedSearchId \|\| tab !== 'fuel'\) return;/, "stale or off-tab responses are ignored");
assert.match(html, /function cancelPackagedSearch\(\)/);

// Mock the exact async UI helpers: request completion updates only the lookup containers,
// preserves an unsaved manual entry, resolves newer searches first, and ignores stale replies.
const functionStart = html.indexOf("  function packagedResultsHtml() {");
const functionEnd = html.indexOf("  function viewFuel() {", functionStart);
assert.ok(functionStart >= 0 && functionEnd > functionStart, "packaged UI helper block exists once");
const pending = [];
const fields = {
  "packaged-search-query": { value: "beans" },
  "packaged-search-status": { textContent: "", hidden: true },
  "packaged-search-results": { innerHTML: "" }
};
const mockContext = vm.createContext({
  FuelFood,
  S: { settings: { ha: { url: "https://ha.example/", token: "test-token" } }, fuelDays: {} },
  packagedLookup: { query: "", items: [], status: "", busy: false },
  packagedSearchId: 0,
  packagedSearchController: null,
  tab: "fuel",
  fuelDraft: null,
  renderCount: 0,
  render() { mockContext.renderCount++; },
  toast(message) { mockContext.lastToast = message; },
  summarySecure: () => true,
  document: { getElementById: id => fields[id], querySelector: selector => selector === '[data-packaged-amount="0"]' ? { value: "250" } : null },
  fetch: (url, options) => new Promise(resolve => pending.push({ resolve, url, options })),
  AbortController,
  strictNum: Number,
  r1: n => Math.round(n * 10) / 10,
  esc: s => String(s).replace(/[&<>"']/g, "_")
});
vm.runInContext(html.slice(functionStart, functionEnd) + "\nthis.runSearch = searchPackaged; this.cancelSearch = cancelPackagedSearch; this.reviewProduct = reviewPackagedProduct; this.updateResults = updatePackagedLookupDom; this.getDraft = () => fuelDraft; this.setDraft = value => { fuelDraft = value; }; this.getState = () => ({ lookup: packagedLookup, id: packagedSearchId, controller: packagedSearchController });", mockContext);
function response(name, code) {
  return { status: 200, ok: true, json: async () => ({ products: [{ code, name, brand: "Mock", basis: "100ml", kcal: 80, protein: 4, carbs: 12, fat: 1 }] }) };
}
function settle() { return new Promise(resolve => setImmediate(resolve)); }
(async () => {
  fields["packaged-search-query"].value = "beans";
  mockContext.runSearch();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].url, "https://ha.example/api/glute_log_health/openfoodfacts?search_terms=beans");
  assert.equal(pending[0].options.headers.Authorization, "Bearer test-token");
  fields["fuel-k"] = { value: "unsaved calorie entry" };

  fields["packaged-search-query"].value = "oats";
  mockContext.runSearch();
  assert.equal(pending.length, 2, "new search can supersede an in-flight request");
  pending[1].resolve(response("Oats newer", "5000000000002"));
  await settle();
  assert.match(fields["packaged-search-results"].innerHTML, /Oats newer/);
  pending[0].resolve(response("Beans stale", "5000000000001"));
  await settle();
  assert.doesNotMatch(fields["packaged-search-results"].innerHTML, /Beans stale/);
  assert.equal(fields["fuel-k"].value, "unsaved calorie entry", "async lookup never replaces the manual fuel form");
  assert.equal(mockContext.renderCount, 0, "async lookup performs targeted DOM updates, not app render");
  mockContext.reviewProduct(0);
  assert.match(mockContext.getDraft().name, /250 ml$/, "reviewed drink portion is carried into the food draft");
  assert.equal(mockContext.getDraft().k, 200, "review scales from the declared per-100-ml basis");
  assert.deepEqual(JSON.parse(JSON.stringify(mockContext.S.fuelDays)), {}, "review stages values without logging or persisting them");

  const suspectOats = FuelFood.openFoodFactsProducts([{ code: "5060338033496", name: "Oats", basis: "100g", kcal: 1.543, protein: 12.1, carbs: 56.1, fat: 8.4 }])[0];
  mockContext.packagedLookup.items = [suspectOats];
  mockContext.updateResults();
  assert.match(fields["packaged-search-results"].innerHTML, /Cannot review or log this source result yet/);
  assert.match(fields["packaged-search-results"].innerHTML, /178.4 kcal from the known macros/);
  assert.match(fields["packaged-search-results"].innerHTML, /disabled>Review portion/);
  mockContext.setDraft(null);
  mockContext.reviewProduct(0);
  assert.equal(mockContext.getDraft(), null, "direct review handler also blocks a result with low-kcal mismatch");
  assert.match(mockContext.lastToast, /Verify against the label and enter corrected values manually/);
  assert.match(html, /enter verified values in the manual food fields/);

  fields["packaged-search-query"].value = "milk";
  mockContext.runSearch();
  const leaving = pending[2];
  mockContext.cancelSearch();
  mockContext.tab = "today";
  leaving.resolve(response("Milk stale after navigation", "5000000000003"));
  await settle();
  assert.doesNotMatch(fields["packaged-search-results"].innerHTML, /Milk stale after navigation/);
  console.log("openfoodfacts: basis, plausibility blocks, persisted portion units, single renderer, and mocked async DOM/race/navigation checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
