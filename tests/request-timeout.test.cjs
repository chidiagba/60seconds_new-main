const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
test('email and menu processing retain their endpoint allowances and caller cancellation', async () => {
 const calls = [], timers = [], cleared = [];
 const exports = {};
 const source = ts.transpileModule(fs.readFileSync('lib/supabase.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(source, { exports, require: name => name === '@supabase/supabase-js' ? {createClient:()=>({})} : {}, process:{env:{EXPO_PUBLIC_SUPABASE_URL:'https://test.invalid',EXPO_PUBLIC_SUPABASE_ANON_KEY:'test'}}, AbortController,
  fetch: async (url, options) => {calls.push({url,options}); return {};},
  setTimeout: (fn, delay) => {timers.push(delay);return timers.length;}, clearTimeout: id => cleared.push(id), });
 for (const [path, delay] of [['rest/v1/events',15000],['functions/v1/send-otp',45000],['functions/v1/menu-scan',135000],['functions/v1/floor-plan-import',135000],['functions/v1/seating-map-import',135000]]) {
  await exports.fetchWithTimeout('https://test.invalid/'+path);
  assert.equal(timers.at(-1),delay);
 }
 assert.equal(cleared.length,5);
 const controller = new AbortController(); controller.abort();
 await exports.fetchWithTimeout('https://test.invalid/rest/v1/events',{signal:controller.signal});
 assert.equal(calls.at(-1).options.signal.aborted,true);
 const count = timers.length;
 await exports.fetchWithTimeout('https://test.invalid/storage/v1/object/menu-scans/a',{method:'POST'});
 assert.equal(timers.length,count);
});
