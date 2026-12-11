const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Loads the TypeScript utils (which import each other with .ts paths) as CommonJS.
const cache = new Map();
function load(file) {
  const full = path.resolve(file);
  if (cache.has(full)) return cache.get(full).exports;
  const module = { exports: {} };
  cache.set(full, module);
  const js = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  new Function('exports', 'require', 'module', js)(module.exports, spec => spec.startsWith('.') ? load(path.join(path.dirname(full), spec)) : require(spec), module);
  return module.exports;
}
const x = load('utils/xlsx-writer.ts');
const w = load('utils/analytics-workbook.ts');

/** Reads the zip back into { name: text }; fflate checks every CRC. */
function unzip(bytes) {
  const files = {};
  for (const [name, data] of Object.entries(require('fflate').unzipSync(bytes))) files[name] = Buffer.from(data).toString('utf8');
  return files;
}

const report = {
  period: { start: '2026-11-09T12:00:00Z', end: '2026-12-09T12:00:00Z', previousStart: '2026-10-10T12:00:00Z', timezone: 'Africa/Lagos' },
  money: [
    { currency: 'EUR', gross: 120, net: 115.38, fees: 4.62, discounts: 0, refunds: 0, refundCount: 0, orders: 3, itemsSold: 4, averageOrder: 40, previousGross: 100, previousOrders: 2 },
    { currency: 'NGN', gross: 250000, net: 240384.62, fees: 9615.38, discounts: 5000, refunds: 10000, refundCount: 1, orders: 12, itemsSold: 30, averageOrder: 20833.33, previousGross: 0, previousOrders: 0 },
  ],
  timeline: [{ day: '2026-12-01', currency: 'NGN', gross: 250000, orders: 12 }, { day: '2026-11-20', currency: 'EUR', gross: 120, orders: 3 }],
  products: [{ productId: null, name: '=HYPERLINK("http://evil")', type: 'drink', currency: 'NGN', quantity: 20, revenue: 100000, orders: 8 },
    { productId: null, name: 'VIP <table> & "bottle"', type: 'table', currency: 'NGN', quantity: 2, revenue: 150000, orders: 2 }],
  categories: [{ type: 'drink', currency: 'NGN', quantity: 20, revenue: 100000 }],
  customers: { total: 10, new: 7, returning: 3, members: 6, guests: 4, repeatInPeriod: 2, previousTotal: 5 },
  topCustomers: [{ currency: 'NGN', name: 'Ada Ọkafọ́r', member: true, orders: 3, spent: 90000 }],
  places: { cities: [{ name: 'Lagos', customers: 8 }], countries: [{ name: 'Nigeria', customers: 9 }] },
  heatmap: [{ weekday: 5, hour: 22, orders: 7 }, { weekday: 6, hour: 23, orders: 3 }],
  attendance: { tickets: { issued: 40, scanned: 30 }, products: { issued: 20, collected: 15 }, eventTables: { bookings: 2, seats: 12, checkedInSeats: 10 },
    venueTables: { bookings: 5, confirmed: 4, checkedIn: 3, noShows: 1, cancelled: 1, averageParty: 4.5 } },
  events: [{ id: 'e1', name: 'Friday Night', startDate: '2026-12-04T21:00:00Z', currency: 'NGN', revenue: 150000, orders: 6, ticketsSold: 40, ticketsAvailable: 10, ticketsScanned: 30, views: 400, past: true }],
  views: { total: 900, uniqueViewers: 500, previousTotal: 600, bySubject: { event: 700, video: 150, storefront: 50 }, bySource: { app: 800, web: 100 }, daily: [{ day: '2026-12-01', views: 30 }] },
  generatedAt: '2026-12-09T12:00:00Z',
};

test('column letters go past Z', () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(x.columnName), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('sheet names are made valid and unique', () => {
  const taken = new Set();
  assert.equal(x.sheetName('Sales/Day: [all]?', taken), 'Sales Day   all');
  assert.equal(x.sheetName('Summary', taken), 'Summary');
  assert.equal(x.sheetName('summary', taken), 'summary 2');
  assert.equal(x.sheetName('A'.repeat(40), taken).length, 31);
});

test('base64 matches Node', () => {
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'é€😀']) assert.equal(x.toBase64(new TextEncoder().encode(s)), Buffer.from(s, 'utf8').toString('base64'));
  const random = Uint8Array.from({ length: 70001 }, (_, i) => (i * 37 + 11) % 256);
  assert.equal(x.toBase64(random), Buffer.from(random).toString('base64'));
});

