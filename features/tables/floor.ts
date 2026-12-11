// Floor plan helpers with no app dependencies, so they can be unit tested.

export type TableShape = 'square' | 'round' | 'long' | 'booth';
export type FeatureKind = 'bar' | 'dj' | 'dance_floor' | 'entrance' | 'stage' | 'stairs' | 'toilets' | 'cloakroom' | 'label';
export type FloorFeature = { id: string; kind: FeatureKind; label: string; x: number; y: number; w: number; h: number };

/** Table colours. Dark text reads on all of them. */
export const PALETTE: { name: string; hex: string }[] = [
  { name: 'Orange', hex: '#ff963f' },
  { name: 'Blue', hex: '#28c5f6' },
  { name: 'Pink', hex: '#ee62d2' },
  { name: 'Red', hex: '#ff5a5f' },
  { name: 'Coral', hex: '#ff8a80' },
  { name: 'Yellow', hex: '#ffd23f' },
  { name: 'Gold', hex: '#e0b84f' },
  { name: 'Lime', hex: '#b4e33d' },
  { name: 'Green', hex: '#3ddc84' },
  { name: 'Mint', hex: '#7ff0c8' },
  { name: 'Teal', hex: '#2ec4b6' },
  { name: 'Sky', hex: '#8ecbff' },
  { name: 'Indigo', hex: '#8c8cff' },
  { name: 'Purple', hex: '#b388ff' },
  { name: 'Lavender', hex: '#d7b8ff' },
  { name: 'Silver', hex: '#c9ced6' },
  { name: 'White', hex: '#f4f4f7' },
  { name: 'Sand', hex: '#e6c9a8' },
];

export const SHAPES: { key: TableShape; label: string }[] = [
  { key: 'square', label: 'Square' },
  { key: 'round', label: 'Round' },
  { key: 'long', label: 'Long' },
  { key: 'booth', label: 'Booth' },
];

export const FEATURE_KINDS: { kind: FeatureKind; label: string; w: number; h: number }[] = [
  { kind: 'bar', label: 'BAR', w: 20, h: 9 },
  { kind: 'dj', label: 'DJ', w: 10, h: 16 },
  { kind: 'dance_floor', label: 'DANCE FLOOR', w: 44, h: 22 },
  { kind: 'stage', label: 'STAGE', w: 36, h: 10 },
  { kind: 'entrance', label: 'ENTRANCE', w: 28, h: 5 },
  { kind: 'stairs', label: 'STAIRS', w: 12, h: 8 },
  { kind: 'toilets', label: 'WC', w: 10, h: 7 },
  { kind: 'cloakroom', label: 'CLOAKROOM', w: 20, h: 7 },
  { kind: 'label', label: 'LABEL', w: 18, h: 6 },
];

/** Size of a table marker in points, by shape. */
export function tableSize(shape: TableShape | string | undefined): { w: number; h: number; radius: number } {
  switch (shape) {
    case 'round': return { w: 50, h: 50, radius: 25 };
    case 'long': return { w: 76, h: 42, radius: 8 };
    case 'booth': return { w: 64, h: 46, radius: 16 };
    default: return { w: 52, h: 48, radius: 9 };
  }
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/** New position in % after dragging a marker by (dx, dy) points on a plan of the given size. */
export function dragTo(start: { x: number; y: number }, dx: number, dy: number, size: { width: number; height: number }, min = 3, max = 97) {
  return {
    x: round1(clamp(start.x + (dx / Math.max(1, size.width)) * 100, min, max)),
    y: round1(clamp(start.y + (dy / Math.max(1, size.height)) * 100, min, max)),
  };
}

/** The next free "T<n>" name for a quick-added table. */
export function nextTableName(names: string[], prefix = 'T'): string {
  const taken = new Set(names.map(n => n.trim().toLowerCase()));
  let n = 1;
  while (taken.has(`${prefix}${n}`.toLowerCase())) n++;
  return `${prefix}${n}`;
}

/** A free spot for a new table: the first grid point not too close to an existing table. */
export function freeSpot(tables: { map_x: number; map_y: number }[], minDistance = 12): { x: number; y: number } {
  for (let y = 15; y <= 85; y += 10) {
    for (let x = 15; x <= 85; x += 10) {
      if (tables.every(t => Math.hypot(t.map_x - x, t.map_y - y) >= minDistance)) return { x, y };
    }
  }
  return { x: 50, y: 50 };
}

/** Bookings starting on these local dates are affected: [first day 00:00, last day + 1 00:00). */
export function nightsRange(day: Date, nights: number): { start: Date; end: Date } {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const end = new Date(start);
  end.setDate(start.getDate() + Math.max(1, Math.round(nights)));
  return { start, end };
}

export type Busy = { table_id: string; starts_at: string; ends_at: string; kind?: 'booking' | 'blocked' | string };

/**
 * True when a guest cannot book this table at `start`.
 * A booking blocks any overlapping time; a block (a closed night) stops bookings that START inside it.
 */
export function isSlotTaken(tableId: string, start: Date, durationMinutes: number, busy: Busy[]): boolean {
  const s = start.getTime();
  const e = s + durationMinutes * 60_000;
  return busy.some(b => {
    if (b.table_id !== tableId) return false;
    const bs = new Date(b.starts_at).getTime();
    const be = new Date(b.ends_at).getTime();
    return b.kind === 'blocked' ? s >= bs && s < be : bs < e && be > s;
  });
}

export type TableState = 'open' | 'closed' | 'booked';

/** What each table looks like for the chosen nights in the availability view. */
export function availabilityStates(tableIds: string[], busy: Busy[], range: { start: Date; end: Date }): Record<string, TableState> {
  const out: Record<string, TableState> = {};
  const rs = range.start.getTime(), re = range.end.getTime();
  for (const id of tableIds) {
    const mine = busy.filter(b => b.table_id === id);
    const startsIn = (b: Busy) => { const t = new Date(b.starts_at).getTime(); return t >= rs && t < re; };
    const overlaps = (b: Busy) => new Date(b.starts_at).getTime() < re && new Date(b.ends_at).getTime() > rs;
    out[id] = mine.some(b => b.kind !== 'blocked' && startsIn(b)) ? 'booked'
      : mine.some(b => b.kind === 'blocked' && overlaps(b)) ? 'closed' : 'open';
  }
  return out;
}

/** "Main building" floors first, then other buildings, each in their saved order. */
export function groupByBuilding<T extends { building: string; sort_order: number }>(areas: T[]): { building: string; areas: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const a of [...areas].sort((p, q) => p.sort_order - q.sort_order)) {
    groups.set(a.building, [...(groups.get(a.building) ?? []), a]);
  }
  return [...groups.entries()].map(([building, list]) => ({ building, areas: list }));
}
