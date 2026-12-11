// A seating plan: anyone can view a published plan and copy it; its creator edits a draft and publishes it.
import React from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, SafeAreaView, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { Button, Chip, Stepper, colors, s } from '@/features/tables/ui';
import {
  copySeatingMap, deleteSeatingMap, getSeatingMap, hideSeatingMap, pictureUrl, publishSeatingMap, saveSections, updateSeatingMap,
  type SeatingMap,
} from '@/features/seating/api';
import { SeatingMapView } from '@/features/seating/SeatingMapView';
import { SeatGrid } from '@/features/seating/SeatGrid';
import { sectionCapacity, toggleSeat, type SeatSection } from '@/features/seating/seats';

const KEY = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,19}$/;

export default function SeatingPlanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [map, setMap] = React.useState<SeatingMap | null>(null);
  const [sections, setSections] = React.useState<SeatSection[]>([]);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [scroll, setScroll] = React.useState(true);
  const [editingSeats, setEditingSeats] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const r = await getSeatingMap(String(id));
      setMap(r.map); setSections(r.sections); setDirty(false);
    } catch (e: any) { Alert.alert('Seating plan unavailable', e.message); router.back(); }
  }, [id, router]);
  React.useEffect(() => { void load(); }, [load]);

  if (!map) return <View style={[s.screen, s.center]}><ActivityIndicator color={colors.accent} /></View>;
  const editable = map.created_by === user?.id && map.status === 'draft';
  const total = sections.reduce((n, x) => n + sectionCapacity(x), 0);
  const current = selected != null ? sections[selected] : null;
  const change = (patch: Partial<SeatSection>) => {
    if (selected == null) return;
    setSections(list => list.map((x, i) => (i === selected ? { ...x, ...patch } : x)));
    setDirty(true);
  };

  async function saveAll() {
    const bad = sections.find(x => !KEY.test(x.key) || !x.name.trim());
    if (bad) { Alert.alert('Check the sections', `Each section needs a name and a short code (letters, numbers, - or _). “${bad.name || bad.key}” does not.`); return false; }
    if (new Set(sections.map(x => x.key.toLowerCase())).size !== sections.length) { Alert.alert('Codes must be different', 'Two sections use the same code.'); return false; }
    setBusy(true);
    try {
      await updateSeatingMap(map!.id, { name: map!.name, venue_name: map!.venue_name, address: map!.address, city: map!.city, country_code: map!.country_code });
      setSections(await saveSections(map!.id, sections));
      setDirty(false);
      return true;
    } catch (e: any) { Alert.alert('Could not save', e.message); return false; }
    finally { setBusy(false); }
  }

  function publish() {
    Alert.alert('Publish this seating plan?', 'Every organiser in the app can then use it for events at this venue. A published plan cannot be changed; you can still copy it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Publish', onPress: async () => {
        if (dirty && !(await saveAll())) return;
        try { await publishSeatingMap(map!.id); await load(); } catch (e: any) { Alert.alert('Could not publish', e.message); }
      } },
    ]);
  }

  async function copy() {
    try {
      const newId = await copySeatingMap(map!.id);
      router.replace({ pathname: '/seating/[id]' as any, params: { id: newId } });
    } catch (e: any) { Alert.alert('Could not copy', e.message); }
  }

  const detail = (key: 'name' | 'venue_name' | 'address' | 'city' | 'country_code', label: string) => <View>
    <Text style={s.label}>{label}</Text>
    <TextInput editable={editable} value={map[key] ?? ''} accessibilityLabel={label} placeholderTextColor={colors.muted} style={s.input}
      autoCapitalize={key === 'country_code' ? 'characters' : 'sentences'} maxLength={key === 'country_code' ? 2 : 120}
      onChangeText={v => { setMap({ ...map, [key]: key === 'country_code' ? v.toUpperCase() : v }); setDirty(true); }} />
  </View>;

  return <View style={s.screen}>
    <Stack.Screen options={{ title: map.venue_name }} />
    <ScrollView scrollEnabled={scroll} contentContainerStyle={[s.pad, { paddingBottom: 60 }]} keyboardShouldPersistTaps="handled">
      <Text style={s.h2}>{map.name}</Text>
      <Text style={s.muted}>{[map.address, map.city, map.country_code].filter(Boolean).join(', ') || 'Location not set'}</Text>
      <Text style={[s.muted, { marginBottom: 12 }]}>{sections.length} sections · {total.toLocaleString()} places · {map.status === 'draft' ? 'Draft (only you can see it)' : map.status === 'hidden' ? 'Hidden from the library' : 'Published'}</Text>

      <SeatingMapView imageUrl={pictureUrl(map.image_path)} selectedKey={current?.key}
        sections={sections.map(x => ({ ...x, caption: `${sectionCapacity(x)}` }))}
        onPressSection={(_, i) => setSelected(i === selected ? null : i)}
        onMoveSection={editable ? (i, x, y) => { setSections(list => list.map((v, j) => (j === i ? { ...v, x, y } : v))); setDirty(true); } : undefined}
        onDragStateChange={d => setScroll(!d)} />
      {editable && <Text style={[s.muted, { marginTop: 8 }]}>Drag sections into place. Tap one to edit it.</Text>}

      {editable && <Button title="+ Section" variant="secondary" style={{ marginTop: 12 }} onPress={() => {
        const n = sections.length + 1;
        setSections(list => [...list, { key: `S${n}`, name: `Section ${n}`, kind: 'seated', x: 50, y: 50, w: 16, h: 10, rows: 10, seatsPerRow: 20, rowStyle: 'letters', removedSeats: [], capacity: null }]);
        setSelected(sections.length); setDirty(true);
      }} />}

      {current && <View style={[s.card, s.pad, { marginTop: 14 }]}>
        {editable ? <>
          <Text style={s.label}>Section name</Text>
          <TextInput value={current.name} onChangeText={v => change({ name: v })} style={s.input} maxLength={60} accessibilityLabel="Section name" />
          <Text style={s.label}>Code on the plan</Text>
          <TextInput value={current.key} onChangeText={v => change({ key: v, removedSeats: [] })} style={s.input} maxLength={20} autoCapitalize="characters" accessibilityLabel="Section code" />
          <View style={[s.row, { marginTop: 12 }]}>
            <Chip label="Numbered seats" selected={current.kind === 'seated'} onPress={() => change({ kind: 'seated', rows: current.rows ?? 10, seatsPerRow: current.seatsPerRow ?? 20 })} />
            <Chip label="Standing" selected={current.kind === 'standing'} onPress={() => change({ kind: 'standing', capacity: current.capacity ?? 100 })} />
          </View>
          {current.kind === 'seated' ? <>
            <View style={[s.row, { justifyContent: 'space-between', marginTop: 8 }]}>
              <View><Text style={s.label}>Rows</Text><Stepper value={current.rows ?? 1} min={1} max={100} onChange={v => change({ rows: v })} /></View>
              <View><Text style={s.label}>Seats per row</Text><Stepper value={current.seatsPerRow ?? 1} min={1} max={200} onChange={v => change({ seatsPerRow: v })} /></View>
            </View>
            <View style={[s.row, { marginTop: 12 }]}>
              <Chip label="Rows A, B, C" selected={current.rowStyle === 'letters'} onPress={() => change({ rowStyle: 'letters', removedSeats: [] })} />
              <Chip label="Rows 1, 2, 3" selected={current.rowStyle === 'numbers'} onPress={() => change({ rowStyle: 'numbers', removedSeats: [] })} />
            </View>
            <Button title={`Remove seats that do not exist (${current.removedSeats.length} removed)`} variant="secondary" onPress={() => setEditingSeats(true)} style={{ marginTop: 8 }} />
          </> : <>
            <Text style={s.label}>Capacity (people)</Text>
            <TextInput value={String(current.capacity ?? '')} keyboardType="number-pad" style={s.input} accessibilityLabel="Capacity"
              onChangeText={v => change({ capacity: Math.max(1, Math.min(100000, Number(v.replace(/\D/g, '')) || 1)) })} />
          </>}
          <View style={[s.row, { gap: 8, marginTop: 14 }]}>
            <Button title="Bigger" variant="secondary" style={{ flex: 1 }} onPress={() => change({ w: Math.min(100, Math.round(current.w * 12) / 10), h: Math.min(100, Math.round(current.h * 12) / 10) })} />
            <Button title="Smaller" variant="secondary" style={{ flex: 1 }} onPress={() => change({ w: Math.max(1, Math.round(current.w / 1.2 * 10) / 10), h: Math.max(1, Math.round(current.h / 1.2 * 10) / 10) })} />
          </View>
          <Button title="Delete section" variant="danger" style={{ marginTop: 8 }} onPress={() => { setSections(list => list.filter((_, i) => i !== selected)); setSelected(null); setDirty(true); }} />
        </> : <>
          <Text style={s.h2}>{current.name} ({current.key})</Text>
          <Text style={s.muted}>{current.kind === 'seated' ? `${current.rows} rows × ${current.seatsPerRow} seats · ${sectionCapacity(current)} seats` : `Standing · ${current.capacity} people`}</Text>
        </>}
      </View>}

      {editable && <>
        {detail('venue_name', 'Venue')}
        {detail('name', 'Layout name')}
        {detail('address', 'Address')}
        {detail('city', 'City')}
        {detail('country_code', 'Country code')}
        <Button title={dirty ? 'Save changes' : 'Saved'} disabled={!dirty} loading={busy} onPress={saveAll} style={{ marginTop: 20 }} />
        <Button title="Publish for all organisers" variant="secondary" disabled={busy || !sections.length} onPress={publish} style={{ marginTop: 8 }} />
        <Button title="Delete draft" variant="danger" style={{ marginTop: 8 }} onPress={() => Alert.alert('Delete this draft?', undefined, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: async () => { try { await deleteSeatingMap(map); router.back(); } catch (e: any) { Alert.alert('Could not delete', e.message); } } },
        ])} />
      </>}
      {!editable && <>
        <Button title="Copy and adapt" variant="secondary" onPress={copy} style={{ marginTop: 16 }} />
        <Text style={[s.muted, { marginTop: 6 }]}>Makes your own draft from this plan, e.g. for a different stage set-up.</Text>
        {map.created_by === user?.id && map.status === 'published' && <Button title="Hide from the library" variant="danger" style={{ marginTop: 12 }}
          onPress={async () => { try { await hideSeatingMap(map.id); await load(); } catch (e: any) { Alert.alert('Could not hide', e.message); } }} />}
      </>}
    </ScrollView>

    <Modal visible={editingSeats && !!current} animationType="slide" onRequestClose={() => setEditingSeats(false)}>
      {current && <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ padding: 16, flex: 1 }}>
          <Text style={s.h2}>{current.name}: tap seats that do not exist</Text>
          <Text style={[s.muted, { marginBottom: 12 }]}>For aisles, pillars or shorter rows. Tap again to restore a seat.</Text>
          <SeatGrid section={current} mode="edit" selected={[]} onToggle={k => change({ removedSeats: toggleSeat(current.removedSeats, k, 5000) })} />
        </View>
        <Pressable accessibilityRole="button" onPress={() => setEditingSeats(false)} style={{ margin: 16, backgroundColor: colors.accent, borderRadius: 12, padding: 14, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Done</Text>
        </Pressable>
      </SafeAreaView>}
    </Modal>
  </View>;
}
