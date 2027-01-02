"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const scriptStart = html.indexOf("<script>\n");
const scriptEnd = html.indexOf("</script>", scriptStart);
assert.notEqual(scriptStart, -1, "app script exists");
assert.notEqual(scriptEnd, -1, "app script is closed");
const app = html.slice(scriptStart + "<script>\n".length, scriptEnd);
const defaultIds = ["slgb", "bss", "sq", "pu", "slr", "plk", "ht", "rl", "sys_brdl_v1", "row", "pike", "db"];

function mustMatch(source, pattern, message) {
  assert.ok(pattern.test(source), message);
}

function functionSource(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, "missing function " + name);
  const brace = source.indexOf("{", start);
  let depth = 0, quote = "", escaped = false;
  for (let i = brace; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail("unclosed function " + name);
}

function objectLiterals(source) {
  const out = [];
  const startPattern = /\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*\{/g;
  let match;
  while ((match = startPattern.exec(source))) {
    const open = source.indexOf("{", match.index), stack = ["}"];
    let quote = "", escaped = false;
    for (let i = open + 1; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === quote) quote = "";
        continue;
      }
      if (ch === "\"" || ch === "'" || ch === "`") { quote = ch; continue; }
      if (ch === "{") stack.push("}");
      else if (ch === stack[stack.length - 1]) {
        stack.pop();
        if (!stack.length) {
          out.push({ name: match[1], text: source.slice(open + 1, i) });
          startPattern.lastIndex = i + 1;
          break;
        }
      }
    }
  }
  return out;
}

test("Today renders a video control from each default exercise card", () => {
  const today = functionSource(app, "viewToday");
  mustMatch(today, /plan.ex.forEach\s*\(\s*function\s*\(e\)/, "controls are generated for every default exercise card");
  mustMatch(today, /data-[a-z-]*video[a-z-]*=/i, "Today exercise card exposes a video button");
  mustMatch(today, /e.id/, "the selected exercise is identified without altering the workout");
});

test("playback uses a native dialog and does not preload the iframe", () => {
  const dialog = html.match(/<dialog\b[^>]*>[\s\S]*?<\/dialog\s*>/i);
  assert.ok(dialog, "a native dialog contains the player");
  assert.match(dialog[0], /<iframe\b/i, "dialog contains an iframe player");
  const iframe = dialog[0].match(/<iframe\b[^>]*>/i)[0];
  assert.doesNotMatch(iframe, /\bsrc\s*=\s*["'][^"']+\.[^"']*["']/i, "iframe has no initial non-empty source");
  mustMatch(app, /showModal\s*\(/, "playback opens with the native modal dialog API");
  mustMatch(app, /youtube-nocookie\.com\/embed\//i, "the player uses YouTube's privacy-enhanced embed host");
});

test("video IDs are a static allowlist for the default exercises", () => {
  const maps = objectLiterals(app).map(({ name, text }) => {
    const pairs = [...text.matchAll(/(?:^|[,\n])\s*([A-Za-z_$][\w$]*)\s*:\s*["']([A-Za-z0-9_-]{11})["']\s*(?=,|$)/g)];
    return { name, ids: new Map(pairs.map((pair) => [pair[1], pair[2]])) };
  });
  const allowlist = maps.find(({ name }) => name === "EXERCISE_VIDEO_IDS");
  assert.ok(allowlist, "one literal ID map controls which default exercises can play a video");
  const mapped = defaultIds.filter((id) => allowlist.ids.has(id));
  assert.equal(mapped.length, defaultIds.length - 1, "all default exercises except the deliberately unlinked backpack RDL have a valid video ID");
  assert.equal(allowlist.ids.has("sys_brdl_v1"), false, "the backpack RDL does not inherit a different movement's clip");
  assert.equal(allowlist.ids.has("rdl"), true, "the legacy single-leg RDL retains its historical clip");
  assert.equal(new Set(mapped.map((id) => allowlist.ids.get(id))).size, mapped.length, "each mapped default exercise has its own valid 11-character video ID");
});

test("only allowlisted clicks open playback; dialog close clears the iframe without saving", () => {
  mustMatch(app, /addEventListener\s*\(\s*["']close["']/i, "native dialog close, including Escape, is handled");
  mustMatch(app, /(?:removeAttribute\s*\(\s*["']src["']\s*\)|\.src\s*=\s*["']["'])/i, "closing clears the iframe source");
  mustMatch(app, /planEx\(videoTrigger\.dataset\.exerciseVideo\)/, "the click handler resolves the button against the default exercise catalog");

  const literal = objectLiterals(app).find(({ name }) => name === "EXERCISE_VIDEO_IDS");
  assert.ok(literal, "static exercise video ID map exists");
  const elements = {
    "exercise-video-title": {}, "exercise-video-note": {}, "exercise-video-direct": {},
    "exercise-video-search": {}, "exercise-video-frame": {
      removeAttribute(name) { if (name === "src") delete this.src; }
    }
  };
  let opens = 0;
  const videoDialog = { showModal() { opens++; } };
  const context = vm.createContext({
    document: { getElementById(id) { return elements[id] || null; } }, videoDialog, encodeURIComponent
  });
  vm.runInContext("var EXERCISE_VIDEO_IDS = {" + literal.text + "};\n" + functionSource(app, "clearExerciseVideo") + "\n" + functionSource(app, "openExerciseVideo"), context);

  context.openExerciseVideo("custom-user-id", "Untrusted custom exercise");
  assert.equal(opens, 0, "unlisted/custom exercises cannot open arbitrary video IDs");
  assert.equal(elements["exercise-video-frame"].src, undefined);
  context.openExerciseVideo("slgb", "Single-leg glute bridge");
  assert.equal(opens, 1);
  assert.match(elements["exercise-video-frame"].src, /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}\?autoplay=1&rel=0$/);
  assert.equal(elements["exercise-video-title"].textContent, "Single-leg glute bridge video");
  assert.equal(elements["exercise-video-direct"].href, "https://www.youtube.com/watch?v=" + literal.text.match(/slgb:\s*["']([A-Za-z0-9_-]{11})["']/)[1]);
  context.clearExerciseVideo();
  assert.equal(elements["exercise-video-frame"].src, undefined, "closing clears the loaded iframe source");

  const helpers = functionSource(app, "clearExerciseVideo") + functionSource(app, "openExerciseVideo");
  assert.doesNotMatch(helpers, /\bsave\s*\(|\bS\s*\.|localStorage|sessionStorage/, "video open/close helpers do not touch saved workout data or browser storage");
  const branchStart = app.indexOf("var videoTrigger = t.closest(\"[data-exercise-video]\")");
  assert.notEqual(branchStart, -1, "Today video button has a delegated click handler");
  const branchReturn = app.indexOf("return;", branchStart);
  const clickBranch = app.slice(branchStart, branchReturn + "return;".length);
  assert.doesNotMatch(clickBranch, /\bsave\s*\(|\bS\s*\.[A-Za-z_$][\w$]*\s*=/, "video click handling does not mutate or persist app state");
});