test('the workbook is a valid zip with every part Excel needs', () => {
  const files = unzip(w.buildAnalyticsWorkbook(report, { businessName: 'Club & Co', periodLabel: 'Last 30 days' }, [
    { order_number: 'A1', ordered_at: '2026-12-01 22:10', payment_status: 'paid', buyer_type: 'guest', buyer: 'a***@x.com', event_name: 'Friday Night',
      item: '+cmd', item_type: 'drink', quantity: 2, unit_price: 5000, line_total: 10000, order_total: 10000, order_fee: 384.62, order_net: 9615.38, order_discount: 0, currency: 'NGN' },
  ]));
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'docProps/core.xml']) assert.ok(files[part], part);
  const sheets = [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(sheets, ['Summary', 'Sales by day', 'Products', 'Categories', 'Customers', 'Busiest times', 'Events', 'Views', 'Sales lines']);
  assert.equal(Object.keys(files).filter(n => n.startsWith('xl/worksheets/')).length, 9);
  assert.match(files['docProps/core.xml'], /Club &amp; Co/);
});

test('text is never a formula, and markup is escaped', () => {
  const files = unzip(w.buildAnalyticsWorkbook(report, { periodLabel: 'Last 30 days' }));
  const products = files['xl/worksheets/sheet3.xml'];
  assert.ok(!products.includes('<f>'));
  assert.match(products, /t="inlineStr"><is><t>=HYPERLINK\(&quot;http:\/\/evil&quot;\)<\/t>/);
  assert.match(products, /VIP &lt;table&gt; &amp; &quot;bottle&quot;/);
  assert.match(files['xl/worksheets/sheet5.xml'], /Ada Ọkafọ́r/);
});

test('numbers stay numbers with the right formats, and the sales lines are optional', () => {
  const files = unzip(w.buildAnalyticsWorkbook(report, { periodLabel: 'Last 30 days' }));
  assert.equal(Object.keys(files).filter(n => n.startsWith('xl/worksheets/')).length, 8);
  const summary = files['xl/worksheets/sheet1.xml'];
  // NGN leads (largest sales); the money cell uses style 4, the change is 20% for EUR and blank for NGN (no baseline)
  assert.match(summary, /<c r="A5" t="inlineStr"><is><t>NGN<\/t>/);
  assert.match(summary, /<c r="B5" s="4"><v>250000<\/v><\/c>/);
  assert.match(summary, /<c r="L6" s="7"><v>0.2<\/v><\/c>/);
  assert.match(summary, /<c r="L5" s="7"\/>/);
  const grid = files['xl/worksheets/sheet6.xml'];
  assert.match(grid, /<c r="X6" s="5"><v>7<\/v><\/c>/); // Friday (row 6) 22:00 is column X
  assert.match(grid, /<c r="Z6" s="5"><v>7<\/v><\/c>/); // row total
  assert.match(files['xl/worksheets/sheet1.xml'], /<pane ySplit="4"/);
});

test('identical reports give identical files', () => {
  const one = w.buildAnalyticsWorkbook(report, { periodLabel: 'Last 30 days' });
  assert.deepEqual(Buffer.from(one), Buffer.from(w.buildAnalyticsWorkbook(report, { periodLabel: 'Last 30 days' })));
});

test('an empty report still makes a workbook', () => {
  const empty = { ...report, money: [], timeline: [], products: [], categories: [], customers: null, topCustomers: [], places: { cities: [], countries: [] }, heatmap: [], events: [] };
  const files = unzip(w.buildAnalyticsWorkbook(empty, { periodLabel: 'Last 7 days' }, []));
  assert.match(files['xl/worksheets/sheet1.xml'], /No paid sales in this period/);
  assert.equal(w.workbookFileName('30d', new Date('2026-12-09T10:00:00Z')), '60seconds-report-30d-2026-12-09.xlsx');
});
