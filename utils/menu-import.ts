// Turns items read from menu photos into an editable import plan, matched against
// the business's existing menu so a re-scan updates prices instead of duplicating items.

export type MenuKind = 'drink' | 'food' | 'merchandise';
export type ExtractedItem = { name: string; description: string | null; price: number | null; section: string | null; type: MenuKind };
export type ExistingItem = { id: string; name: string; description: string | null; price: number; menu_section: string | null; type: string };

export type ImportRow = {
  key: string;
  include: boolean;
  action: 'add' | 'update' | 'unchanged';
  existingId: string | null;
  name: string;
  description: string;
  price: string;
  section: string;
  type: MenuKind;
  previousPrice: number | null;
};

const normalize = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function planMenuImport(extracted: ExtractedItem[], existing: ExistingItem[]): ImportRow[] {
  const byName = new Map(existing.map(item => [normalize(item.name), item]));
  return extracted.map((item, index) => {
    const match = byName.get(normalize(item.name)) || null;
    const price = item.price != null ? String(item.price) : '';
    const changed = !!match && (
      (item.price != null && Number(match.price) !== item.price)
      || (!!item.description && item.description !== match.description)
      || (!!item.section && item.section !== match.menu_section));
    const action: ImportRow['action'] = !match ? 'add' : changed ? 'update' : 'unchanged';
    return {
      key: `${index}-${normalize(item.name)}`,
      // Items without a printed price need one before they can be sold.
      include: action !== 'unchanged' && item.price != null,
      action,
      existingId: match?.id ?? null,
      name: item.name,
      description: item.description || match?.description || '',
      price,
      section: item.section || match?.menu_section || '',
      type: item.type,
      previousPrice: match ? Number(match.price) : null,
    };
  });
}

/** Returns a message for the first row that cannot be saved, or null when all included rows are valid. */
export function importProblem(rows: ImportRow[]): string | null {
  const chosen = rows.filter(row => row.include);
  if (!chosen.length) return 'Select at least one item to save.';
  for (const row of chosen) {
    if (!row.name.trim()) return 'Every selected item needs a name.';
    const price = Number(row.price.replace(',', '.'));
    if (!Number.isFinite(price) || price <= 0) return `Enter a price for ${row.name.trim() || 'each selected item'}.`;
    if (row.section.length > 60) return `The section for ${row.name} is too long.`;
  }
  return null;
}

export const priceOf = (row: Pick<ImportRow, 'price'>) => Math.round(Number(row.price.replace(',', '.')) * 100) / 100;
