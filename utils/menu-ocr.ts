import { parseMenuPrice } from '../supabase/functions/_shared/menu-extraction';
import type { ExtractedItem, MenuKind } from './menu-import';

// Both platforms return normalized coordinates with the origin at the top left.
export type MenuTextLine = { text: string; x: number; y: number; width: number; height: number };
const currencyToken = '(?:CHF|NGN|EUR|USD|GBP|₦|€|£|\\$)';
const amount = '\\d+(?:[.,]\\d+)*';
const priceEnding = '(?:[.,][–-]|[.–-])?';
const priceOnly = new RegExp(`^${currencyToken}?\\s*(${amount})\\s*${currencyToken}?\\s*${priceEnding}$`, 'i');
const pricedItem = new RegExp(`^(.+?)\\s+(?:${currencyToken}\\s*)?(${amount})\\s*${priceEnding}\\s*(?:${currencyToken})?$`, 'i');
const sectionName = /^(cocktails?|mocktails?|beers?|wines?|spirits?|drinks?|soft drinks?|coffee|tea|food|bites|starters?|mains?|desserts?|burgers?|pizza|snacks?|merchandise)$/i;
const foodSection = /food|bites|starter|main|dessert|burger|pizza|snack/i;

/** Conservative OCR import: only rows with a readable name and printed price. */
// ponytail: single-column price matching; add layout-aware parsing for automatic multi-size imports.
export function parseMenuText(pages: MenuTextLine[][]) {
  const items: ExtractedItem[] = [];
  const seen = new Set<string>();
  const currencies = new Set<string>();
  for (const page of pages) {
    const lines = page.map(line => ({ ...line, text: line.text.replace(/[.·…]{2,}/g, ' ').replace(/\s+/g, ' ').trim() })).filter(line => line.text);
    for (const line of lines) {
      for (const [pattern, code] of [[/\bCHF\b/i, 'CHF'], [/₦|\bNGN\b/i, 'NGN'], [/€|\bEUR\b/i, 'EUR'], [/£|\bGBP\b/i, 'GBP'], [/\bUSD\b/i, 'USD']] as const) {
        if (pattern.test(line.text)) currencies.add(code);
      }
    }
    // OCR often reads the name and right-aligned price as separate blocks.
    const used = new Set<MenuTextLine>();
    const rows = lines.filter(line => !priceOnly.test(line.text)).map(line => {
      if (pricedItem.test(line.text)) return line;
      const price = lines.filter(other => priceOnly.test(other.text) && !used.has(other)
        && other.x >= line.x + line.width * 0.8
        && Math.abs(other.y + other.height / 2 - line.y - line.height / 2) <= Math.max(line.height, other.height) * 0.6)
        .sort((a, b) => a.x - b.x)[0];
      if (!price) return line;
      used.add(price);
      return { ...line, text: `${line.text} ${price.text}` };
    }).sort((a, b) => a.y - b.y || a.x - b.x);
    let section: string | null = null;
    for (const row of rows) {
      const match = row.text.match(pricedItem);
      if (!match) {
        if (sectionName.test(row.text)) section = row.text.slice(0, 60);
        continue;
      }
      const name = match[1].replace(/[.·…\s-]+$/, '').trim();
      const price = parseMenuPrice(match[2]);
      // Skip ambiguous size/price rows and footer details rather than assigning a wrong price.
      if (!name || name.length > 80 || !/\p{L}/u.test(name) || price == null
        || /\d\s*[/|]\s*\d|\s\d+(?:[.,]\d+)?(?:\s|$)/.test(name)
        || /\b(tel|phone|www|total|tax|service|vat|opening|hours)\b|@|%/i.test(name)) continue;
      const key = `${section || ''}|${name}`.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const type: MenuKind = /merchandise/i.test(section || '') ? 'merchandise' : foodSection.test(section || '') ? 'food' : 'drink';
      items.push({ name, price, section, type, description: null });
      if (items.length === 200) break;
    }
    if (items.length === 200) break;
  }
  return {
    items,
    currency: currencies.size === 1 ? [...currencies][0] : null,
    notes: 'Read on your device. Check every name, price and type. Unpriced items and complex size columns may need to be added by hand.',
  };
}
