// Seat keys and labels; mirrors the database functions in 20261214100000_seating_maps.sql.

export type SectionKind = 'seated' | 'standing';
export type RowStyle = 'letters' | 'numbers';

/** A section of a seating plan as the app uses it. */
export type SeatSection = {
  id?: string;
  key: string;
  name: string;
  kind: SectionKind;
  x: number; y: number; w: number; h: number;
  rows: number | null;
  seatsPerRow: number | null;
  rowStyle: RowStyle;
  removedSeats: string[];
  capacity: number | null;
};

export function rowLabel(i: number, style: RowStyle = 'letters'): string {
  if (style === 'numbers') return String(i);
  if (i <= 26) return String.fromCharCode(64 + i);
  return String.fromCharCode(64 + Math.floor((i - 1) / 26)) + String.fromCharCode(65 + ((i - 1) % 26));
}

export const seatKey = (sectionKey: string, row: string, seat: number) => `${sectionKey}:${row}:${seat}`;

export function seatLabel(key: string): string {
  const [, row, seat] = key.split(':');
  return `Row ${row} · Seat ${seat}`;
}

/** Rows of seats, front to back; removed seats are null so rows keep their shape. */
export function seatRows(s: Pick<SeatSection, 'key' | 'rows' | 'seatsPerRow' | 'rowStyle' | 'removedSeats'>): { label: string; seats: (string | null)[] }[] {
  if (!s.rows || !s.seatsPerRow) return [];
  const removed = new Set(s.removedSeats);
  return Array.from({ length: s.rows }, (_, r) => {
    const label = rowLabel(r + 1, s.rowStyle);
    return { label, seats: Array.from({ length: s.seatsPerRow! }, (_, n) => {
      const key = seatKey(s.key, label, n + 1);
      return removed.has(key) ? null : key;
    }) };
  });
}

export function sectionCapacity(s: Pick<SeatSection, 'kind' | 'key' | 'rows' | 'seatsPerRow' | 'removedSeats' | 'capacity'>): number {
  if (s.kind === 'standing') return s.capacity ?? 0;
  const removed = new Set(s.removedSeats.filter(k => k.split(':')[0] === s.key));
  return Math.max(0, (s.rows ?? 0) * (s.seatsPerRow ?? 0) - removed.size);
}

/** Adds or removes a seat from a selection, up to `max` seats. */
export function toggleSeat(selected: string[], key: string, max = 20): string[] {
  if (selected.includes(key)) return selected.filter(k => k !== key);
  if (selected.length >= max) return selected;
  return [...selected, key];
}

/** The basket lines for checkout: one per section, seats listed for seated sections. */
export function seatBasket(picks: Record<string, string[]>, counts: Record<string, number>): { id: string; quantity: number; seats?: string[] }[] {
  const seated = Object.entries(picks).filter(([, seats]) => seats.length).map(([id, seats]) => ({ id, quantity: seats.length, seats: [...seats].sort() }));
  const standing = Object.entries(counts).filter(([id, q]) => q > 0 && !picks[id]?.length).map(([id, quantity]) => ({ id, quantity }));
  return [...seated, ...standing];
}
