const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const exportsObj = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('utils/business-analytics.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
  { exports: exportsObj, Date, Math, Map, Number, String, Array, Intl });
const a = exportsObj;
const plain = v => JSON.parse(JSON.stringify(v));

test('periods end now and cover the chosen number of days', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const r = a.periodRange('7d', now);
  assert.equal(r.end.toISOString(), now.toISOString());
  assert.equal(r.start.toISOString(), '2026-12-02T12:00:00.000Z');
  assert.equal(a.periodRange('12m', now).start.toISOString(), '2025-12-09T12:00:00.000Z');
});

test('changes compare with the previous period, and say nothing when there is no baseline', () => {
  assert.equal(a.percentChange(150, 100), 50);
  assert.equal(a.percentChange(50, 200), -75);
  assert.equal(a.percentChange(10, 0), null);
  assert.equal(a.percentChange(1, 3), -66.7);
});

test('daily sales fill missing days and only use the chosen currency', () => {
  const series = a.salesSeries([
    { day: '2026-12-02', currency: 'NGN', gross: 1000, orders: 2 },
    { day: '2026-12-04', currency: 'NGN', gross: 500, orders: 1 },
    { day: '2026-12-04', currency: 'EUR', gross: 99, orders: 1 },
  ], 'NGN', '2026-12-01', '2026-12-04');
  assert.deepEqual(plain(series.map(s => [s.start, s.gross, s.orders])), [['2026-12-01', 0, 0], ['2026-12-02', 1000, 2], ['2026-12-03', 0, 0], ['2026-12-04', 500, 1]]);
});

test('long periods are grouped into weeks starting on Monday', () => {
  const series = a.salesSeries([{ day: '2026-01-01', currency: 'EUR', gross: 10.1, orders: 1 }, { day: '2026-01-04', currency: 'EUR', gross: 5.2, orders: 1 }],
    'EUR', '2026-01-01', '2026-12-31');
  assert.ok(series.length >= 52 && series.length <= 54);
  assert.equal(series[0].start, '2025-12-29');
  assert.equal(series[0].gross, 15.3);
  assert.equal(series[0].orders, 2);
  assert.match(series[0].label, /^w\/c /);
});

test('the heatmap puts Monday first and scales busy hours to four levels', () => {
  const grid = a.heatmapGrid([{ weekday: 5, hour: 22, orders: 8 }, { weekday: 5, hour: 23, orders: 2 }, { weekday: 1, hour: 9, orders: 1 }, { weekday: 9, hour: 3, orders: 50 }]);
  assert.equal(grid.length, 7);
  assert.equal(grid[4][22].level, 4);
  assert.equal(grid[4][23].level, 1);
  assert.equal(grid[0][9].orders, 1);
  assert.equal(grid[2][12].level, 0);
  assert.deepEqual(plain(a.busiestTime([{ weekday: 5, hour: 22, orders: 8 }, { weekday: 6, hour: 23, orders: 8 }])), { weekday: 'Fri', hour: '22:00–23:00', orders: 8 });
  assert.equal(a.hourLabel(23), '23:00–00:00');
  assert.equal(a.busiestTime([]), null);
});

test('the main currency is the one with the most sales', () => {
  assert.deepEqual(plain(a.currenciesBySales([{ currency: 'EUR', gross: 20 }, { currency: 'NGN', gross: 33800 }])), ['NGN', 'EUR']);
});

test('CSV cells are quoted when needed and spreadsheet formulas are neutralised', () => {
  assert.equal(a.csvCell('Chapman'), 'Chapman');
  assert.equal(a.csvCell('Ada "Ace" Obi'), '"Ada ""Ace"" Obi"');
  assert.equal(a.csvCell('Table, VIP'), '"Table, VIP"');
  assert.equal(a.csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(a.csvCell('+234 800'), "'+234 800");
  assert.equal(a.csvCell(-5), '-5');
  assert.equal(a.csvCell(null), '');
  const csv = a.toCsv([{ order_number: 'A-1', item: 'Mojito', quantity: 2, currency: 'NGN' }]);
  assert.ok(csv.startsWith('﻿Order,Date (local time),'));
  assert.equal(csv.trim().split('\r\n').length, 2);
  assert.match(csv, /A-1,,,,,,Mojito,,2,,,,,,,NGN/);
  assert.equal(a.exportFileName('30d', new Date('2026-12-09T08:00:00Z')), '60seconds-sales-30d-2026-12-09.csv');
});

test('rates are rounded to one decimal and undefined without a base', () => {
  assert.equal(a.ratio(1, 3), 33.3);
  assert.equal(a.ratio(0, 0), null);
  assert.equal(a.typeLabel('drink'), 'Drinks');
  assert.equal(a.typeLabel('mystery'), 'Other');
});
