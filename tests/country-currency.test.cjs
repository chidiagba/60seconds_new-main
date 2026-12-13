const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
const load = file => { const exports = {}; vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports }); return exports; };
const cc = load('utils/country-currency.ts');

test('every country has its own currency, not USD', () => {
  const cases = { GH: 'GHS', CI: 'XOF', SN: 'XOF', CM: 'XAF', NG: 'NGN', KE: 'KES', ZA: 'ZAR', RW: 'RWF', UG: 'UGX', CH: 'CHF', DE: 'EUR', BG: 'EUR', GB: 'GBP', AE: 'AED', US: 'USD' };
  for (const [code, currency] of Object.entries(cases)) {
    assert.equal(cc.resolveCurrencyFromCountry({ countryCode: code }), currency, code);
    assert.equal(cc.currencyForCountry(code.toLowerCase()), currency, code);
  }
  assert.ok(Object.keys(cc.CURRENCY_BY_COUNTRY_CODE).length >= 240);
  assert.equal(cc.resolveCurrencyFromCountry({ country: 'Ghana' }), 'GHS');
  assert.equal(cc.resolveCurrencyFromCountry({ countryCode: 'ZZ', fallbackCurrency: 'eur' }), 'EUR');
  assert.equal(cc.currencyForCountry('ZZ'), null);
});

test('the app and the database use the same list', () => {
  const sql = fs.readFileSync('supabase/migrations/20261215110000_country_currency.sql', 'utf8');
  const fromSql = Object.fromEntries([...sql.matchAll(/\('([A-Z]{2})','([A-Z]{3})'\)/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(fromSql, JSON.parse(JSON.stringify(cc.CURRENCY_BY_COUNTRY_CODE)));
});

test('sign-up takes the currency from the country, even when an older app sent USD', () => {
  const src = fs.readFileSync('supabase/functions/create-signup-user/index.ts', 'utf8');
  const body = src.slice(src.indexOf('export const resolveSignupCurrency'), src.indexOf('Deno.serve('));
  const out = ts.transpileModule(`type SignupBody = { profileData?: any };\n${body}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  vm.runInNewContext(out, { exports, currencyForCountry: cc.currencyForCountry, resolveCurrencyFromCountry: cc.resolveCurrencyFromCountry });
  assert.equal(exports.resolveSignupCurrency({ country_code: 'GH', currency: 'USD' }), 'GHS');
  assert.equal(exports.resolveSignupCurrency({ country: 'Ghana', currency: 'USD' }), 'GHS');
  assert.equal(exports.resolveSignupCurrency({ country_code: 'US' }), 'USD');
  assert.equal(exports.resolveSignupCurrency({ country_code: 'ZZ', currency: 'eur' }), 'EUR');
  assert.equal(exports.resolveSignupCurrency({}), 'USD');
});
