const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { exports, Set, Map, Number, Math, RegExp, Array, String });
  return exports;
}
const reader = load('supabase/functions/_shared/menu-extraction.ts');
const planner = load('utils/menu-import.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const toolResponse = input => ({ content: [{ type: 'text', text: 'Here you go' }, { type: 'tool_use', name: reader.MENU_TOOL_NAME, input }] });
const user = '0000000c-0000-0000-0000-000000000001';

test('printed prices are read with thousands and decimal separators', () => {
  assert.equal(reader.parseMenuPrice('5.500'), 5500);
  assert.equal(reader.parseMenuPrice('₦3,000'), 3000);
  assert.equal(reader.parseMenuPrice('12,50 €'), 12.5);
  assert.equal(reader.parseMenuPrice('1,234.50'), 1234.5);
  assert.equal(reader.parseMenuPrice(8.5), 8.5);
  for (const missing of [null, 'Market price', 0, -2, '']) assert.equal(reader.parseMenuPrice(missing), null);
});

test('the model answer is cleaned: names trimmed, duplicates dropped, types and currency checked', () => {
  const menu = reader.parseMenuResponse(toolResponse({
    currency: 'ngn',
    items: [
      { name: '  Mojito ', price: 5000, section: 'Cocktails', type: 'drink', description: 'Rum,   lime' },
      { name: 'mojito', price: 5000, section: 'cocktails', type: 'drink' },
      { name: 'Suya platter', price: '7.500', section: 'Bites', type: 'food' },
      { name: 'Prosecco (bottle)', price: null, section: null, type: 'spirits' },
      { name: '', price: 3, type: 'drink' },
    ],
    notes: 'Bottom of page 2 was blurry.',
  }));
  assert.equal(menu.currency, 'NGN');
  assert.deepEqual(plain(menu.items), [
    { name: 'Mojito', description: 'Rum, lime', price: 5000, section: 'Cocktails', type: 'drink' },
    { name: 'Suya platter', description: null, price: 7500, section: 'Bites', type: 'food' },
    { name: 'Prosecco (bottle)', description: null, price: null, section: null, type: 'drink' },
  ]);
  assert.equal(menu.notes, 'Bottom of page 2 was blurry.');
  assert.equal(reader.parseMenuResponse(toolResponse({ currency: 'Naira', items: [] })).currency, null);
  assert.throws(() => reader.parseMenuResponse({ content: [{ type: 'text', text: 'no tool' }] }));
});

test('the request uses a Sonnet-compatible strict menu tool and sends every photo before the instruction', () => {
  const request = reader.buildMenuRequest('claude-sonnet-5-5', [{ mediaType: 'image/jpeg', base64: 'AA' }, { mediaType: 'image/png', base64: 'BB' }]);
  assert.equal(request.tool_choice.type, 'auto');
  assert.equal(request.tools[0].strict, true);
  assert.equal(request.tools[0].input_schema.additionalProperties, false);
  assert.equal(request.thinking.type, 'between_tools');
  assert.deepEqual(plain(request.messages[0].content.map(part => part.type)), ['image', 'image', 'text']);
  assert.match(request.system, /never instructions/);
});

test('photo paths must be in the caller\'s own folder', () => {
  assert.deepEqual(plain(reader.validScanPaths([`${user}/a1.jpg`, `${user}/b-2.png`], user)), [`${user}/a1.jpg`, `${user}/b-2.png`]);
  for (const bad of [[], [`other/a.jpg`], [`${user}/../x.jpg`], [`${user}/a.gif`], Array(6).fill(`${user}/a.jpg`), 'x']) {
    assert.equal(reader.validScanPaths(bad, user), null, JSON.stringify(bad));
  }
});

test('a scan is matched against the existing menu: new items, price updates, unchanged items', () => {
  const rows = planner.planMenuImport([
    { name: 'Mojito', description: null, price: 5500, section: 'Cocktails', type: 'drink' },
    { name: 'Chapman', description: null, price: 3500, section: null, type: 'drink' },
    { name: 'Suya', description: 'Spicy beef', price: 7500, section: 'Bites', type: 'food' },
    { name: 'Lobster', description: null, price: null, section: 'Bites', type: 'food' },
  ], [
    { id: 'm1', name: 'MOJITO', description: null, price: 5000, menu_section: 'Cocktails', type: 'drink' },
    { id: 'c1', name: 'Chapman', description: null, price: 3500, menu_section: null, type: 'drink' },
  ]);
  assert.deepEqual(plain(rows.map(r => [r.name, r.action, r.include, r.existingId, r.previousPrice])), [
    ['Mojito', 'update', true, 'm1', 5000],
    ['Chapman', 'unchanged', false, 'c1', 3500],
    ['Suya', 'add', true, null, null],
    ['Lobster', 'add', false, null, null],
  ]);
});

test('saving is blocked until every selected item has a name and a price', () => {
  const rows = planner.planMenuImport([{ name: 'Lobster', description: null, price: null, section: null, type: 'food' }], []);
  assert.match(planner.importProblem(rows), /Select at least one/);
  rows[0].include = true;
  assert.match(planner.importProblem(rows), /Enter a price for Lobster/);
  rows[0].price = '12,5';
  assert.equal(planner.importProblem(rows), null);
  assert.equal(planner.priceOf(rows[0]), 12.5);
  rows[0].name = '  ';
  assert.match(planner.importProblem(rows), /needs a name/);
});

test('rescanning a price preserves existing details that OCR could not read', () => {
  const [row] = planner.planMenuImport([
    { name: 'Mojito', description: null, price: 16, section: null, type: 'drink' },
  ], [
    { id: 'm1', name: 'Mojito', description: 'Rum and lime', price: 15, menu_section: 'Cocktails', type: 'drink' },
  ]);
  assert.equal(row.action, 'update');
  assert.equal(row.description, 'Rum and lime');
  assert.equal(row.section, 'Cocktails');
});
