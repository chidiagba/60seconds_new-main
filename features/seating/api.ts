// Data layer for seating plans. Row-level security and the database functions decide who may do what.
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import type { RowStyle, SeatSection, SectionKind } from './seats';

const BUCKET = 'seating-maps';

export type SeatingMap = {
  id: string; name: string; venue_name: string; address: string | null; city: string | null; country_code: string | null;
  image_path: string; status: 'draft' | 'published' | 'hidden'; created_by: string | null;
};
export type SeatingMapSummary = Pick<SeatingMap, 'id' | 'name' | 'venue_name' | 'address' | 'city' | 'country_code' | 'image_path' | 'status'> & {
  mine: boolean; sections: number; capacity: number; events_using: number; score: number;
};
export type ReadSeatingPlan = {
  venueName: string; address: string; city: string; countryCode: string | null; layoutName: string;
  sections: (Omit<SeatSection, 'removedSeats' | 'id'>)[]; notes: string; matches: SeatingMapSummary[];
};
export type EventSeatSection = SeatSection & { id: string; productId: string; price: number; currency: string; onSale: boolean; available: number };
export type EventSeating = { map: { id: string; name: string; venueName: string; city: string | null; imagePath: string }; sections: EventSeatSection[] } | null;

export const pictureUrl = (path: string) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

async function functionError(error: unknown, data: any, fallback: string): Promise<Error> {
  let message = data?.error;
  try { message ||= (await (error as any)?.context?.json())?.error; } catch {}
  return new Error(message || fallback);
}

type RawSection = {
  id: string; key: string; name: string; kind: SectionKind; x: number; y: number; w: number; h: number;
  rows: number | null; seats_per_row: number | null; row_style: RowStyle; removed_seats: string[]; capacity: number | null; sort_order: number;
};
const fromRaw = (s: RawSection): SeatSection => ({
  id: s.id, key: s.key, name: s.name, kind: s.kind, x: Number(s.x), y: Number(s.y), w: Number(s.w), h: Number(s.h),
  rows: s.rows, seatsPerRow: s.seats_per_row, rowStyle: s.row_style, removedSeats: s.removed_seats ?? [], capacity: s.capacity,
});
const toRaw = (s: SeatSection, mapId: string, sort: number) => ({
  map_id: mapId, key: s.key, name: s.name, kind: s.kind, x: s.x, y: s.y, w: s.w, h: s.h,
  rows: s.kind === 'seated' ? s.rows : null, seats_per_row: s.kind === 'seated' ? s.seatsPerRow : null, row_style: s.rowStyle,
  removed_seats: s.kind === 'seated' ? s.removedSeats : [], capacity: s.kind === 'standing' ? s.capacity : null, sort_order: sort,
});

export async function searchSeatingMaps(query: string, city?: string | null): Promise<SeatingMapSummary[]> {
  const { data, error } = await supabase.rpc('search_seating_maps', { query: query || null, near_city: city || null, max_results: 40 });
  if (error) throw error;
  return (data ?? []) as SeatingMapSummary[];
}

export async function getSeatingMap(id: string): Promise<{ map: SeatingMap; sections: SeatSection[] }> {
  const [{ data: map, error }, { data: sections, error: sectionError }] = await Promise.all([
    supabase.from('seating_maps').select('*').eq('id', id).single(),
    supabase.from('seating_map_sections').select('*').eq('map_id', id).order('sort_order').order('key'),
  ]);
  if (error) throw error;
  if (sectionError) throw sectionError;
  return { map: map as SeatingMap, sections: (sections as RawSection[]).map(fromRaw) };
}

/** Uploads a picture to "<user id>/<random>.<ext>" and returns its storage path. */
export async function uploadSeatingPicture(userId: string, localUri: string): Promise<string> {
  const body = Platform.OS === 'web' ? await (await fetch(localUri)).arrayBuffer() : await new File(localUri).arrayBuffer();
  if (body.byteLength > 5 * 1024 * 1024) throw new Error('Choose a picture smaller than 5 MB.');
  const bytes = new Uint8Array(body);
  const mime = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
    : bytes[0] === 0x52 && bytes[8] === 0x57 ? 'image/webp' : null;
  if (!mime) throw new Error('Use a JPEG or PNG picture.');
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${mime.split('/')[1]}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: mime, upsert: false });
  if (error) throw error;
  return path;
}

