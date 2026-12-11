const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, require = () => ({})) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require });
  return exports;
}
const extraction = load('supabase/functions/_shared/menu-extraction.ts');
const { parseMenuText } = load('utils/menu-ocr.ts', () => extraction);
const line = (text, y, x = 0.1, width = 0.5) => ({ text, x, y, width, height: 0.03 });
const plain = value => JSON.parse(JSON.stringify(value));

test('local OCR pairs names with right-aligned prices and preserves sections', () => {
  const result = parseMenuText([[
    line('Cocktails', 0.1), line('Mojito', 0.2), line('CHF 16.00', 0.201, 0.8, 0.1),
    line('Bites', 0.4), line('Suya .... ₦5,500', 0.5), line('Spring rolls 12,50 €', 0.6),
    line('Market fish', 0.7), line('Tel +41 12345678', 0.9),
  ]]);
  assert.deepEqual(plain(result.items), [
    { name: 'Mojito', price: 16, section: 'Cocktails', type: 'drink', description: null },
    { name: 'Suya', price: 5500, section: 'Bites', type: 'food', description: null },
    { name: 'Spring rolls', price: 12.5, section: 'Bites', type: 'food', description: null },
  ]);
  assert.equal(result.currency, null); // mixed currencies must be reviewed
});

test('OCR deduplicates overlapping photos, retains sizes, and avoids ambiguous or footer prices', () => {
  const page = [line('Beers', 0), line('Beer (small) 5.50 CHF', 0.1), line('Beer (large) 8.- CHF', 0.2),
    line('Wine 8 / 35', 0.3), line('Service 10%', 0.4), line('Total 50', 0.5)];
  const result = parseMenuText([page, page]);
  assert.deepEqual(plain(result.items.map(item => [item.name, item.price])), [['Beer (small)', 5.5], ['Beer (large)', 8]]);
  assert.equal(result.currency, 'CHF');
});

test('local scanner reads all photos without invoking Supabase or uploading', async () => {
  const calls = [];
  const { scanMenuPhotos } = load('features/menu-import/scan.ts', name => {
    if (name === 'react-native') return { Platform: { OS: 'ios' } };
    if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => ({ recognizeText: async uri => { calls.push(uri); return [line('Mojito 16 CHF', 0)]; } }) };
    if (name === '@/utils/menu-ocr') return { parseMenuText };
    if (name.includes('supabase')) throw new Error('Local OCR must not use Supabase');
    return {};
  });
  const result = await scanMenuPhotos([{ uri: 'file:///a.jpg' }, { uri: 'file:///b.jpg' }]);
  assert.deepEqual(calls, ['file:///a.jpg', 'file:///b.jpg']);
  assert.equal(result.items.length, 1);
  await assert.rejects(() => scanMenuPhotos([]), /Choose 1 to 5/);
});

test('older development builds fail before opening the picker', async () => {
  const { pickMenuPhotos } = load('features/menu-import/scan.ts', name => {
    if (name === 'react-native') return { Platform: { OS: 'android' } };
    if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
    if (name === 'expo-image-picker') return { requestMediaLibraryPermissionsAsync: () => assert.fail('Must not open picker') };
    return {};
  });
  await assert.rejects(() => pickMenuPhotos('library'), /latest development build/);
});
