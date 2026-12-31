const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function between(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert(a >= 0 && b > a, `Missing source region ${start}`);
  return html.slice(a, b);
}
const today = '2026-12-31';
const ctx = {
  S: null, fuelDate: today, progressMonthShift: 0, progressSelectedDate: null, PLAN: { A: { name: 'Workout A' } },
  today: () => today,
  ymd: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  addDays: (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); },
  latestRecord: xs => xs.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1) || null,
  curKg: () => ctx.latestRecord(ctx.S.weights)?.kg || 51, avg: xs => xs.reduce((a, b) => a + b, 0) / xs.length,
  r0: Math.round, r1: x => Math.round(x * 10) / 10,
  fuelEntriesFor: d => ctx.S.fuelDays[d]?.entries || [],
  fuelHasDayLog: d => Object.hasOwn(ctx.S.dayLog || {}, d),
  fuelNeedsReconcile: d => ctx.fuelHasDayLog(d) && !['keep', 'replace', 'itemized'].includes(ctx.S.fuelReconciled?.[d]),
  fuelTotals: es => es.reduce((t, e) => ({ k: t.k + (Number(e.k) || 0), p: t.p + (Number(e.p) || 0) }), { k: 0, p: 0 }),
  fuelCanMutate: d => !ctx.fuelNeedsReconcile(d),
  fuelId: (() => { let n = 0; return () => `test-${++n}`; })(),
  updDay: () => {}, save: () => { ctx.saved = (ctx.saved || 0) + 1; },
  strictNum: x => x === '' ? null : (Number.isFinite(Number(x)) ? Number(x) : null),
  validRecordDate: d => /^2026-12-(?:[0-2][0-9]|3[01])$/.test(d), summaryDateOk: d => /^2026-12-(?:[0-2][0-9]|3[01])$/.test(d),
  weekKey: d => d.slice(0, 7), perWeek: () => 2, summaryFoodOptedIn: () => false,
  fmtDate: x => x, esc: x => String(x),
  document: { getElementById: id => ctx.fields[id] }, fields: {},
  console
};
vm.createContext(ctx);
vm.runInContext([
  between('  function targetBasis(', '  function allIng('),
  between('  function legacyFuelEntries(', '  function migrateFuelState('),
  between('  function macText(', '  // ---------- Stats, awards, summaries ----------'),
  between('  function progressMarkers(', '  function workoutFormHtml('),
  between('  function summaryFoodLog(', '  function summaryPayload(')
].join('\n'), ctx, { filename: 'nutrition-improvements-source.js' });

// Editable targets are based on the latest saved weigh-in; fallback is explicit.
ctx.S = { weights: [{ date: '2026-12-20', kg: 52.5 }, { date: '2026-12-30', kg: 54 }], settings: {} };
assert.match(ctx.targetBasis(), /54\.0 kg/);
assert.deepEqual(JSON.parse(JSON.stringify(ctx.estimatedKcalRange())), { low: 1800, high: 2200 });
assert.equal(ctx.tKcal(), 2000);
ctx.S.settings.kcal = 2450;
assert.equal(ctx.tKcal(), 2450, 'manual target override remains effective');
ctx.S = { weights: [], settings: {} };
assert.match(ctx.targetBasis(), /rough 51 kg starter weight/);

// Weekly trend counts only usable dates; missing and unresolved days are not zero.
ctx.S = { fuelDays: {}, fuelReconciled: {}, dayLog: {} };
ctx.S.fuelDays['2026-12-30'] = { entries: [{ k: 2000, p: 100 }] };
ctx.S.dayLog['2026-12-29'] = { k: 1800, p: 80 };
ctx.S.fuelReconciled['2026-12-29'] = 'keep';
ctx.S.dayLog['2026-12-28'] = { k: 0, p: 0 }; // unresolved summary must be excluded
ctx.S.fuelDays['2026-12-27'] = { entries: [{ k: 1000, p: 50, unknown: ['k'] }] };
let trend = ctx.fuelWeeklyTrend();
assert.equal(trend.known, 2);
assert.equal(trend.avgK, 1900);
assert.equal(trend.avgP, 90);
const trendHtml = ctx.fuelWeeklyTrendHtml();
assert.match(trendHtml, /2 of 7 days/);
assert.match(trendHtml, /5 days missing, unresolved, or incomplete/);
assert.match(trendHtml, /never counted as zero/);

// Legacy nutrition gaps stay identifiable and are displayed as unknown, not reported as zero.
const migrated = ctx.legacyFuelEntries([{ n: 'Old food', k: 100, p: 4, c: null, f: 1, source: 'label note' }])[0];
assert.deepEqual(JSON.parse(JSON.stringify(migrated.unknown)), ['c']);
assert.equal(migrated.c, 0, 'numeric storage remains compatible with existing total code');
assert.equal(migrated.source, 'label note');
const numericString = ctx.legacyFuelEntries([{ n: 'Zero', k: '0', p: '4', c: '', f: '1' }])[0];
assert.deepEqual(JSON.parse(JSON.stringify(numericString.unknown)), ['c']);
assert.equal(numericString.k, 0, 'numeric-string zero stays a known zero');
assert.match(html, /function macText\(m\).*not recorded/);
assert.match(html, /values corrected by user/);
const edit = { n: 'Old food', k: 0, p: 4, c: 0, f: 1, unknown: ['k'], source: 'old label import' };
assert.equal(ctx.fuelEditValue(edit, 'k'), '', 'unknown edit fields start blank');
assert.equal(ctx.updateFuelEntry(edit, 'Renamed food', [null, 5, 0, 1]), true);
assert.deepEqual(JSON.parse(JSON.stringify(edit.unknown)), ['k'], 'blank unknown remains unknown after correction');
assert.equal(edit.p, 5);
assert.match(edit.source, /values corrected by user/);
assert.equal(ctx.updateFuelEntry(edit, 'Renamed food', [100, 5, 0, 1]), true);
assert.equal(edit.unknown, undefined, 'verified replacement clears only the corrected unknown marker');
const known = { n: 'Known zero', k: 0, p: 0, c: 0, f: 0 };
assert.equal(ctx.updateFuelEntry(known, 'Known zero', [null, 0, 0, 0]), false, 'known values cannot be erased by blank edits');
assert.equal(known.k, 0);

