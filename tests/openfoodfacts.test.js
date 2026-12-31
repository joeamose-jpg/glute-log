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

// Search text becomes quoted plain terms plus a fixed UK filter, never raw query syntax.
assert.equal(FuelFood.searchAliciousQuery("  Heinz baked-beans! "), '"Heinz baked beans" AND countries:"en:united-kingdom"');
assert.equal(FuelFood.searchAliciousQuery('Beans " OR:* (AND) x'), '"Beans OR AND" AND countries:"en:united-kingdom"');
assert.equal(FuelFood.searchAliciousQuery("Salt & Vinegar No Fish Fillets"), '"Salt Vinegar No Fish Fillets" AND countries:"en:united-kingdom"', "critical negation words survive sanitization inside the phrase");
assert.equal(FuelFood.searchAliciousQuery("!!!"), "");
assert.doesNotMatch(FuelFood.searchAliciousQuery("x".repeat(80)), /x{41}/, "each token is capped at 40 characters");
assert.equal(FuelFood.searchAliciousQuery(Array(12).fill("word").join(" ")).split(' AND countries:')[0].replace(/^"|"$/g, "").split(" ").length, 10, "at most 10 search tokens are sent");

// Realistic Search-a-licious hits, explicit basis handling, nulls, zeros, and kJ fallback.
const direct = FuelFood.searchAliciousProducts({ hits: [
  { code: "5000159484695", product_name: "Baked beans", product_name_en: "Baked beans (English)", brands: ["Brand A", "Brand B"], nutrition_data_per: "100g", nutriments: { "energy-kcal_100g": 82.4, "energy-kj_100g": 344, proteins_100g: 4.5, carbohydrates_100g: 12.2, fat_100g: 0 } },
  { code: "5000159484696", product_name_en: "Oat drink", brands: "Example", nutrition_data_per: "100ml", nutriments: { "energy-kj_100ml": 188, proteins_100ml: 1, carbohydrates_100ml: 6.5, fat_100ml: 1.5 } },
  { code: "5000159484697", product_name: "Missing unit", nutriments: { "energy-kcal_100g": 10 } },
  { code: "5000159484698", product_name: "Unknown unit", nutrition_data_per: "portion", nutriments: { "energy-kcal_100g": 10 } },
  { code: "5000159484699", product_name: "Missing nutrients", nutrition_data_per: "100g", nutriments: { "energy-kcal_100g": null, proteins_100g: null, carbohydrates_100g: 0, fat_100g: "not-a-number" } }
] });
assert.equal(direct.length, 5, "identified products remain selectable even before nutrition details are fetched");
assert.equal(direct[0].brand, "Brand A, Brand B");
assert.equal(direct[0].basis, null);
assert.equal(direct[0].requiresDetails, true);
assert.equal(direct[0].kcal, null, "search-hit nutrition is never trusted or borrowed");
assert.equal(direct[1].name, "Oat drink", "English product-name fallback is used");
assert.equal(direct[1].basis, null, "basis waits for detail input_sets");
assert.equal(direct[2].kcal, null, "missing basis search data remains unknown");
assert.equal(FuelFood.searchAliciousProducts({ hits: [{ code: "5000159484700", product_name: "Other basis only", nutrition_data_per: "100g", nutriments: { "energy-kcal_100ml": 8, proteins_100ml: 1 } }] })[0].kcal, null, "search nutriments are ignored until source and units are verified");
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.searchAliciousProducts({ hits: "not-an-array" }))), []);

// Realistic v3.5 product fixtures: separate prepared and as-sold packaging input sets.
const asSoldDetail = {
  product: { code: "4088600474021", product_name: "Salt & Vinegar No Fish Fillets", nutrition: {
    input_sets: [
      { source: "packaging", preparation: "prepared", per: "100g", per_quantity: 100, per_unit: "g", nutrients: { "energy-kcal": { value: 190, unit: "kcal" }, proteins: { value: 4, unit: "g" }, carbohydrates: { value: 22, unit: "g" }, fat: { value: 8, unit: "g" } } },
      { source: "packaging", preparation: "as_sold", per: "100g", per_quantity: 100, per_unit: "g", nutrients: { "energy-kcal": { value: 213, unit: "kcal" }, proteins: { value: 3.3, unit: "g" }, carbohydrates: { value: 27.7, unit: "g" }, fat: { value: 9.2, unit: "g" } }
      }
    ], aggregated_set: { preparation: "prepared", nutrients: { "energy-kcal": { value: 190, unit: "kcal" } } }
  } }
};
const exactProduct = FuelFood.openFoodFactsAsSold(asSoldDetail, "4088600474021");
assert.equal(exactProduct.ok, true);
assert.deepEqual(JSON.parse(JSON.stringify(exactProduct.product)), { code: "4088600474021", basis: "100g", kcal: 213, kcalReason: null, protein: 3.3, carbs: 27.7, fat: 9.2, preparation: "as sold" }, "prepared and aggregated nutrition are not mixed into label as-sold values");

