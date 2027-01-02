/* Local-only workout library helpers. No network requests or embedded media. */
(function (root) {
  "use strict";
  var CATEGORIES = ["glute_bridge", "single_leg_knee", "squat", "hinge", "push", "pull", "core", "abduction", "other"];
  var DEFAULT_CATEGORIES = { slgb: "glute_bridge", ht: "glute_bridge", bss: "single_leg_knee", rl: "single_leg_knee", sq: "squat", rdl: "hinge", sys_brdl_v1: "hinge", pu: "push", pike: "push", row: "pull", slr: "abduction", plk: "core", db: "core" };
  function safeVideoUrl(value) {
    var text = String(value == null ? "" : value).trim();
    if (!text) return "";
    if (text.length > 500) return null;
    try {
      var parsed = new URL(text);
      if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return null;
      return parsed.href;
    } catch (e) { return null; }
  }
  function validId(value) { return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value); }
  function normalizeExercise(value) {
    if (!value || typeof value !== "object" || !validId(value.id)) return null;
    if (Object.prototype.hasOwnProperty.call(DEFAULT_CATEGORIES, value.id)) return null;
    var name = String(value.name || "").trim(), cue = String(value.cue || "").trim();
    var sets = Number(value.sets), lo = Number(value.lo), hi = Number(value.hi), category = value.category;
    var url = safeVideoUrl(value.videoUrl);
    if (!name || name.length > 80 || cue.length > 240 || !Number.isInteger(sets) || sets < 1 || sets > 10 || !Number.isInteger(lo) || lo < 1 || lo > 1000 || !Number.isInteger(hi) || hi < lo || hi > 1000) return null;
    if (value.unit !== "reps" && value.unit !== "sec") return null;
    if (CATEGORIES.indexOf(category) < 0 || url === null) return null;
    return { id: value.id, name: name, sets: sets, lo: lo, hi: hi, unit: value.unit, side: !!value.side, cue: cue, category: category, videoUrl: url };
  }
  function categoryOf(exercise) { return exercise && (exercise.category || DEFAULT_CATEGORIES[exercise.id]) || "other"; }
  function alternatives(exercise, catalog) {
    var category = categoryOf(exercise), seen = Object.create(null);
    if (category === "other") return [];
    return (catalog || []).filter(function (candidate) {
      if (!candidate || candidate.id === exercise.id || seen[candidate.id] || categoryOf(candidate) !== category) return false;
      seen[candidate.id] = true; return true;
    }).slice(0, 8);
  }
  function normalizeRoutine(value, catalog) {
    if (!value || typeof value !== "object" || !validId(value.id)) return null;
    var name = String(value.name || "").trim(), items = value.items;
    if (!name || name.length > 60 || !Array.isArray(items) || items.length < 1 || items.length > 30) return null;
    var seen = Object.create(null), cleaned = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i], found = (catalog || []).filter(function (e) { return e.id === (item && item.exerciseId); })[0];
      var sets = Number(item && item.sets), lo = Number(item && item.lo), hi = Number(item && item.hi);
      if (!found || seen[found.id] || !Number.isInteger(sets) || sets < 1 || sets > 10 || !Number.isInteger(lo) || lo < 1 || lo > 1000 || !Number.isInteger(hi) || hi < lo || hi > 1000) return null;
      seen[found.id] = true; cleaned.push({ exerciseId: found.id, sets: sets, lo: lo, hi: hi });
    }
    return { id: value.id, name: name, items: cleaned };
  }
  root.WorkoutLibrary = { categories: CATEGORIES.slice(), defaultCategories: Object.assign({}, DEFAULT_CATEGORIES), safeVideoUrl: safeVideoUrl, validId: validId, normalizeExercise: normalizeExercise, alternatives: alternatives, normalizeRoutine: normalizeRoutine };
})(typeof window !== "undefined" ? window : globalThis);
