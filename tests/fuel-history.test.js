const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function between(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert(a >= 0 && b > a, `Could not find source region ${start}`);
  return html.slice(a, b);
}
const code = [
  between('  function validFuelDate(', '  function acquireStorageWriter('),
  between('  function fuelEntriesFor(', '  function macText('),
  between('  function summaryDateOk(', '  function summaryOptedIn()'),
  between('  function summaryFoodLog(', '  function summaryPayload(')
].join('\n');
const ctx = {
  S: null, fuelDate: '', summaryFoodOptedIn: () => false,
  today: () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-'); },
  r0: n => Math.round(n), r1: n => Math.round(n * 10) / 10,
  save: () => { ctx.saved = (ctx.saved || 0) + 1; },
  weekKey: d => d.slice(0, 8), perWeek: () => 2,
  console
};
vm.createContext(ctx);
vm.runInContext(code, ctx, { filename: 'fuel-history-source.js' });
function fresh() {
  return { intake: { date: '', entries: [] }, fuelDays: {}, fuelReconciled: {}, dayLog: {}, sessions: [], sleep: {}, settings: { perWeek: 2 } };
}
function json(x) { return JSON.parse(JSON.stringify(x)); }

// Real dates only; reject future dates and impossible dates.
assert.equal(ctx.validFuelDate('2024-02-29', true), true);
assert.equal(ctx.validFuelDate('2023-02-29', true), false);
assert.equal(ctx.validFuelDate('2024-13-01', true), false);
assert.equal(ctx.validFuelDate('2999-01-01', true), false);
assert.equal(ctx.fuelMacro('12,5'), 12.5);
assert.equal(ctx.fuelMacro('12kcal'), null);
assert.equal(ctx.fuelMacro('-1'), null);
assert.equal(ctx.fuelMacro('100001'), null);

// Migration copies real intake details, but leaves intake and all daily totals byte-for-byte equivalent.
const t = ctx.today(), oldDate = '2020-04-03', totalsOnly = '2020-04-04';
ctx.S = fresh();
ctx.S.intake = { date: t, entries: [{ n: 'Toast', k: 200, p: 7, c: 35, f: 3 }] };
ctx.S.dayLog = { [t]: { k: 999, p: 88 }, [totalsOnly]: { k: 1350, p: 64 }, [oldDate]: { k: 100, p: 4 } };
const intakeBefore = json(ctx.S.intake), dayLogBefore = json(ctx.S.dayLog);
assert.equal(ctx.migrateFuelState(ctx.S), true);
assert.deepEqual(json(ctx.S.intake), intakeBefore);
assert.deepEqual(json(ctx.S.dayLog), dayLogBefore);
assert.equal(ctx.fuelEntriesFor(t).length, 1);
assert.equal(ctx.fuelNeedsReconcile(t), true, 'existing totals require explicit reconciliation even when entries exist');
assert.equal(ctx.fuelEntriesFor(totalsOnly).length, 0);
assert.equal(ctx.fuelNeedsReconcile(totalsOnly), true);
assert.equal(ctx.migrateFuelState(ctx.S), false, 'migration is idempotent');

// Do not permit silent overwrite; Keep retains historical summary, Replace explicitly adopts itemized totals.
ctx.fuelDate = totalsOnly;
assert.equal(ctx.logEntry('Snack', { k: 200, p: 5, c: 30, f: 4 }, totalsOnly), false);
assert.deepEqual(json(ctx.S.dayLog[totalsOnly]), { k: 1350, p: 64 });
ctx.S.fuelReconciled[totalsOnly] = 'keep';
assert.equal(ctx.logEntry('Snack', { k: 200, p: 5, c: 30, f: 4 }, totalsOnly), true);
assert.deepEqual(json(ctx.S.dayLog[totalsOnly]), { k: 1350, p: 64 });
assert.equal(ctx.fuelTotals(ctx.fuelEntriesFor(totalsOnly)).k, 200);
const replaceDay = oldDate;
ctx.S.fuelReconciled[replaceDay] = 'replace';
ctx.updDay(replaceDay);
assert.deepEqual(json(ctx.S.dayLog[replaceDay]), { k: 0, p: 0 });
assert.equal(ctx.logEntry('Meal', { k: 450, p: 22.5, c: 50, f: 12 }, replaceDay), true);
assert.deepEqual(json(ctx.S.dayLog[replaceDay]), { k: 450, p: 23 });
const packagedName = 'OFF 5000159484696 · Example oat drink · 250 ml';
assert.equal(ctx.logEntry(packagedName, { k: 112.5, p: 2.5, c: 16.25, f: 3.75 }, replaceDay), true);
assert.equal(ctx.fuelEntriesFor(replaceDay).at(-1).n, packagedName, 'selected ml portion is persisted in the legacy name field');