// Unknown stored zeros remain unknown in the daily UI and both opt-in payload forms.
ctx.S = { sessions: [], sleep: {}, settings: {}, dayLog: {}, fuelDays: { [today]: { entries: [
  { n: 'Unknown calories', k: 0, p: 4, c: 0, f: 0, unknown: ['k'] },
  { n: 'Known zero', k: 0, p: 0, c: 0, f: 0, unknown: [] }
] } } };
const payload = ctx.summaryData();
assert.equal(payload.calories, null);
assert.equal(payload.protein, null);
const foodLog = ctx.summaryFoodLog(today);
assert.equal(foodLog.entries[0].kcal, null);
assert.equal(foodLog.entries[1].kcal, 0, 'known zero remains different from unknown');
assert.match(html, /Calories incomplete/);
assert.match(html, /Target progress unavailable until calories are recorded for every item/);

// Repeat-food action copies yesterday without replacing existing entries and annotates provenance.
ctx.S = { fuelDays: { '2026-12-30': { entries: [{ n: 'Beans', k: 120, p: 8, c: 20, f: 1, source: 'manual', unknown: [] }] }, '2026-12-31': { entries: [{ n: 'Toast', k: 80, p: 3, c: 15, f: 1 }] } }, dayLog: {}, fuelReconciled: {} };
assert.equal(ctx.copyPreviousDayFoods(), 1);
assert.equal(ctx.S.fuelDays['2026-12-31'].entries.length, 2);
assert.match(ctx.S.fuelDays['2026-12-31'].entries[1].source, /Copied from 2026-12-30/);
assert.equal(ctx.S.fuelDays['2026-12-31'].entries[0].n, 'Toast');
assert.equal(ctx.saved, 1);

// Optional measurements can be entered singly or together and replace only the chosen date.
ctx.S = { measurements: [{ date: today, waistCm: 75, hipCm: 90 }] };
ctx.fields = { 'measure-date': { value: today }, 'measure-waist': { value: '76.5' }, 'measure-hip': { value: '' } };
assert.equal(ctx.saveMeasurements(), true);
assert.deepEqual(JSON.parse(JSON.stringify(ctx.S.measurements)), [{ date: today, waistCm: 76.5, hipCm: 90 }], 'blank edit preserves the existing hip measurement');
ctx.fields['measure-waist'].value = '';
ctx.fields['measure-hip'].value = '91';
assert.equal(ctx.saveMeasurements(), true);
assert.equal(ctx.S.measurements[0].hipCm, 91);
ctx.fields['measure-waist'].value = '301';
assert.equal(ctx.saveMeasurements(), false, 'reject out-of-range measurements');

// The local progress calendar marks saved records and opens only the selected date's summary.
ctx.S = {
  sessions: [{ date: '2026-12-30', type: 'A' }], weights: [{ date: '2026-12-30', kg: 54 }],
  sleep: { '2026-12-30': 7.5 }, fuelDays: { '2026-12-30': { entries: [{ n: 'private food', k: 10, p: 1 }] } },
  measurements: [{ date: '2026-12-30', waistCm: 75 }]
};
ctx.progressMonthShift = 0; ctx.progressSelectedDate = null;
const calendar = ctx.progressCalendarHtml();
assert.match(calendar, /December 2026/);
assert.match(calendar, /data-progress-date="2026-12-30"/);
assert.match(calendar, /W·B·S·F·M/);
assert.match(ctx.progressDayDetailsHtml('2026-12-30'), /Workout logged · Workout A/);
assert.match(ctx.progressDayDetailsHtml('2026-12-30'), /Food · 1 logged entry/);
assert.match(ctx.progressDayDetailsHtml('2026-12-30'), /waist 75 cm/);
ctx.progressMonthShift = -1;
assert.match(ctx.progressCalendarHtml(), /November 2026/);
assert.match(ctx.progressCalendarHtml(), /data-progress-month="1"/);

// HTML hooks and direct barcode route are intentional; camera access is not requested.
assert.match(html, /id="measure-save"/);
assert.match(html, /id="fuel-copy-yesterday"/);
assert.match(html, /\/\^\\d\{8,14\}\$\//);
assert.match(html, /Scanning reads supported barcodes locally on this device/);
assert.match(html, /id="packaged-barcode-scan"/);
console.log('nutrition-improvements: targets, unknowns, weekly averages, repeat foods, measurements and barcode lookup passed');
