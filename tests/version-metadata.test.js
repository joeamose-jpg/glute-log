const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const worker = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const app = fs.readFileSync(path.join(root, "index.html"), "utf8");
const appManifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const integrationManifest = JSON.parse(fs.readFileSync(path.join(root, "custom_components/glute_log_health/manifest.json"), "utf8"));

assert.match(app, /Hermes glute log v2\.0\.2/, "visible app version matches the release");
assert.match(worker, /var CACHE_NAME = CACHE_PREFIX \+ '2\.0\.3';/, "app-shell cache revision is bumped for this draft-safe fix");
assert.doesNotMatch(worker, /self\.skipWaiting\s*\(|self\.clients\.claim\s*\(/, "new app shell must retain draft-safe waiting behavior");
assert.equal(appManifest.name, "Hermes glute log");
assert.equal(Object.hasOwn(appManifest, "version"), false, "Web App Manifest has no standardized version field; keep display version in the app UI");
assert.equal(integrationManifest.version, "1.1.0", "Home Assistant integration has an independent version");

console.log("version-metadata: app cache, manifest, and independent integration versions passed");
