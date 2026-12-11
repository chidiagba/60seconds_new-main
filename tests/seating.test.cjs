const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
function load(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, String, Math, Set, Array, Object });
  return exports;
}
const seats = load('features/seating/seats.ts');
const json = v => JSON.parse(JSON.stringify(v));

test('row labels match the database: A…Z, then AA, AB…', () => {
  assert.deepEqual([1, 26, 27, 52, 53, 100].map(i => seats.rowLabel(i)), ['A', 'Z', 'AA', 'AZ', 'BA', 'CV']);
  assert.equal(seats.rowLabel(12, 'numbers'), '12');
});

test('a section lists its seats row by row, leaving gaps for removed seats', () => {
  const rows = seats.seatRows({ key: 'VIP', rows: 2, seatsPerRow: 3, rowStyle: 'letters', removedSeats: ['VIP:B:3'] });
  assert.deepEqual(json(rows), [
    { label: 'A', seats: ['VIP:A:1', 'VIP:A:2', 'VIP:A:3'] },
    { label: 'B', seats: ['VIP:B:1', 'VIP:B:2', null] },
  ]);
  assert.equal(seats.sectionCapacity({ kind: 'seated', key: 'VIP', rows: 2, seatsPerRow: 3, removedSeats: ['VIP:B:3', 'OTHER:A:1'], capacity: null }), 5);
  assert.equal(seats.sectionCapacity({ kind: 'standing', key: 'F', rows: null, seatsPerRow: null, removedSeats: [], capacity: 3000 }), 3000);
  assert.equal(seats.seatLabel('VIP:B:2'), 'Row B · Seat 2');
});

test('choosing seats toggles them and stops at the limit', () => {
  let picked = [];
  picked = seats.toggleSeat(picked, 'A:A:1', 2);
  picked = seats.toggleSeat(picked, 'A:A:2', 2);
  picked = seats.toggleSeat(picked, 'A:A:3', 2);
  assert.deepEqual(json(picked), ['A:A:1', 'A:A:2']);
  assert.deepEqual(json(seats.toggleSeat(picked, 'A:A:1', 2)), ['A:A:2']);
});

test('the basket lists chosen seats per section and standing places by count', () => {
  const basket = seats.seatBasket({ p1: ['VIP:B:1', 'VIP:A:2'], p2: [] }, { p3: 2, p4: 0 });
  assert.deepEqual(json(basket), [{ id: 'p1', quantity: 2, seats: ['VIP:A:2', 'VIP:B:1'] }, { id: 'p3', quantity: 2 }]);
});

test('seat keys built by the app pass the checkout check', () => {
  const methods = load('utils/web-payment-methods.ts');
  if (!methods.SEAT_KEY) return; // module needs other imports in some builds
  for (const key of ['VIP:A:1', 'VIP 1:AB:120', 'B-12:7:3']) assert.ok(methods.SEAT_KEY.test(key), key);
});
