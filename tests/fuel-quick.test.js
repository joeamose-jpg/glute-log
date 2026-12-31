"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const dataSource = fs.readFileSync(path.join(root, "data", "cofid-foods.js"), "utf8");

// Execute the exact offline dataset and pure search/scaling functions used by the UI.
const dataContext = { window: {} };
vm.runInNewContext(dataSource, dataContext, { filename: "cofid-foods.js" });
const data = JSON.parse(JSON.stringify(dataContext.window.COFID_DATA));
assert.equal(data.dataset, "Composition of Foods Integrated Dataset (CoFID) 2021");
assert.match(data.licence, /Open Government Licence v3\.0/);
assert.equal(data.foods.length, 2887);
const start = html.indexOf("  var FuelFood = (function () {");
const endToken = "  }());";
const end = html.indexOf(endToken, start);
assert.ok(start >= 0 && end > start, "FuelFood helper block exists");
const helperContext = {};
vm.runInNewContext(html.slice(start, end + endToken.length) + "\nthis.tools = FuelFood;", helperContext);
const tools = helperContext.tools;
const find = name => data.foods.find(food => food.name === name);

// Provenance is kept at runtime, and raw/cooked states stay separate with source values intact.
const raw = find("Spinach, baby, raw");
const cooked = find("Spinach, baby, boiled in unsalted water");
assert.deepEqual(raw, { id: "13-521", name: "Spinach, baby, raw", group: "DG", unit: "g", kcal: 16, protein: 2.6, carbs: 0.2, fat: 0.6 });
assert.deepEqual(cooked, { id: "13-550", name: "Spinach, baby, boiled in unsalted water", group: "DG", unit: "g", kcal: 20, protein: 3.2, carbs: 0.2, fat: 0.7 });
assert.equal(tools.search(data.foods, "spinach raw", 8)[0].id, raw.id);
assert.equal(tools.search(data.foods, "raw spinach", 8)[0].id, raw.id, "multiword relevance handles reversed query terms");
assert.equal(tools.search(data.foods, "spinach boiled unsalted", 8)[0].id, cooked.id);
assert.deepEqual(JSON.parse(JSON.stringify(tools.portion(raw, 75))), {
  amount: 75, g: 75, kcal: 12, k: 12, protein: 1.95, p: 1.95, carbs: 0.15, c: 0.15, fat: 0.45, f: 0.45
});
assert.equal(tools.portion(raw, 0), null);
assert.equal(tools.portion(raw, 2001), null);
assert.equal(tools.portion(raw, 1.5).kcal, 0.24, "fractional portions can be scaled exactly");

// Macro columns are mapped to kcal/protein/CHO/fat. Numeric zero and unknown remain distinct.
const anchovies = find("Anchovies, canned in oil, drained");
assert.equal(anchovies.kcal, 191);
assert.equal(anchovies.protein, 25.2);
assert.equal(anchovies.carbs, 0, "source numeric zero is retained");
assert.equal(anchovies.fat, 10);
const traced = find("Bananas, raw, flesh only, weighed with skin");
assert.equal(traced.fat, null, "CoFID trace value is unknown rather than zero");
assert.equal(tools.portion(traced, 100).fat, null);
const salt = find("Salt");
assert.ok(salt && salt.protein === 0 && salt.carbs === 0 && salt.fat === 0, "known source zeros survive extraction");
assert.equal(tools.portion(salt, 25).carbs, 0);
assert.equal(data.foods.every(food => food.unit === (food.group.startsWith("Q") ? "ml" : "g")), true, "source beverage groups use ml; other foods use grams");
const wine = find("Wine, red");
assert.equal(wine.unit, "ml");
assert.equal(tools.portion(wine, 125).kcal, 95);
assert.equal(tools.search(data.foods, "NOT-A-REAL-FOOD").length, 0);
assert.equal(tools.search(data.foods, "x").length, 0, "short queries do not scan as a search");

// Offline CoFID remains local; packaged lookup uses the authenticated HA proxy and explicit review.
assert.match(html, /<script src="data\/cofid-foods\.js"><\/script>/);
assert.match(html, /Search offline/);
assert.match(html, /no credentials, network, or external service/);
assert.match(html, /CoFID 2021/);
assert.match(html, /Open Government Licence v3\.0/);
assert.match(html, /https:\/\/search\.openfoodfacts\.org\/search/, "packaged lookup uses the browser-facing Search-a-licious endpoint");
assert.match(html, /Search products/);
assert.match(html, /Open Food Facts contributors/);
assert.match(html, /Open Database License \(ODbL\)/);
assert.match(html, /https:\/\/world\.openfoodfacts\.org\/api\/v3\.5\/product\//, "one-product detail lookup uses OFF v3.5");
assert.match(html, /fields=code,product_name,nutrition/);
assert.doesNotMatch(html, /api\.nal\.usda\.gov|DEMO_KEY/);
assert.doesNotMatch(html, /function searchOpenFoodFacts|function searchFoodDataCentral/);
assert.match(html, /if \(t\.closest\("#cofid-search"\)\) \{ searchCoFID\(\); return; \}/);
assert.match(html, /data-cofid-review=/);
assert.match(html, /Nothing is logged until you press Add food/);
assert.match(html, /data-cofid-add=/);
assert.match(html, /data-mfav=/);
assert.match(html, /favorite: existingMeal \? existingMeal\.favorite === true : false/);
console.log("fuel-quick: CoFID fixture, source nutrient, offline search, portion and wiring checks passed");