/** Asks the server to read the venue, location, layout name and sections from the picture. */
export async function readSeatingPicture(path: string, hint?: string): Promise<ReadSeatingPlan> {
  const { data, error } = await supabase.functions.invoke('seating-map-import', { body: { path, hint } });
  if (error || data?.error) throw await functionError(error, data, 'Could not read the picture. Please try again.');
  return data as ReadSeatingPlan;
}

export async function createSeatingMap(userId: string, input: Omit<SeatingMap, 'id' | 'status' | 'created_by'>, sections: SeatSection[]): Promise<string> {
  const { data, error } = await supabase.from('seating_maps').insert({ ...input, created_by: userId }).select('id').single();
  if (error) throw error;
  if (sections.length) {
    const { error: sectionError } = await supabase.from('seating_map_sections').insert(sections.map((s, i) => toRaw(s, data.id, i)));
    if (sectionError) { await supabase.from('seating_maps').delete().eq('id', data.id); throw sectionError; }
  }
  return data.id;
}

export async function updateSeatingMap(id: string, patch: Partial<Pick<SeatingMap, 'name' | 'venue_name' | 'address' | 'city' | 'country_code'>>): Promise<void> {
  const { error } = await supabase.from('seating_maps').update(patch).eq('id', id);
  if (error) throw error;
}

/** Saves the sections of a draft: changed ones updated, new ones added, missing ones removed. */
export async function saveSections(mapId: string, sections: SeatSection[]): Promise<SeatSection[]> {
  const keep = sections.filter(s => s.id).map(s => s.id!);
  const { data: existing, error: listError } = await supabase.from('seating_map_sections').select('id').eq('map_id', mapId);
  if (listError) throw listError;
  const gone = (existing ?? []).map((r: { id: string }) => r.id).filter(id => !keep.includes(id));
  if (gone.length) {
    const { error } = await supabase.from('seating_map_sections').delete().in('id', gone);
    if (error) throw error;
  }
  for (const [i, s] of sections.entries()) {
    const row = toRaw(s, mapId, i);
    const { error } = s.id
      ? await supabase.from('seating_map_sections').update(row).eq('id', s.id)
      : await supabase.from('seating_map_sections').insert(row);
    if (error) throw error;
  }
  return (await getSeatingMap(mapId)).sections;
}

export async function deleteSeatingMap(map: SeatingMap): Promise<void> {
  const { error } = await supabase.from('seating_maps').delete().eq('id', map.id);
  if (error) throw error;
}

export async function publishSeatingMap(id: string): Promise<void> {
  const { error } = await supabase.rpc('publish_seating_map', { map_key: id });
  if (error) throw error;
}
export async function hideSeatingMap(id: string): Promise<void> {
  const { error } = await supabase.rpc('hide_seating_map', { map_key: id });
  if (error) throw error;
}
export async function copySeatingMap(id: string, name?: string): Promise<string> {
  const { data, error } = await supabase.rpc('copy_seating_map', { map_key: id, new_name: name ?? null });
  if (error) throw error;
  return (data as { id: string }).id;
}

// ------------------------------------------------------------------ events
export async function getEventSeating(eventId: string): Promise<EventSeating> {
  const { data, error } = await supabase.rpc('event_seating', { event_key: eventId });
  if (error) throw error;
  if (!data) return null;
  return {
    map: data.map,
    sections: (data.sections ?? []).map((s: any) => ({
      ...s, x: Number(s.x), y: Number(s.y), w: Number(s.w), h: Number(s.h), price: Number(s.price), removedSeats: s.removedSeats ?? [],
    })),
  };
}

export async function takenSeats(eventId: string, sectionId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('event_section_taken_seats', { event_key: eventId, section_key: sectionId });
  if (error) throw error;
  return (data ?? []) as string[];
}

export async function configureEventSeating(eventId: string, mapId: string, sections: { sectionId: string; price: number; onSale: boolean }[]): Promise<EventSeating> {
  const { error } = await supabase.rpc('configure_event_seating', { event_key: eventId, map_key: mapId, sections });
  if (error) throw error;
  return getEventSeating(eventId);
}

export async function clearEventSeating(eventId: string): Promise<void> {
  const { error } = await supabase.rpc('clear_event_seating', { event_key: eventId });
  if (error) throw error;
}