const per250ml = FuelFood.openFoodFactsAsSold({ product: { code: "5013665118060", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "serving", per_quantity: 250, per_unit: "ml", nutrients: { "energy-kcal": { value: 88, unit: "kcal" }, proteins: { value: 1.2, unit: "g" }, carbohydrates: { value: 14.5, unit: "g" }, fat: { value: 1.1, unit: "g" } } }
] } } }, "5013665118060");
assert.equal(per250ml.ok, true);
assert.equal(per250ml.product.basis, "100ml");
assert.equal(per250ml.product.kcal, 35.2, "only an explicit serving quantity and ml unit permit normalization");
assert.equal(per250ml.product.protein, 0.48);
assert.ok(Math.abs(per250ml.product.carbs - 5.8) < 1e-9);
assert.ok(Math.abs(per250ml.product.fat - 0.44) < 1e-9);

// Captured live v3.5 100ml product shape: explicit as-sold serving is 250 ml.
const liveOat = FuelFood.openFoodFactsAsSold({ product: { code: "5013665118060", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "serving", per_quantity: 250, per_unit: "ml", nutrients: {
    "energy-kcal": { unit: "kcal", value: 76, value_computed: 76.2, value_string: "76" },
    "energy-kj": { unit: "kJ", value_computed: 322.6 },
    carbohydrates: { unit: "g", value: 15, value_string: "15" }, fat: { unit: "g", value: 1, value_string: "1" }, proteins: { unit: "g", value: 1.8, value_string: "1.8" }
  } }
] } } }, "5013665118060");
assert.equal(liveOat.ok, true);
assert.equal(liveOat.product.basis, "100ml");
assert.ok(Math.abs(liveOat.product.kcal - 30.4) < 1e-9, "value_computed is not mistaken for a source kcal value");
assert.equal(liveOat.product.kcalReason, null, "consistent explicit kcal and kJ do not produce a warning");
const kjOnly = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000006", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kj": { value: 418.4, unit: "kJ" }, proteins: { value: 3, unit: "g" } } }
] } } }, "5000000000006");
assert.ok(Math.abs(kjOnly.product.kcal - 100) < 1e-9, "valid kJ-only packaging value is converted without inventing nutrition");
assert.equal(kjOnly.product.kcalReason, null);
assert.ok(Math.abs(liveOat.product.protein - 0.72) < 1e-9);
assert.equal(liveOat.product.carbs, 6);
assert.equal(liveOat.product.fat, 0.4);

const screenshotLive = FuelFood.openFoodFactsAsSold({ product: { code: "4088600474021", product_name: "Salt & Vinegar No Fish Fillets", nutrition: { input_sets: [
  { source: "packaging", preparation: "prepared", per: "100g", per_quantity: 100, per_unit: "g", nutrients: { "energy-kcal": { unit: "kcal", value: 251 }, proteins: { unit: "g", value: 2.9 } } },
  { source: "packaging", preparation: "as_sold", per: "100g", per_quantity: 100, per_unit: "g", nutrients: { "energy-kcal": { unit: "kcal", value: 213 }, "energy-kj": { unit: "kJ", value: 1048 }, proteins: { unit: "g", value: 3.3 }, carbohydrates: { unit: "g", value: 27.7 }, fat: { unit: "g", value: 9.2 } } },
  { source: "estimate", preparation: "as_sold", per: "100g", per_quantity: 100, per_unit: "g", nutrients: { proteins: { unit: "g", value: 99 } } }
] } } }, "4088600474021");
assert.equal(screenshotLive.ok, true);
assert.equal(screenshotLive.product.basis, "100g");
assert.equal(screenshotLive.product.kcal, null, "live as-sold kcal is withheld because same input set has inconsistent 213 kcal and 1048 kJ");
assert.match(screenshotLive.product.kcalReason, /kcal and kJ values disagree/, "kcal/kJ disagreement has a precise explanation");
assert.deepEqual(JSON.parse(JSON.stringify({ protein: screenshotLive.product.protein, carbs: screenshotLive.product.carbs, fat: screenshotLive.product.fat })), { protein: 3.3, carbs: 27.7, fat: 9.2 }, "explicit as-sold package macros are used, not prepared/estimated values");

