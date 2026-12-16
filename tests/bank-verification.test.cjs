const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
const mod = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('utils/function-error.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: mod, Response });
const { functionErrorMessage } = mod;
const httpError = body => ({ message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify(body), { status: 422 }) });

test('the server\'s reason reaches the business instead of a generic failure', async () => {
  assert.equal(await functionErrorMessage(httpError({ verified: false, verificationReason: 'Nigerian account numbers have exactly 10 digits.' }), null, 'x'), 'Nigerian account numbers have exactly 10 digits.');
  assert.equal(await functionErrorMessage(httpError({ error: 'Unauthorized' }), null, 'x'), 'Unauthorized');
  assert.equal(await functionErrorMessage(null, { verificationStatus: 'failed', verificationReason: 'Bank not found' }, 'x'), 'Bank not found');
  assert.equal(await functionErrorMessage({ message: 'Edge Function returned a non-2xx status code', context: new Response('oops', { status: 500 }) }, null, 'Fallback'), 'Fallback');
  assert.equal(await functionErrorMessage({ message: 'Failed to fetch' }, null, 'Fallback'), 'Failed to fetch');
});

test('Nigerian bank accounts default to Paystack and send the bank code', () => {
  const src = fs.readFileSync('app/bank-accounts.tsx', 'utf8');
  assert.match(src, /if \(!businessBankAccount\) setPayoutProvider\(String\(countryCode \|\| ''\)\.toUpperCase\(\) === 'NG' \? 'paystack' : 'stripe'\)/);
  assert.match(src, /bankCode: bankCodes\[bankName\.trim\(\)\] \|\| ''/);
  assert.match(src, /bankCode: bankAccountData\.bankCode/);
});
