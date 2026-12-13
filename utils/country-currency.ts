/**
 * The currency of every country (ISO 3166-1 alpha-2 → ISO 4217). A business's prices default to the
 * currency of the country it chose at sign-up. Keep in step with public.currency_for_country()
 * (tests/country-currency.test.cjs checks both lists match).
 * Where the US dollar is legal tender alongside or instead of a local currency (EC, PA, SV, ZW…), USD.
 */
export const CURRENCY_BY_COUNTRY_CODE: Readonly<Record<string, string>> = {
  AD: 'EUR', AE: 'AED', AF: 'AFN', AG: 'XCD', AI: 'XCD', AL: 'ALL', AM: 'AMD', AO: 'AOA', AR: 'ARS', AS: 'USD',
  AT: 'EUR', AU: 'AUD', AW: 'AWG', AX: 'EUR', AZ: 'AZN', BA: 'BAM', BB: 'BBD', BD: 'BDT', BE: 'EUR', BF: 'XOF',
  BG: 'EUR', BH: 'BHD', BI: 'BIF', BJ: 'XOF', BL: 'EUR', BM: 'BMD', BN: 'BND', BO: 'BOB', BQ: 'USD', BR: 'BRL',
  BS: 'BSD', BT: 'BTN', BV: 'NOK', BW: 'BWP', BY: 'BYN', BZ: 'BZD', CA: 'CAD', CC: 'AUD', CD: 'CDF', CF: 'XAF',
  CG: 'XAF', CH: 'CHF', CI: 'XOF', CK: 'NZD', CL: 'CLP', CM: 'XAF', CN: 'CNY', CO: 'COP', CR: 'CRC', CU: 'CUP',
  CV: 'CVE', CW: 'XCG', CX: 'AUD', CY: 'EUR', CZ: 'CZK', DE: 'EUR', DJ: 'DJF', DK: 'DKK', DM: 'XCD', DO: 'DOP',
  DZ: 'DZD', EC: 'USD', EE: 'EUR', EG: 'EGP', EH: 'MAD', ER: 'ERN', ES: 'EUR', ET: 'ETB', FI: 'EUR', FJ: 'FJD',
  FK: 'FKP', FM: 'USD', FO: 'DKK', FR: 'EUR', GA: 'XAF', GB: 'GBP', GD: 'XCD', GE: 'GEL', GF: 'EUR', GG: 'GBP',
  GH: 'GHS', GI: 'GIP', GL: 'DKK', GM: 'GMD', GN: 'GNF', GP: 'EUR', GQ: 'XAF', GR: 'EUR', GS: 'GBP', GT: 'GTQ',
  GU: 'USD', GW: 'XOF', GY: 'GYD', HK: 'HKD', HM: 'AUD', HN: 'HNL', HR: 'EUR', HT: 'HTG', HU: 'HUF', ID: 'IDR',
  IE: 'EUR', IL: 'ILS', IM: 'GBP', IN: 'INR', IO: 'USD', IQ: 'IQD', IR: 'IRR', IS: 'ISK', IT: 'EUR', JE: 'GBP',
  JM: 'JMD', JO: 'JOD', JP: 'JPY', KE: 'KES', KG: 'KGS', KH: 'KHR', KI: 'AUD', KM: 'KMF', KN: 'XCD', KP: 'KPW',
  KR: 'KRW', KW: 'KWD', KY: 'KYD', KZ: 'KZT', LA: 'LAK', LB: 'LBP', LC: 'XCD', LI: 'CHF', LK: 'LKR', LR: 'LRD',
  LS: 'LSL', LT: 'EUR', LU: 'EUR', LV: 'EUR', LY: 'LYD', MA: 'MAD', MC: 'EUR', MD: 'MDL', ME: 'EUR', MF: 'EUR',
  MG: 'MGA', MH: 'USD', MK: 'MKD', ML: 'XOF', MM: 'MMK', MN: 'MNT', MO: 'MOP', MP: 'USD', MQ: 'EUR', MR: 'MRU',
  MS: 'XCD', MT: 'EUR', MU: 'MUR', MV: 'MVR', MW: 'MWK', MX: 'MXN', MY: 'MYR', MZ: 'MZN', NA: 'NAD', NC: 'XPF',
  NE: 'XOF', NF: 'AUD', NG: 'NGN', NI: 'NIO', NL: 'EUR', NO: 'NOK', NP: 'NPR', NR: 'AUD', NU: 'NZD', NZ: 'NZD',
  OM: 'OMR', PA: 'USD', PE: 'PEN', PF: 'XPF', PG: 'PGK', PH: 'PHP', PK: 'PKR', PL: 'PLN', PM: 'EUR', PN: 'NZD',
  PR: 'USD', PS: 'ILS', PT: 'EUR', PW: 'USD', PY: 'PYG', QA: 'QAR', RE: 'EUR', RO: 'RON', RS: 'RSD', RU: 'RUB',
  RW: 'RWF', SA: 'SAR', SB: 'SBD', SC: 'SCR', SD: 'SDG', SE: 'SEK', SG: 'SGD', SH: 'SHP', SI: 'EUR', SJ: 'NOK',
  SK: 'EUR', SL: 'SLE', SM: 'EUR', SN: 'XOF', SO: 'SOS', SR: 'SRD', SS: 'SSP', ST: 'STN', SV: 'USD', SX: 'XCG',
  SY: 'SYP', SZ: 'SZL', TC: 'USD', TD: 'XAF', TF: 'EUR', TG: 'XOF', TH: 'THB', TJ: 'TJS', TK: 'NZD', TL: 'USD',
  TM: 'TMT', TN: 'TND', TO: 'TOP', TR: 'TRY', TT: 'TTD', TV: 'AUD', TW: 'TWD', TZ: 'TZS', UA: 'UAH', UG: 'UGX',
  UM: 'USD', US: 'USD', UY: 'UYU', UZ: 'UZS', VA: 'EUR', VC: 'XCD', VE: 'VES', VG: 'USD', VI: 'USD', VN: 'VND',
  VU: 'VUV', WF: 'XPF', WS: 'WST', XK: 'EUR', YE: 'YER', YT: 'EUR', ZA: 'ZAR', ZM: 'ZMW', ZW: 'USD',
};

