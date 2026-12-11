const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
function load(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, Date, Math });
  return exports;
}
const f = load('features/tables/floor.ts');

test('dragging converts points to percent and stays on the plan', () => {
  const size = { width: 400, height: 500 };
  assert.deepEqual({ ...f.dragTo({ x: 50, y: 50 }, 40, -50, size) }, { x: 60, y: 40 });
  assert.deepEqual({ ...f.dragTo({ x: 90, y: 5 }, 400, -400, size) }, { x: 97, y: 3 });
  assert.deepEqual({ ...f.dragTo({ x: 50, y: 50 }, 1000, 0, size, 0, 100) }, { x: 100, y: 50 });
});

test('quick-added tables get the next free name and a free spot', () => {
  assert.equal(f.nextTableName(['T1', 't2', 'VIP']), 'T3');
  assert.equal(f.nextTableName([]), 'T1');
  assert.deepEqual({ ...f.freeSpot([]) }, { x: 15, y: 15 });
  assert.deepEqual({ ...f.freeSpot([{ map_x: 15, map_y: 15 }]) }, { x: 35, y: 15 });
});

test('there are many colours, all distinct hex values', () => {
  assert.ok(f.PALETTE.length >= 15);
  assert.equal(new Set(f.PALETTE.map(c => c.hex)).size, f.PALETTE.length);
  assert.ok(f.PALETTE.every(c => /^#[0-9a-f]{6}$/.test(c.hex)));
  assert.deepEqual([...f.PALETTE.slice(0, 3).map(c => c.hex)], ['#ff963f', '#28c5f6', '#ee62d2'], 'existing colours keep their place');
});

const at = (d, h) => new Date(2026, 11, d, h).toISOString();
test('a closed night stops bookings starting that night, not the night before running past midnight', () => {
  const busy = [{ table_id: 'a', starts_at: at(19, 0), ends_at: at(20, 0), kind: 'blocked' }];
  assert.equal(f.isSlotTaken('a', new Date(2026, 11, 19, 22), 180, busy), true);
  assert.equal(f.isSlotTaken('a', new Date(2026, 11, 18, 23), 180, busy), false);
  assert.equal(f.isSlotTaken('b', new Date(2026, 11, 19, 22), 180, busy), false);
  const booking = [{ table_id: 'a', starts_at: at(18, 23), ends_at: at(19, 2) }];
  assert.equal(f.isSlotTaken('a', new Date(2026, 11, 19, 1), 120, booking), true, 'bookings still block any overlap');
});

test('the availability view shows open, closed and booked tables for the chosen nights', () => {
  const range = f.nightsRange(new Date(2026, 11, 19, 15), 2);
  assert.equal(range.start.getDate(), 19);
  assert.equal(range.end.getDate(), 21);
  const busy = [
    { table_id: 'closed', starts_at: at(20, 0), ends_at: at(21, 0), kind: 'blocked' },
    { table_id: 'booked', starts_at: at(19, 22), ends_at: at(20, 1), kind: 'booking' },
    { table_id: 'early', starts_at: at(18, 22), ends_at: at(19, 1), kind: 'booking' },
  ];
  assert.deepEqual({ ...f.availabilityStates(['open', 'closed', 'booked', 'early'], busy, range) },
    { open: 'open', closed: 'closed', booked: 'booked', early: 'open' });
});

test('floors are grouped by building in saved order', () => {
  const groups = f.groupByBuilding([
    { building: 'Garden', name: 'Ground', sort_order: 2 },
    { building: 'Main', name: 'Rooftop', sort_order: 1 },
    { building: 'Main', name: 'Ground', sort_order: 0 },
  ]);
  assert.deepEqual([...groups.map(g => `${g.building}:${g.areas.map(a => a.name).join('+')}`)], ['Main:Ground+Rooftop', 'Garden:Ground']);
});

test('shapes have different marker sizes', () => {
  assert.equal(f.tableSize('round').w, f.tableSize('round').h);
  assert.ok(f.tableSize('long').w > f.tableSize('square').w);
  assert.deepEqual({ ...f.tableSize('unknown') }, { ...f.tableSize('square') });
});
