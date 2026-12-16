const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync('features/tables/BookingDateInput.tsx', 'utf8');
const start = src.indexOf('const midnight'); const end = src.indexOf('/** Shared calendar');
const mod = {};
vm.runInNewContext(ts.transpileModule(src.slice(start, end) + '\nexports.startMonth=startMonth;exports.years=years;exports.clampMonth=clampMonth;', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: mod, Date });
const ym = d => `${d.getFullYear()}-${d.getMonth() + 1}`;

test('the calendar opens on the current month, not the earliest allowed one', () => {
  const today = new Date(2026, 11, 16);
  assert.equal(ym(mod.startMonth(undefined, new Date(2020, 0, 1), undefined, today)), '2026-12');
  assert.equal(ym(mod.startMonth(new Date(2027, 2, 5), new Date(2020, 0, 1), undefined, today)), '2027-3');
  assert.equal(ym(mod.startMonth(undefined, new Date(2027, 5, 1), undefined, today)), '2027-6');
  assert.equal(ym(mod.startMonth(undefined, new Date(2020, 0, 1), new Date(2025, 1, 1), today)), '2025-2');
});

test('table availability dates are not offered in the past', () => {
  assert.doesNotMatch(fs.readFileSync('features/tables/DateTimeField.tsx', 'utf8'), /new Date\(2020/);
});

test('month and year can be picked directly, inside the allowed range', () => {
  const ys = mod.years(new Date(2026, 11, 16), undefined, 2026);
  assert.equal(ys[0], 2026); assert.ok(ys.includes(2030));
  assert.deepEqual(Array.from(mod.years(new Date(2020, 0, 1), new Date(2022, 5, 1), 2021)), [2020, 2021, 2022]);
  assert.equal(ym(mod.clampMonth(new Date(2025, 3, 1), new Date(2026, 11, 16))), '2026-12');
  const ui = fs.readFileSync('features/tables/BookingDateInput.tsx', 'utf8');
  assert.match(ui, /Choose month and year/); assert.match(ui, /Go to today/);
});