const ambiguousBasis = { product: { code: "5000000000001", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "serving", per_quantity: 100, per_unit: "g", nutrients: { proteins: { value: 3, unit: "g" } } }
] } } };
assert.equal(FuelFood.openFoodFactsAsSold(ambiguousBasis, "5000000000001").ok, true, "explicit serving quantity and matching mass unit are sufficient to derive a per-100 basis");
assert.equal(FuelFood.openFoodFactsAsSold({ product: { code: "5000000000001", nutrition: { input_sets: [ { source: "packaging", preparation: "as_sold", per: "serving", per_unit: "g", nutrients: { proteins: { value: 3, unit: "g" } } } ] } } }, "5000000000001").ok, false, "missing serving quantity is never guessed");
assert.equal(FuelFood.openFoodFactsAsSold({ product: { code: "5000000000001", nutrition_data_per: "100ml", nutriments: { "energy-kcal_100g": 213, proteins_100g: 3.3 }, nutrition: { input_sets: [] } } }, "5000000000001").ok, false, "top-level 100g suffixes are never relabelled as 100ml");
assert.equal(FuelFood.openFoodFactsAsSold({ product: { code: "5000000000001", nutrition: { input_sets: [ { source: "packaging", preparation: "as_sold", per: "100g", per_unit: "ml", per_quantity: 100, nutrients: { proteins: { value: 3, unit: "g" } } } ] } } }, "5000000000001").ok, false, "mismatched basis and unit fail closed");
assert.equal(FuelFood.openFoodFactsAsSold({ product: { code: "5000000000001", nutrition: { input_sets: [ { source: "packaging", preparation: "prepared", per: "100g", nutrients: { proteins: { value: 3, unit: "g" } } } ], aggregated_set: { preparation: "as_sold" } } } }, "5000000000001").ok, false, "prepared or aggregated data is never a substitute for as-sold packaging data");
assert.equal(FuelFood.openFoodFactsAsSold(asSoldDetail, "5000000000002").ok, false, "wrong product detail response is rejected");

const weirdValues = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000003", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100ml", per_unit: "ml", nutrients: { "energy-kcal": { value: 0, unit: "kcal" }, proteins: { value: "n/a", unit: "g" }, carbohydrates: { value: null, unit: "g" }, fat: { value: 0, unit: "g" } } }
] } } }, "5000000000003");
assert.equal(weirdValues.ok, true);
assert.equal(weirdValues.product.kcal, 0, "explicit zero remains zero");
assert.equal(weirdValues.product.protein, null, "mixed or non-numeric values remain unknown");
assert.equal(weirdValues.product.carbs, null, "null values remain unknown");
assert.equal(weirdValues.product.fat, 0);
const conflicting = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000004", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 100, unit: "kcal" }, proteins: { value: 3, unit: "g" } } },
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 100, unit: "kcal" }, proteins: { value: 5, unit: "g" } } }
] } } }, "5000000000004");
assert.equal(conflicting.ok, true);
assert.equal(conflicting.product.protein, null, "conflicting duplicate values fail closed per nutrient");
assert.equal(conflicting.product.kcal, 100, "consistent duplicate energy values remain usable");
const conflictingCalories = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000007", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 100, unit: "kcal" }, proteins: { value: 3, unit: "g" } } },
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 120, unit: "kcal" }, proteins: { value: 3, unit: "g" } } }
] } } }, "5000000000007");
assert.equal(conflictingCalories.product.kcal, null);
assert.match(conflictingCalories.product.kcalReason, /Conflicting calorie values/);
const missingCalories = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000008", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { proteins: { value: 3, unit: "g" } } }
] } } }, "5000000000008");
assert.equal(missingCalories.product.kcal, null);
assert.match(missingCalories.product.kcalReason, /No as-sold calorie value was provided/);
const invalidCalories = FuelFood.openFoodFactsAsSold({ product: { code: "5000000000009", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 100, unit: "joules" }, proteins: { value: 3, unit: "g" } } }
] } } }, "5000000000009");
assert.equal(invalidCalories.product.kcal, null);
assert.match(invalidCalories.product.kcalReason, /invalid value or unit/);
assert.equal(FuelFood.openFoodFactsAsSold({ product: { code: "5000000000005", nutrition: { input_sets: [
  { source: "packaging", preparation: "as_sold", per: "100g", nutrients: { "energy-kcal": { value: 100, unit: "kcal" }, "energy-kj": { value: 1000, unit: "kJ" }, proteins: { value: 3, unit: "g" } } }
] } } }, "5000000000005").product.kcal, null, "conflicting energy units are not reconciled by guesswork");