// Canonical empty history must stay empty rather than falling back to the preserved legacy intake.
ctx.S.fuelDays[t] = { entries: [] };
assert.equal(ctx.fuelEntriesFor(t).length, 0);

// HA summary reads only today's entries; editing/logging on a past date has no nutrition effect.
ctx.S = fresh();
ctx.S.fuelDays[oldDate] = { entries: [{ id: 'past', n: 'Past', k: 777, p: 31.6, c: 0, f: 0 }] };
let data = ctx.summaryData();
assert.equal(data.nutrition_date, null);
assert.equal(data.calories, null);
ctx.S.fuelDays[t] = { entries: [{ id: 'today', n: 'Today', k: 333.5, p: 21.26, c: 50, f: 4 }] };
data = ctx.summaryData();
assert.equal(data.nutrition_date, t);
assert.equal(data.calories, 334);
assert.equal(data.protein, 21.3);

// UI wiring remains scoped to date-specific fuel controls and escapes food text.
assert.match(html, /id="fuel-date" type="date" max="' \+ today\(\)/);
assert.match(html, /t\.id === "fuel-date"/);
assert.match(html, /esc\(it\.n\)/);

// Legacy historical intake is copied too; opaque record metadata remains intact.
ctx.S = fresh();
ctx.S.intake = { date: oldDate, entries: [{ n: 'Soup', k: 125, p: 6, c: 18, f: 2 }] };
ctx.S.fuelDays[oldDate] = { entries: [{ id: 'kept', n: 'Existing', k: 9, p: 1, c: 1, f: 1 }], note: 'preserve metadata' };
assert.equal(ctx.migrateFuelState(ctx.S), false, 'existing canonical record needs no migration');
assert.equal(ctx.fuelEntriesFor(oldDate)[0].id, 'kept', 'existing canonical day wins over legacy intake');
assert.equal(ctx.S.fuelDays[oldDate].note, 'preserve metadata');
const staleIntake = '2020-04-05';
ctx.S.intake = { date: staleIntake, entries: [{ n: 'Soup', k: 125, p: 6, c: 18, f: 2 }] };
assert.equal(ctx.migrateFuelState(ctx.S), true);
assert.equal(ctx.fuelEntriesFor(staleIntake)[0].n, 'Soup');
assert.deepEqual(json(ctx.S.dayLog), {}, 'migration does not invent or erase daily totals');

// Invalid food data cannot be logged; date-only navigation/rendering does not persist state.
ctx.S = fresh();
assert.equal(ctx.logEntry('  ', { k: 1, p: 0, c: 0, f: 0 }, t), false);
assert.equal(ctx.logEntry('Food', { k: -1, p: 0, c: 0, f: 0 }, t), false);
assert.equal(Object.keys(ctx.S.fuelDays).length, 0);
const fuelView = between('  function viewFuel() {', '  // ---------- Render and events ----------');
assert.doesNotMatch(fuelView, /intakeState\(|save\(/, 'rendering or date selection must not mutate stored intake');
assert.match(html, /data-fuel-edit/);
assert.match(html, /data-fuel-save/);
assert.match(html, /fuelCanMutate\(fuelDate\)/);
console.log('PASS: stale/current legacy migration, non-destructive totals, date validation, explicit reconciliation, validation, UI edit wiring and today-only HA summary');
