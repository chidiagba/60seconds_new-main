// Organiser: choose a seating plan for the event (any published plan, whoever uploaded it),
// set a price per section, and stop or restart sales per section.
import React from 'react';
import { ActivityIndicator, Alert, Image, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { Button, colors, s } from '@/features/tables/ui';
import {
  clearEventSeating, configureEventSeating, getEventSeating, getSeatingMap, pictureUrl, searchSeatingMaps,
  type EventSeating, type SeatingMapSummary,
} from './api';
import { SeatingMapView } from './SeatingMapView';
import { sectionCapacity, type SeatSection } from './seats';

type Draft = { mapId: string; mapLabel: string; imagePath: string; sections: (SeatSection & { id: string })[] };
type PriceRow = { price: string; onSale: boolean };

export default function EventSeatingManager({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [event, setEvent] = React.useState<{ location_name: string | null; location_city: string | null; currency: string } | null>(null);
  const [seating, setSeating] = React.useState<EventSeating | undefined>(undefined);
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<SeatingMapSummary[] | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [prices, setPrices] = React.useState<Record<string, PriceRow>>({});
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState('');

  const load = React.useCallback(async () => {
    const [{ data }, plan] = await Promise.all([
      supabase.from('events').select('location_name,location_city,currency').eq('id', eventId).maybeSingle(),
      getEventSeating(eventId).catch(() => null),
    ]);
    setEvent(data as typeof event);
    setSeating(plan);
    if (plan) setPrices(Object.fromEntries(plan.sections.map(x => [x.id, { price: String(x.price), onSale: x.onSale }])));
    if (!plan && data) {
      setQuery(data.location_name || '');
      setResults(await searchSeatingMaps(data.location_name || '', data.location_city).catch(() => []));
    }
  }, [eventId]);
  React.useEffect(() => { void load(); }, [load]);

  async function search(text: string) {
    setQuery(text);
    setResults(null);
    setResults(await searchSeatingMaps(text, event?.location_city).catch(() => []));
  }

  async function choose(m: SeatingMapSummary) {
    try {
      const { sections } = await getSeatingMap(m.id);
      setDraft({ mapId: m.id, mapLabel: `${m.venue_name} · ${m.name}`, imagePath: m.image_path, sections: sections as Draft['sections'] });
      setPrices(Object.fromEntries(sections.map(x => [x.id!, { price: '', onSale: true }])));
    } catch (e: any) { Alert.alert('Could not open the seating plan', e.message); }
  }

  async function save() {
    const all = (draft?.sections ?? seating?.sections ?? []).map(x => ({ sectionId: x.id!, price: Number((prices[x.id!]?.price || '').replace(',', '.')), onSale: prices[x.id!]?.onSale ?? true }));
    if (all.some(x => x.onSale && !(x.price > 0))) { setMessage('Set a price above zero for every section on sale, or switch the section off.'); return; }
    // Sections switched off without a price are simply not sold.
    const sections = all.filter(x => x.price > 0);
    if (!sections.length) { setMessage('Put at least one section on sale.'); return; }
    setSaving(true); setMessage('');
    try {
      const plan = await configureEventSeating(eventId, draft?.mapId ?? seating!.map.id, sections);
      setSeating(plan); setDraft(null);
      setMessage('Seating saved. Buyers can now choose their seats on the event page.');
    } catch (e: any) { setMessage(e.message || 'Could not save the seating.'); }
    finally { setSaving(false); }
  }

  async function remove() {
    Alert.alert('Remove the seating plan?', 'Seat tickets stop being sold. This only works while nothing has been sold.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        try { await clearEventSeating(eventId); setSeating(null); setMessage(''); void load(); }
        catch (e: any) { Alert.alert('Could not remove', e.message); }
      } },
    ]);
  }

  if (seating === undefined) return <View style={box}><ActivityIndicator color={colors.accent} /></View>;
  const currency = event?.currency || seating?.sections[0]?.currency || '';
  const editing = draft ?? (seating ? { mapId: seating.map.id, mapLabel: `${seating.map.venueName} · ${seating.map.name}`, imagePath: seating.map.imagePath, sections: seating.sections } : null);

  return <View style={box}>
    <Text style={[s.h2, { marginBottom: 6 }]}>Seating & sections</Text>
    {!editing && <>
      <Text style={s.muted}>Use a seating plan of the venue so buyers pick their own seats. Plans uploaded by any organiser can be used.</Text>
      <TextInput value={query} onChangeText={t => void search(t)} placeholder="Search venue, city or layout" placeholderTextColor={colors.muted}
        style={[s.input, { marginTop: 12 }]} accessibilityLabel="Search seating plans" />
      {results === null ? <ActivityIndicator color={colors.accent} style={{ marginTop: 12 }} />
        : results.length === 0 ? <Text style={[s.muted, { marginTop: 12 }]}>No seating plan found for “{query}”. Upload one below.</Text>
        : results.map(m => <Pressable key={m.id} onPress={() => void choose(m)} accessibilityRole="button"
            style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Image source={{ uri: pictureUrl(m.image_path) }} style={{ width: 64, height: 48, borderRadius: 6, backgroundColor: '#000' }} />
            <View style={{ flex: 1 }}>
              <Text style={s.body} numberOfLines={1}>{m.venue_name}</Text>
              <Text style={[s.muted, { fontSize: 12 }]} numberOfLines={1}>{m.name}{m.city ? ` · ${m.city}` : ''}</Text>
              <Text style={[s.muted, { fontSize: 12 }]}>{m.sections} sections · {Number(m.capacity).toLocaleString()} places{m.events_using ? ` · used by ${m.events_using} event(s)` : ''}{m.mine ? ' · yours' : ''}{m.status === 'draft' ? ' · draft' : ''}</Text>
            </View>
          </Pressable>)}
      <Button title="Upload a seating plan" variant="secondary" style={{ marginTop: 14 }}
        onPress={() => router.push({ pathname: '/seating/new' as any, params: { hint: [event?.location_name, event?.location_city].filter(Boolean).join(', ') } })} />
    </>}

    {editing && <>
      <Text style={[s.muted, { marginBottom: 10 }]}>{editing.mapLabel}</Text>
      <SeatingMapView imageUrl={pictureUrl(editing.imagePath)} sections={editing.sections.map(x => ({ ...x, caption: prices[x.id!]?.price ? `${prices[x.id!].price} ${currency}` : undefined, dimmed: prices[x.id!]?.onSale === false }))} />
      <Text style={[s.label]}>Price per {editing.sections.some(x => x.kind === 'seated') ? 'seat / place' : 'place'} ({currency}, before the 4% fee)</Text>
      {editing.sections.map(x => <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.body} numberOfLines={1}>{x.name} <Text style={s.muted}>({x.key})</Text></Text>
          <Text style={[s.muted, { fontSize: 12 }]}>{x.kind === 'seated' ? `${sectionCapacity(x)} seats` : `${sectionCapacity(x)} standing`}{'available' in x ? ` · ${(x as { available: number }).available} left` : ''}</Text>
        </View>
        <TextInput value={prices[x.id!]?.price ?? ''} onChangeText={v => setPrices(p => ({ ...p, [x.id!]: { ...(p[x.id!] ?? { onSale: true }), price: v } }))}
          keyboardType="decimal-pad" placeholder="Price" placeholderTextColor={colors.muted} accessibilityLabel={`Price for ${x.name}`}
          style={[s.input, { width: 100, paddingVertical: 8 }]} />
        <Switch value={prices[x.id!]?.onSale ?? true} accessibilityLabel={`Sell ${x.name}`}
          onValueChange={v => setPrices(p => ({ ...p, [x.id!]: { ...(p[x.id!] ?? { price: '' }), onSale: v } }))}
          trackColor={{ true: colors.accent, false: colors.border }} />
      </View>)}
      <Button title={seating && !draft ? 'Save prices' : 'Use this seating plan'} loading={saving} onPress={save} style={{ marginTop: 12 }} />
      {draft && <Button title="Choose another plan" variant="secondary" onPress={() => setDraft(null)} style={{ marginTop: 8 }} />}
      {seating && !draft && <Button title="Remove seating plan" variant="danger" onPress={remove} style={{ marginTop: 8 }} />}
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={{ color: colors.text, marginTop: 10 }}>{message}</Text>}
  </View>;
}

const box = { marginTop: 16, backgroundColor: colors.card, borderRadius: 12, padding: 14 } as const;
