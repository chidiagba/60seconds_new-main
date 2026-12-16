import { matchBankCode } from '../_shared/paystack-banks.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const catalog = [
  { name: 'Access Bank', code: '044' }, { name: 'Access Bank (Diamond)', code: '063' }, { name: 'Guaranty Trust Bank', code: '058' },
  { name: 'United Bank For Africa', code: '033' }, { name: 'First Bank of Nigeria', code: '011' }, { name: 'First City Monument Bank', code: '214' },
  { name: 'Moniepoint MFB', code: '50515' }, { name: 'Stanbic IBTC Bank', code: '221' }, { name: 'Zenith Bank', code: '057' },
  { name: 'OPay Digital Services Limited (OPay)', code: '999992' }, { name: 'Kuda Bank', code: '50211' }, { name: 'Wema Bank', code: '035' },
  { name: 'ALAT by WEMA', code: '035A' },
];

Deno.test('names people use find the Paystack bank', () => {
  const cases: [string, string][] = [
    ['Access Bank', '044'], ['Access Bank (Diamond)', '063'], ['GTBank', '058'], ['gtb', '058'], ['Guaranty Trust Bank Plc', '058'],
    ['UBA', '033'], ['First Bank', '011'], ['First Bank of Nigeria', '011'], ['FCMB', '214'],
    ['Moniepoint Microfinance Bank', '50515'], ['Stanbic IBTC', '221'], ['Zenith', '057'], ['OPay', '999992'], ['Kuda Bank', '50211'],
    ['Wema Bank', '035'], ['ALAT by Wema', '035A'],
  ];
  for (const [name, code] of cases) assert(matchBankCode(catalog, name) === code, `${name} → ${matchBankCode(catalog, name)}, wanted ${code}`);
});

Deno.test('unknown or ambiguous names are not guessed', () => {
  assert(matchBankCode(catalog, 'Bank') === '', 'too vague');
  assert(matchBankCode(catalog, 'Totally Unknown Bank') === '', 'unknown');
  assert(matchBankCode(catalog, '') === '', 'empty');
});