// Block physically impossible declared macro values and an explicit conservative energy ceiling.
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", protein: 100, carbs: 0, fat: 0, kcal: 900 }))), []);
assert.match(FuelFood.plausibilityIssues({ basis: "100g", protein: 100.1, carbs: null, fat: 0, kcal: 0 })[0], /exceeds 100 g/);
assert.match(FuelFood.plausibilityIssues({ basis: "100ml", protein: 0, carbs: 0, fat: 0, kcal: 900.1 })[0], /exceeds the conservative 900 kcal ceiling/);
assert.match(FuelFood.plausibilityIssues({ basis: "100g", protein: 40, carbs: 40, fat: 20.1 })[0], /combined protein, carbohydrate, and fat/);
const oatsIssue = FuelFood.plausibilityIssues({ basis: "100g", kcal: 1.543, protein: 12.1, carbs: 56.1, fat: 8.4 });
assert.equal(oatsIssue.length, 1);
assert.match(oatsIssue[0], /at least 50 kcal below a rough minimum of 178.4 kcal/);
assert.match(oatsIssue[0], /verify the pack, including any fibre\/polyols/);
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 130, protein: 5, carbs: 50, fat: 10 }))), [], "plausible lower energy within 50 kcal of rough minimum is not flagged");
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 110.01, protein: 5, carbs: 50, fat: 10 }))), [], "a gap below the 50 kcal threshold is not flagged");
assert.match(FuelFood.plausibilityIssues({ basis: "100g", kcal: 110, protein: 5, carbs: 50, fat: 10 })[0], /at least 50 kcal below/);
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 0, protein: null, carbs: null, fat: null }))), []);
assert.deepEqual(JSON.parse(JSON.stringify(FuelFood.plausibilityIssues({ basis: "100g", kcal: 50, protein: 0, carbs: null, fat: 0 }))), []);
assert.equal(FuelFood.openFoodFactsProducts([{ code: "5000159484699", name: "Impossible", basis: "100g", protein: 120 }])[0].plausibilityIssues.length, 2);
assert.equal(FuelFood.packagedLogName(foods[0], 75), "OFF 5000159484695 · Example Beans · 75 g");
assert.match(FuelFood.packagedLogName(foods[1], 250), /250 ml$/);
assert.ok(FuelFood.packagedLogName({ code: "12345678", name: "x".repeat(500), basis: "100g" }, 2000).length <= 80);