const CURRENCY_BY_COUNTRY_NAME: Record<string, string> = {
  ghana: 'GHS',
  kenya: 'KES',
  'south africa': 'ZAR',
  "côte d'ivoire": 'XOF',
  "cote d'ivoire": 'XOF',
  'ivory coast': 'XOF',
  senegal: 'XOF',
  cameroon: 'XAF',
  rwanda: 'RWF',
  uganda: 'UGX',
  tanzania: 'TZS',
  egypt: 'EGP',
  morocco: 'MAD',
  germany: 'EUR',
  france: 'EUR',
  'united arab emirates': 'AED',
  switzerland: 'CHF',
  'united kingdom': 'GBP',
  uk: 'GBP',
  usa: 'USD',
  'united states': 'USD',
  india: 'INR',
  nigeria: 'NGN',
  canada: 'CAD',
  australia: 'AUD',
};

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  switzerland: 'CH',
  'united kingdom': 'GB',
  uk: 'GB',
  usa: 'US',
  'united states': 'US',
  india: 'IN',
  nigeria: 'NG',
  canada: 'CA',
  australia: 'AU',
};

const normalizeCountryCode = (countryCode?: string | null): string => {
  return (countryCode || '').trim().toUpperCase();
};

const normalizeCountryName = (country?: string | null): string => {
  return (country || '').trim().toLowerCase();
};

/** The currency of a country code, or null when the code is unknown. */
export function currencyForCountry(countryCode?: string | null): string | null {
  return CURRENCY_BY_COUNTRY_CODE[(countryCode || '').trim().toUpperCase()] ?? null;
}

export function resolveCurrencyFromCountry(input: {
  countryCode?: string | null;
  country?: string | null;
  fallbackCurrency?: string;
}): string {
  const fallbackCurrency = (input.fallbackCurrency || 'USD').trim().toUpperCase();
  const code = normalizeCountryCode(input.countryCode);
  const name = normalizeCountryName(input.country);

  if (code) {
    if (CURRENCY_BY_COUNTRY_CODE[code]) {
      return CURRENCY_BY_COUNTRY_CODE[code];
    }
  }

  if (name) {
    const mappedCode = COUNTRY_NAME_TO_CODE[name];
    if (mappedCode) {
      if (CURRENCY_BY_COUNTRY_CODE[mappedCode]) {
        return CURRENCY_BY_COUNTRY_CODE[mappedCode];
      }
    }

    if (CURRENCY_BY_COUNTRY_NAME[name]) {
      return CURRENCY_BY_COUNTRY_NAME[name];
    }
  }

  return fallbackCurrency;
}

/** A guest checkout uses one currency, chosen with the event's offers. */
export function resolveEventCurrency(products: readonly { currency?: string | null }[], fallback: string): string {
  const selected = new Set(products.map(product => product.currency?.trim().toUpperCase()).filter(Boolean));
  if (selected.size > 1) throw new Error('Choose the same currency for all tickets, drinks and other offers in this event.');
  const currency = selected.values().next().value || fallback.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Choose a valid event currency.');
  return currency;
}
