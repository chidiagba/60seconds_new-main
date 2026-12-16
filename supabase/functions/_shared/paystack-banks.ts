// Matches the bank name a business picked or typed to Paystack's bank list.
// Paystack's names differ from what people use ("GTBank" is "Guaranty Trust Bank",
// "Moniepoint Microfinance Bank" is "Moniepoint MFB"), so exact matching alone fails.

export type PaystackBank = { name: string; code: string };

export const normalizeBankName = (value: string) =>
  String(value || '').toLowerCase()
    .replace(/micro\s*finance\s*bank/g, 'mfb')
    .replace(/\bplc\b|\blimited\b|\bltd\b|\bnigeria\b|\bnig\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Common names → Paystack's name (normalised). */
const ALIASES: Record<string, string> = {
  gtbank: 'guaranty trust bank', gtb: 'guaranty trust bank', 'gt bank': 'guaranty trust bank', 'gtco': 'guaranty trust bank',
  uba: 'united bank for africa', fcmb: 'first city monument bank', 'first bank': 'first bank of', firstbank: 'first bank of',
  stanbic: 'stanbic ibtc bank', 'stanbic ibtc': 'stanbic ibtc bank', zenith: 'zenith bank', access: 'access bank',
  wema: 'wema bank', alat: 'alat by wema', sterling: 'sterling bank', fidelity: 'fidelity bank', union: 'union bank of',
  ecobank: 'ecobank', polaris: 'polaris bank', keystone: 'keystone bank', providus: 'providus bank', kuda: 'kuda bank',
  moniepoint: 'moniepoint mfb', opay: 'opay', palmpay: 'palmpay',
};

const words = (value: string) => new Set(value.split(' ').filter(w => w.length > 1 && w !== 'bank'));

export function matchBankCode(catalog: PaystackBank[], bankName: string): string {
  const wanted = normalizeBankName(bankName);
  if (!wanted) return '';
  const target = ALIASES[wanted] ?? wanted;
  const list = catalog.map(b => ({ ...b, key: normalizeBankName(b.name) })).filter(b => b.code);
  const exact = list.find(b => b.key === target);
  if (exact) return exact.code;
  const starts = list.filter(b => b.key.startsWith(target));
  if (starts.length === 1) return starts[0].code;
  const contains = list.filter(b => b.key.includes(target) || (target.length >= 4 && target.includes(b.key)));
  if (contains.length === 1) return contains[0].code;
  // Every meaningful word of the name appears in exactly one bank.
  const want = words(target);
  if (!want.size) return '';
  const byWords = list.filter(b => { const have = words(b.key); return [...want].every(w => have.has(w)); });
  return byWords.length === 1 ? byWords[0].code : '';
}