assert.match(html, /if \(t\.closest\("#packaged-search"\)\) \{ searchPackaged\(\); return; \}/);
assert.match(html, /if \(e\.key === "Enter" && e\.target && e\.target\.id === "packaged-search-query"\)/);
assert.match(html, /Nothing is logged until you review a portion and press Add food/);
assert.match(html, /Search-a-licious API/);
assert.match(html, /sent directly to Open Food Facts/);
assert.match(html, /not saved in this app or sent to Home Assistant/);
assert.match(html, /selected product code request its detailed nutrition record/);
assert.match(html, /search or one-product details/);
assert.match(html, /waits at least 7 seconds/);
assert.equal((html.match(/function packagedLookupHtml\(/g) || []).length, 1);
assert.match(html, /function updatePackagedLookupDom\(\)/);
assert.doesNotMatch(html, /function searchPackaged\(\)[\s\S]{0,1500}\bsummarySecure\(/, "direct lookup no longer depends on HA auth or its proxy");
assert.doesNotMatch(html, /function searchPackaged\(\)[\s\S]{0,1500}Authorization/);
assert.match(html, /if \(searchId !== packagedSearchId \|\| tab !== 'fuel'\) return;/);
assert.match(html, /function cancelPackagedSearch\(\)/);

// Execute the actual async UI helpers with a direct API mock. Storage is observable and must not be written.
const functionStart = html.indexOf("  function openFoodFactsRetryWaitSeconds(response) {");
const functionEnd = html.indexOf("  function viewFuel() {", functionStart);
assert.ok(functionStart >= 0 && functionEnd > functionStart, "packaged UI helper block exists once");
const pending = [];
const timers = new Map();
let nextTimerId = 1;
let mockNow = 100000;
let storageWrites = 0;
function makeFuelNameNode() {
  return {
    isConnected: true,
    focus(options) { mockContext.focusOptions.push(options); },
    scrollIntoView(options) { mockContext.scrollOptions.push(options); mockContext.scrollTargets.push(this); }
  };
}
const fields = {
  "packaged-search-query": { value: "beans" },
  "packaged-search-status": { textContent: "", hidden: true },
  "packaged-search-results": { innerHTML: "" },
  "fuel-name": makeFuelNameNode()
};
const todayLabel = { textContent: "" };
const viewNode = {
  _innerHTML: "",
  set innerHTML(value) {
    this._innerHTML = value;
    mockContext.renderCount++;
    if (fields["fuel-name"]) fields["fuel-name"].isConnected = false;
    if (String(value).includes('id="fuel-name"')) fields["fuel-name"] = makeFuelNameNode();
  },
  get innerHTML() { return this._innerHTML; }
};
const mockContext = vm.createContext({
  FuelFood,
  S: { settings: {}, fuelDays: {} },
  packagedLookup: { query: "", items: [], status: "", busy: false },
  packagedSearchId: 0,
  packagedSearchController: null,
  packagedSearchTimeout: null,
  packagedSearchLastAt: 0,
  packagedDetailId: 0,
  packagedDetailController: null,
  packagedDetailTimeout: null,
  packagedRetryAfterAt: 0,
  tab: "fuel",
  fuelDraft: null,
  renderCount: 0,
  focusOptions: [],
  scrollOptions: [],
  scrollTargets: [],
  viewHandlers: {},
  reducedMotion: false,
  window: { matchMedia: () => ({ matches: mockContext.reducedMotion }) },
  viewFuel() { return '<input id="fuel-name">'; },
  today() { return "2026-12-31"; },
  fmtDate() { return "Thu, 31 Dec"; },
  toast(message) { mockContext.lastToast = message; },
  view: { addEventListener(type, handler) { mockContext.viewHandlers[type] = handler; } },
  document: {
    getElementById(id) { return id === "view" ? viewNode : id === "today-label" ? todayLabel : fields[id]; },
    querySelectorAll() { return []; },
    querySelector(selector) { return selector === '[data-packaged-amount="0"]' ? { value: "250" } : null; }
  },
  localStorage: { getItem: () => null, setItem() { storageWrites++; }, removeItem() { storageWrites++; } },
  fetch(url, options) {
    return new Promise((resolve, reject) => {
      const call = { resolve, reject, url, options };
      pending.push(call);
      if (options.signal) options.signal.addEventListener("abort", () => { const error = new Error("aborted"); error.name = "AbortError"; reject(error); });
    });
  },
  AbortController,
  Date: { now: () => mockNow, parse: value => Date.parse(value) },
  setTimeout(fn, ms) { const id = nextTimerId++; timers.set(id, { fn, ms }); return id; },
  clearTimeout(id) { timers.delete(id); },
  strictNum: Number,
  r1: n => Math.round(n * 10) / 10,
  esc: s => String(s).replace(/[&<>"']/g, "_")
});
vm.runInContext(html.slice(functionStart, functionEnd) + "\nthis.runSearch = searchPackaged; this.cancelSearch = cancelPackagedSearch; this.reviewProduct = reviewPackagedProduct; this.updateResults = updatePackagedLookupDom; this.resultsHtml = packagedResultsHtml; this.stagedHint = stagedFuelHint; this.getDraft = () => fuelDraft; this.setDraft = value => { fuelDraft = value; };", mockContext);
const renderStart = html.indexOf("  function render() {", functionEnd);
const renderEnd = html.indexOf("  function toast(msg) {", renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart, "production render function exists");
vm.runInContext(html.slice(renderStart, renderEnd) + "this.render = render;", mockContext);
assert.doesNotThrow(() => mockContext.render(), "production render completes without a missing persistence-warning function");
assert.equal(mockContext.renderCount, 1, "production render mounts the view");
assert.equal(fields["fuel-name"].isConnected, true, "render mounts the fuel-name field");
mockContext.renderCount = 0;
const clickListenerStart = html.indexOf('  view.addEventListener("click", function (e) {', functionEnd);
const clickListenerEnd = html.indexOf("\n  });", clickListenerStart) + "\n  });".length;
assert.ok(clickListenerStart >= 0 && clickListenerEnd > clickListenerStart, "delegated view click handler is located");
vm.runInContext(html.slice(clickListenerStart, clickListenerEnd), mockContext);
function response(name, code) {
  return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ hits: [{ code, product_name: name, product_name_en: name, brands: ["Mock"] }] }) };
}
function detailResponse(code) {
  return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ product: { code, nutrition: { input_sets: [
    { source: "packaging", preparation: "as_sold", per: "serving", per_quantity: 250, per_unit: "ml", nutrients: { "energy-kcal": { value: 88, unit: "kcal" }, proteins: { value: 1.2, unit: "g" }, carbohydrates: { value: 14.5, unit: "g" }, fat: { value: 1.1, unit: "g" } } }
  ] } } }) };
}
function settle() { return new Promise(resolve => setImmediate(resolve)); }
(async () => {
  fields["packaged-search-query"].value = "beans";
  mockContext.runSearch();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].url, "https://search.openfoodfacts.org/search");
  assert.equal(pending[0].options.method, "POST");
  assert.equal(pending[0].options.headers.Authorization, undefined, "no HA token is required or sent");
  const request = JSON.parse(pending[0].options.body);
  assert.equal(request.q, '"beans" AND countries:"en:united-kingdom"');
  assert.equal(request.page, 1);
  assert.equal(request.page_size, 10);
  assert.deepEqual(request.fields, ["code", "product_name", "product_name_en", "brands"], "initial lookup requests only identification fields");
  assert.equal(pending[0].options.signal.aborted, false);
  fields["fuel-k"] = { value: "unsaved calorie entry" };
  fields["packaged-search-query"].value = "oats";
  mockContext.runSearch();
  assert.equal(pending.length, 1, "7-second cooldown blocks repeated searches without cancelling an active request");
  assert.match(fields["packaged-search-status"].textContent, /already running/);
  assert.equal(pending[0].options.signal.aborted, false);
  pending[0].resolve(response("Baked beans", "5000000000001"));
  await settle();
  assert.match(fields["packaged-search-results"].innerHTML, /Baked beans/);
  assert.equal(mockContext.renderCount, 0, "search completion only updates its own DOM nodes");
  const initialLookupProduct = mockContext.packagedLookup.items[0];
  mockContext.packagedLookup.items = [Object.assign({}, missingCalories.product, { name: "Beans", detailStatus: "ready" })];
  const missingCalorieResults = mockContext.resultsHtml();
  assert.match(missingCalorieResults, /Calories are blank: No as-sold calorie value was provided/, "product results explain absent calories");
  assert.match(missingCalorieResults, /role="status"/, "calorie explanation is announced accessibly");
  assert.match(mockContext.stagedHint({ name: "Beans", source: "Open Food Facts", amount: 100, unit: "g", kcalReason: missingCalories.product.kcalReason }), /Calories are blank: No as-sold calorie value was provided/, "staged entry helper explains absent calories");
  for (const result of [missingCalories, invalidCalories, conflictingCalories, screenshotLive]) {
    const reason = result.product.kcalReason;
    mockContext.packagedLookup.items = [Object.assign({}, result.product, { code: "5000000000008", name: "Test food", requiresDetails: false, detailStatus: "ready" })];
    assert.ok(mockContext.resultsHtml().includes(reason), "product results show each precise calorie reason: " + reason);
    assert.ok(mockContext.stagedHint({ name: "Test food", source: "Open Food Facts", amount: 100, unit: "g", kcalReason: reason }).includes(reason), "staged entry shows each precise calorie reason: " + reason);
  }
  mockContext.packagedLookup.items = [initialLookupProduct];
  const focusBeforeDetailLoad = mockContext.focusOptions.length;
  const scrollBeforeDetailLoad = mockContext.scrollOptions.length;
  mockContext.reviewProduct(0);
  assert.equal(mockContext.getDraft(), null, "review first fetches details and never creates a draft automatically");
  assert.equal(mockContext.focusOptions.length, focusBeforeDetailLoad, "loading details does not focus the food form");
  assert.equal(mockContext.scrollOptions.length, scrollBeforeDetailLoad, "loading details does not scroll the food form");
  assert.match(fields["packaged-search-status"].textContent, /wait 7 seconds/, "detail request obeys shared service cooldown");
  mockNow += 7000;
  mockContext.reviewProduct(0);
  assert.equal(pending.length, 2);
  assert.match(pending[1].url, /world\.openfoodfacts\.org\/api\/v3\.5\/product\/5000000000001\?fields=code,product_name,nutrition/);
  assert.equal(pending[1].options.method, "GET");
  assert.equal(pending[1].options.headers.Authorization, undefined);
  pending[1].resolve(detailResponse("5000000000001"));
  await settle();
  assert.match(fields["packaged-search-results"].innerHTML, /as sold per 100 ml/);
  assert.equal(mockContext.getDraft(), null, "fetching as-sold detail does not stage a food entry");
  assert.equal(mockContext.renderCount, 0, "detail completion updates only result DOM");
  mockContext.reviewProduct(0);
  assert.match(mockContext.getDraft().name, /250 ml$/, "review stages explicit as-sold ml portion");
  assert.equal(mockContext.getDraft().k, 88, "review scales verified per-100-ml basis to 250 ml");
  assert.equal(mockContext.getDraft().p, 1.2);
  assert.equal(mockContext.focusOptions.length, focusBeforeDetailLoad, "successful review does not focus the food field or open a mobile keyboard");
  assert.deepEqual(JSON.parse(JSON.stringify(mockContext.scrollOptions.at(-1))), { block: "center", behavior: "smooth" }, "successful review scrolls into view when motion is allowed");
  assert.equal(mockContext.scrollTargets.at(-1), fields["fuel-name"], "direct review scrolls the newly mounted fuel field after render");
  assert.equal(mockContext.scrollTargets.at(-1).isConnected, true);
  const reviewButton = { dataset: { packagedReview: "0" } };
  mockContext.viewHandlers.click({ target: { closest(selector) { return selector === "[data-packaged-review]" ? reviewButton : null; } } });
  assert.match(mockContext.getDraft().name, /250 ml$/, "delegated Review Portion click stages the draft through the real handler");
  assert.equal(mockContext.scrollTargets.at(-1), fields["fuel-name"], "delegated click scrolls the actual mounted form field, not the detached pre-render node");
  assert.equal(mockContext.scrollTargets.at(-1).isConnected, true, "delegated click scroll target is connected after render");
  assert.equal(mockContext.focusOptions.length, focusBeforeDetailLoad, "delegated click does not trigger input focus");
  const scrollCount = mockContext.scrollOptions.length;
  mockContext.document.querySelector = () => ({ value: "0" });
  mockContext.reviewProduct(0);
  assert.equal(mockContext.scrollOptions.length, scrollCount, "invalid portion blocks review without scrolling");
  assert.equal(mockContext.focusOptions.length, focusBeforeDetailLoad, "invalid portion block does not move focus");
  const verifiedProduct = mockContext.packagedLookup.items[0];
  const originalDraft = JSON.stringify(mockContext.getDraft());
  verifiedProduct.kcal = 901;
  mockContext.document.querySelector = () => ({ value: "250" });
  mockContext.reviewProduct(0);
  assert.equal(mockContext.scrollOptions.length, scrollCount, "unsafe plausibility block does not scroll");
  assert.equal(mockContext.focusOptions.length, focusBeforeDetailLoad, "unsafe plausibility block does not move focus");
  assert.equal(JSON.stringify(mockContext.getDraft()), originalDraft, "blocked review preserves existing staged data");
  verifiedProduct.kcal = 35.2;
  mockContext.reducedMotion = true;
  mockContext.reviewProduct(0);
  assert.deepEqual(JSON.parse(JSON.stringify(mockContext.scrollOptions.at(-1))), { block: "center", behavior: "auto" }, "reduced-motion preference disables smooth scrolling");
  mockContext.reducedMotion = false;
  const beforeMissingReview = mockContext.packagedLookup.items[0];
  mockContext.packagedLookup.items[0] = Object.assign({}, missingCalories.product, { name: "Beans", basis: "100g", requiresDetails: false, detailStatus: "ready" });
  mockContext.reviewProduct(0);
  assert.equal(mockContext.getDraft().k, null, "missing calories remain blank in staged entry");
  assert.equal(mockContext.getDraft().kcalReason, missingCalories.product.kcalReason, "review carries exact calorie reason into the draft");
  assert.match(mockContext.stagedHint(mockContext.getDraft()), /No as-sold calorie value was provided/, "staged entry explains why calories are blank");
  mockContext.packagedLookup.items[0] = beforeMissingReview;
  assert.equal(mockContext.getDraft().source, "Open Food Facts · code 5000000000008 · as sold per 100 g", "missing-calorie review stages without inventing values");
  assert.deepEqual(JSON.parse(JSON.stringify(mockContext.S.fuelDays)), {}, "search/review does not change logged food data");
  assert.equal(storageWrites, 0, "search/review never writes local storage");
  assert.equal(fields["fuel-k"].value, "unsaved calorie entry", "lookup does not replace unsaved manual entry");

  mockNow += 7000;
  fields["packaged-search-query"].value = "oats";
  mockContext.runSearch();
  assert.equal(pending.length, 3);
  mockNow += 7000;
  fields["packaged-search-query"].value = "cereal";
  mockContext.runSearch();
  assert.equal(pending.length, 4, "new request can supersede once cooldown has elapsed");
  assert.equal(pending[2].options.signal.aborted, true, "superseding request aborts earlier network work");
  pending[3].resolve(response("Cereal newer", "5000000000003"));
  await settle();
  pending[2].resolve(response("Oats stale", "5000000000002"));
  await settle();
  assert.match(fields["packaged-search-results"].innerHTML, /Cereal newer/);
  assert.doesNotMatch(fields["packaged-search-results"].innerHTML, /Oats stale/);

  // A 429 and a network/CORS failure produce actionable, distinct messages.
  mockNow += 7000;
  fields["packaged-search-query"].value = "milk";
  mockContext.runSearch();
  pending[4].resolve({ status: 429, ok: false, headers: { get: () => "12" }, json: async () => ({}) });
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /rate-limiting.*12 seconds/);
  mockNow += 7000;
  fields["packaged-search-query"].value = "juice";
  mockContext.runSearch();
  assert.match(fields["packaged-search-status"].textContent, /wait 5 seconds/);
  assert.equal(pending.length, 5, "search Retry-After blocks another request before expiry");
  mockNow += 5000;
  fields["packaged-search-query"].value = "juice";
  mockContext.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  mockContext.runSearch();
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /Could not connect to Open Food Facts/);
  mockContext.fetch = function (url, options) {
    return new Promise((resolve, reject) => {
      const call = { resolve, reject, url, options }; pending.push(call);
      if (options.signal) options.signal.addEventListener("abort", () => { const error = new Error("aborted"); error.name = "AbortError"; reject(error); });
    });
  };
  mockNow += 7000;
  fields["packaged-search-query"].value = "water";
  mockContext.runSearch();
  const timer = Array.from(timers.entries()).find(([, value]) => value.ms === 8000);
  assert.ok(timer, "request has an 8-second timeout");
  timer[1].fn();
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /timed out/);

  // Navigation cancellation discards pending results.
  mockNow += 7000;
  fields["packaged-search-query"].value = "tea";
  mockContext.runSearch();
  const leaving = pending[pending.length - 1];
  mockContext.cancelSearch();
  mockContext.tab = "today";
  assert.equal(leaving.options.signal.aborted, true);
  leaving.resolve(response("Tea stale after navigation", "5000000000004"));
  await settle();
  assert.doesNotMatch(fields["packaged-search-results"].innerHTML, /Tea stale after navigation/);

  // Detail cancellation, Retry-After, missing as-sold data and timeout all fail closed.
  const unchangedDraft = JSON.stringify(mockContext.getDraft());
  mockContext.tab = "fuel";
  mockNow += 7000;
  fields["packaged-search-query"].value = "cereal";
  mockContext.runSearch();
  const refillSearch = pending[pending.length - 1];
  refillSearch.resolve(response("Cereal for detail checks", "5000000000003"));
  await settle();
  mockNow += 7000;
  mockContext.reviewProduct(0);
  const cancelledDetail = pending[pending.length - 1];
  assert.match(cancelledDetail.url, /api\/v3\.5\/product\/5000000000003/);
  mockContext.cancelSearch();
  assert.equal(cancelledDetail.options.signal.aborted, true, "navigation cancellation aborts a selected-product detail request");
  assert.match(fields["packaged-search-results"].innerHTML, /details request was cancelled/);
  cancelledDetail.resolve(detailResponse("5000000000003"));
  await settle();
  assert.equal(JSON.stringify(mockContext.getDraft()), unchangedDraft, "stale detail response cannot change the staged draft");

  mockNow += 7000;
  mockContext.reviewProduct(0);
  const detail429 = pending[pending.length - 1];
  detail429.resolve({ status: 429, ok: false, headers: { get: () => new Date(mockNow + 15000).toUTCString() }, json: async () => ({}) });
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /rate-limiting.*15 seconds/);
  mockContext.reviewProduct(0);
  assert.match(fields["packaged-search-status"].textContent, /wait 15 seconds/);
  assert.equal(pending[pending.length - 1], detail429, "detail retry honors Retry-After");

  mockNow += 15000;
  mockContext.reviewProduct(0);
  const missingAsSold = pending[pending.length - 1];
  missingAsSold.resolve({ status: 200, ok: true, headers: { get: () => null }, json: async () => ({ product: { code: "5000000000003", nutrition: { input_sets: [ { source: "packaging", preparation: "prepared", per: "100ml", nutrients: { proteins: { value: 2, unit: "g" } } } ] } } }) });
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /No explicit as-sold packaging nutrition/);
  assert.equal(JSON.stringify(mockContext.getDraft()), unchangedDraft, "unavailable as-sold nutrition is not staged");

  mockNow += 7000;
  mockContext.reviewProduct(0);
  const detailTimer = Array.from(timers.entries()).find(([, value]) => value.ms === 8000);
  assert.ok(detailTimer, "selected-product detail request has an 8-second timeout");
  detailTimer[1].fn();
  await settle();
  assert.match(fields["packaged-search-status"].textContent, /detail request timed out/);
  assert.equal(JSON.stringify(mockContext.getDraft()), unchangedDraft, "timeout cannot overwrite a prior draft");
  assert.equal(storageWrites, 0, "all search/detail/failure/timeout/cancel paths avoid storage writes");
  console.log("openfoodfacts: direct POST, query safety, UK filter, 7-second throttle, response mapping, units/null/zero, plausibility, errors, cancellation, no logging/storage, and DOM preservation passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
