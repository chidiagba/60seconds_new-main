// Business: the floor plan of every floor and building. Drag tables and landmarks to move them,
// add tables in one tap or from a picture of the layout, and open or close tables night by night.
import React from 'react';
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, Switch, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useActionSheet } from '@expo/react-native-action-sheet';
import * as ImagePicker from 'expo-image-picker';
import type { NativeStackScreenProps } from '../router';
import {
  createVenueArea, createVenueTables, deleteVenueArea, errorMessage, getBusyRanges, importFloorPlan, listVenueAreas,
  listVenueTables, moveVenueTable, removeFloorPicture, setTableAvailability, updateVenueArea, updateVenueTable, uploadFloorPicture,
} from '../api';
import BookingDateInput from '../BookingDateInput';
import { DEFAULT_FEATURES, FloorPlan, type MapTable } from '../FloorPlan';
import {
  FEATURE_KINDS, PALETTE, SHAPES, availabilityStates, clamp, freeSpot, groupByBuilding, nextTableName, nightsRange,
  type FloorFeature,
} from '../floor';
import type { ImportedFloorPlan } from '../floorImport';
import { money } from '../format';
import type { TablesStackParamList } from '../navigation';
import type { BusyRange, VenueArea, VenueTable, VenueTableInput } from '../types';
import { Button, Chip, Empty, Loading, Stepper, colors, s } from '../ui';
import { FormPrompt, type PromptRequest } from './FormPrompt';

type Props = NativeStackScreenProps<TablesStackParamList, 'ManageTables'>;
type Tab = 'layout' | 'availability' | 'list';

/** Settings a quick-added or imported table copies from the venue's latest priced table. */
function templateFields(t: VenueTable | undefined): Partial<VenueTableInput> {
  if (!t) return { min_guests: 1, max_guests: 4, currency: 'EUR', booking_duration_minutes: 180, is_active: false, requires_approval: false };
  return {
    min_guests: t.min_guests, max_guests: t.max_guests, minimum_spend: t.minimum_spend, deposit_amount: t.deposit_amount,
    currency: t.currency, booking_duration_minutes: t.booking_duration_minutes, requires_approval: false, is_active: true,
    map_color: t.map_color, map_shape: t.map_shape,
  };
}
const priced = (t: VenueTable) => Number(t.deposit_amount || t.minimum_spend) > 0;

export default function ManageTablesScreen({ route, navigation }: Props) {
  const { venueId } = route.params;
  const { showActionSheetWithOptions } = useActionSheet();
  const [areas, setAreas] = React.useState<VenueArea[] | null>(null);
  const [tables, setTables] = React.useState<VenueTable[]>([]);
  const [areaId, setAreaId] = React.useState<string>();
  const [tab, setTab] = React.useState<Tab>('layout');
  const [scrollEnabled, setScrollEnabled] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const [prompt, setPrompt] = React.useState<PromptRequest | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [proposal, setProposal] = React.useState<ImportedFloorPlan | null>(null);
  const [day, setDay] = React.useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; });
  const [nights, setNights] = React.useState(1);
  const [busy, setBusy] = React.useState<BusyRange[] | null>(null);
  const [working, setWorking] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      let [list, all] = await Promise.all([listVenueAreas(venueId), listVenueTables(venueId)]);
      if (!list.length) list = [await createVenueArea(venueId, { building: 'Main building', name: 'Main floor', sort_order: 0, features: DEFAULT_FEATURES })];
      setAreas(list);
      setTables(all);
      setAreaId(current => (current && list.some(a => a.id === current) ? current : list[0].id));
    } catch (e) {
      Alert.alert('Could not load your floor plan', errorMessage(e));
      setAreas(a => a ?? []);
    }
  }, [venueId]);
  useFocusEffect(React.useCallback(() => { void load(); }, [load]));

  React.useLayoutEffect(() => {
    navigation.setOptions({
      title: 'Floor plan & tables',
      headerRight: () => (
        <Pressable onPress={() => navigation.navigate('VenueReservations', { venueId })} hitSlop={10}>
          <Text style={{ color: colors.accent, fontWeight: '700' }}>Bookings</Text>
        </Pressable>
      ),
    });
  }, [navigation, venueId]);

  const area = areas?.find(a => a.id === areaId) ?? areas?.[0];
  const floorTables = React.useMemo(
    () => (area ? tables.filter(t => (t.area_id ?? areas?.[0]?.id) === area.id) : []),
    [tables, area, areas],
  );
  const range = React.useMemo(() => nightsRange(day, nights), [day, nights]);

  const loadBusy = React.useCallback(async () => {
    setBusy(null);
    try { setBusy(await getBusyRanges(venueId, range.start, range.end)); }
    catch (e) { Alert.alert('Could not load availability', errorMessage(e)); setBusy([]); }
  }, [venueId, range]);
  React.useEffect(() => { if (tab === 'availability') void loadBusy(); }, [tab, loadBusy]);

  if (!areas || !area) return <Loading />;

  const groups = groupByBuilding(areas);
  const building = groups.find(g => g.areas.some(a => a.id === area.id)) ?? groups[0];
  const template = [...tables].filter(priced).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const states = busy ? availabilityStates(floorTables.map(t => t.id), busy, range) : {};
  const counts = Object.values(states).reduce((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {} as Record<string, number>);

  const replaceTable = (t: VenueTable) => setTables(list => list.map(x => (x.id === t.id ? t : x)));
  const saveArea = async (patch: Parameters<typeof updateVenueArea>[1]) => {
    const previous = areas;
    setAreas(list => list?.map(a => (a.id === area.id ? { ...a, ...patch } : a)) ?? null);
    try {
      const saved = await updateVenueArea(area.id, patch);
      setAreas(list => list?.map(a => (a.id === saved.id ? saved : a)) ?? null);
    } catch (e) {
      setAreas(previous);
      Alert.alert('Could not save the floor', errorMessage(e));
    }
  };
  const sheet = (title: string, options: string[], onPick: (index: number) => void, destructive?: number) =>
    showActionSheetWithOptions({ title, options: [...options, 'Cancel'], cancelButtonIndex: options.length, destructiveButtonIndex: destructive },
      i => { if (i != null && i < options.length) onPick(i); });

  // ------------------------------------------------------------------ tables
  async function moveTable(id: string, x: number, y: number) {
    const before = tables.find(t => t.id === id);
    setTables(list => list.map(t => (t.id === id ? { ...t, map_x: x, map_y: y } : t)));
    try { await moveVenueTable(id, x, y); }
    catch (e) {
      if (before) replaceTable(before);
      Alert.alert('Could not move the table', errorMessage(e));
    }
  }

  async function quickAdd() {
    if (!template) {
      const spot = freeSpot(floorTables);
      navigation.navigate('TableEditor', { venueId, areaId: area!.id, x: String(spot.x), y: String(spot.y) });
      return;
    }
    const spot = freeSpot(floorTables);
    try {
      const [created] = await createVenueTables(venueId, [{
        ...templateFields(template), name: nextTableName(tables.map(t => t.name)), area_id: area!.id, map_x: spot.x, map_y: spot.y,
      }]);
      setTables(list => [...list, created]);
      setStatus(`${created.name} added with the same price and size as ${template.name}. Drag it into place, or tap it to change it.`);
    } catch (e) { Alert.alert('Could not add a table', errorMessage(e)); }
  }

  async function quickUpdate(t: VenueTable, patch: Partial<VenueTableInput>) {
    replaceTable({ ...t, ...patch } as VenueTable);
    try { replaceTable(await updateVenueTable(t.id, patch)); }
    catch (e) { replaceTable(t); Alert.alert('Could not update the table', errorMessage(e)); }
  }

  function tableOptions(m: MapTable) {
    const t = tables.find(x => x.id === m.id);
    if (!t) return;
    const otherFloors = areas!.filter(a => a.id !== area!.id);
    const options = ['Edit details and photos', 'Duplicate', 'Colour', 'Shape', t.is_active ? 'Hide from guests' : 'Show to guests', ...(otherFloors.length ? ['Move to another floor'] : [])];
    sheet(`${t.name} · ${t.max_guests} guests${money(t.minimum_spend, t.currency) ? ` · ${money(t.minimum_spend, t.currency)}` : ''}`, options, async i => {
      if (i === 0) navigation.navigate('TableEditor', { venueId, tableId: t.id });
      if (i === 1) {
        const spot = freeSpot(floorTables);
        try {
          const [copy] = await createVenueTables(venueId, [{
            ...templateFields(t), is_active: t.is_active, location: t.location, description: t.description,
            available_from: t.available_from, available_until: t.available_until,
            name: nextTableName(tables.map(x => x.name)), area_id: area!.id, map_x: spot.x, map_y: spot.y,
          }]);
          setTables(list => [...list, copy]);
          setStatus(`${copy.name} added as a copy of ${t.name} (without photos).`);
        } catch (e) { Alert.alert('Could not duplicate', errorMessage(e)); }
      }
      if (i === 2) sheet('Colour', PALETTE.map(c => `${c.hex === t.map_color ? '✓ ' : ''}${c.name}`), c => quickUpdate(t, { map_color: PALETTE[c].hex }));
      if (i === 3) sheet('Shape', SHAPES.map(x => `${x.key === t.map_shape ? '✓ ' : ''}${x.label}`), c => quickUpdate(t, { map_shape: SHAPES[c].key }));
      if (i === 4) { if (!t.is_active && !priced(t)) Alert.alert('Set a price first', 'Choose “Edit details” and add a deposit or minimum spend.'); else quickUpdate(t, { is_active: !t.is_active }); }
      if (i === 5) sheet('Move to', otherFloors.map(a => `${a.building} · ${a.name}`), f => quickUpdate(t, { area_id: otherFloors[f].id }));
    });
  }

  // ------------------------------------------------------------------ landmarks
  const features = area.features;
  const setFeatures = (next: FloorFeature[]) => saveArea({ features: next });
  function featureOptions(f: FloorFeature) {
    sheet(f.label || 'Landmark', ['Rename', 'Make bigger', 'Make smaller', 'Remove'], i => {
      if (i === 0) setPrompt({
        title: 'Rename landmark', submit: 'Save',
        fields: [{ key: 'label', label: 'Name on the plan', value: f.label, maxLength: 30 }],
        onSubmit: v => setFeatures(features.map(x => (x.id === f.id ? { ...x, label: v.label.toUpperCase() } : x))),
      });
      if (i === 1 || i === 2) {
        const k = i === 1 ? 1.2 : 1 / 1.2;
        setFeatures(features.map(x => (x.id === f.id ? { ...x, w: Math.round(clamp(x.w * k, 4, 100) * 10) / 10, h: Math.round(clamp(x.h * k, 3, 100) * 10) / 10 } : x)));
      }
      if (i === 3) setFeatures(features.filter(x => x.id !== f.id));
    }, 3);
  }

  // ------------------------------------------------------------------ floors and buildings
  function floorOptions() {
    const options = ['Add a landmark (bar, stage…)', 'Rename this floor', 'Add a floor', 'Add a building',
      ...(area!.background_path ? ['Layout picture: fainter', 'Layout picture: stronger', 'Remove layout picture'] : []), 'Delete this floor'];
    sheet(`${area!.building} · ${area!.name}`, options, i => {
      const choice = options[i];
      if (choice.startsWith('Add a landmark')) sheet('Add a landmark', FEATURE_KINDS.map(k => k.label), k => {
        const kind = FEATURE_KINDS[k];
        setFeatures([...features, { id: `f${Date.now()}`, kind: kind.kind, label: kind.label, x: 50, y: 50, w: kind.w, h: kind.h }]);
        setStatus(`${kind.label} added in the middle. Drag it into place.`);
      });
      if (choice === 'Rename this floor') setPrompt({
        title: 'Rename floor', submit: 'Save',
        fields: [{ key: 'building', label: 'Building', value: area!.building }, { key: 'name', label: 'Floor', value: area!.name }],
        onSubmit: v => saveArea({ building: v.building, name: v.name }),
      });
      if (choice === 'Add a floor' || choice === 'Add a building') {
        const isBuilding = choice === 'Add a building';
        setPrompt({
          title: isBuilding ? 'New building' : 'New floor', submit: 'Add',
          fields: [
            { key: 'building', label: 'Building', value: isBuilding ? `Building ${groups.length + 1}` : area!.building, placeholder: 'Garden house' },
            { key: 'name', label: 'Floor', value: isBuilding ? 'Ground floor' : `Floor ${building.areas.length + 1}`, placeholder: 'Rooftop' },
          ],
          onSubmit: async v => {
            try {
              const created = await createVenueArea(venueId, { building: v.building, name: v.name, sort_order: Math.max(...areas!.map(a => a.sort_order)) + 1, features: [] });
              setAreas(list => [...(list ?? []), created]);
              setAreaId(created.id);
              setStatus(`${created.name} added. Add tables with “+ Table” or “From a picture”.`);
            } catch (e) {
              Alert.alert('Could not add', /duplicate|unique/i.test(errorMessage(e)) ? 'That building already has a floor with this name.' : errorMessage(e));
            }
          },
        });
      }
      if (choice === 'Layout picture: fainter') saveArea({ background_opacity: Math.round(clamp(area!.background_opacity - 0.15, 0.1, 1) * 100) / 100 });
      if (choice === 'Layout picture: stronger') saveArea({ background_opacity: Math.round(clamp(area!.background_opacity + 0.15, 0.1, 1) * 100) / 100 });
      if (choice === 'Remove layout picture') {
        const old = area!.background_path;
        void saveArea({ background_path: null }).then(() => { if (old) void removeFloorPicture(old); });
      }
      if (choice === 'Delete this floor') {
        if (areas!.length === 1) { Alert.alert('Keep one floor', 'Your venue needs at least one floor. Rename it instead.'); return; }
        if (floorTables.length) { Alert.alert('Floor has tables', `Move or delete its ${floorTables.length} table(s) first. Tap a table and choose “Move to another floor”.`); return; }
        Alert.alert(`Delete ${area!.name}?`, 'Its landmarks and layout picture are removed too.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: async () => {
            try { await deleteVenueArea(area!); setAreas(list => list?.filter(a => a.id !== area!.id) ?? null); setAreaId(undefined); }
            catch (e) { Alert.alert('Could not delete the floor', errorMessage(e)); }
          } },
        ]);
      }
    }, options.length - 1);
  }

  // ------------------------------------------------------------------ import from a picture
  function importPicture() {
    sheet('Import tables from a picture', ['Choose a picture', 'Take a photo'], async i => {
      const picker = i === 0 ? ImagePicker.requestMediaLibraryPermissionsAsync : ImagePicker.requestCameraPermissionsAsync;
      if (!(await picker()).granted) { Alert.alert('Access needed', 'Allow access in Settings to import a picture of your layout.'); return; }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
      const res = i === 0 ? await ImagePicker.launchImageLibraryAsync(options) : await ImagePicker.launchCameraAsync(options);
      if (res.canceled) return;
      setImporting(true);
      setStatus('');
      try {
        const old = area!.background_path;
        const path = await uploadFloorPicture(venueId, area!.id, res.assets[0].uri);
        await saveArea({ background_path: path, background_opacity: 0.45 });
        if (old) void removeFloorPicture(old);
        const found = await importFloorPlan(area!.id, path);
        setProposal(found);
        if (!found.tables.length) Alert.alert('No tables found', found.notes || 'The picture is kept behind the plan, so you can place tables on it by hand.');
      } catch (e) { Alert.alert('Could not import the picture', errorMessage(e)); }
      finally { setImporting(false); }
    });
  }

  async function acceptProposal() {
    if (!proposal) return;
    const base = templateFields(template);
    try {
      const created = await createVenueTables(venueId, proposal.tables.map(d => ({
        ...base, name: d.name, area_id: area!.id, map_x: d.x, map_y: d.y, map_shape: d.shape,
        max_guests: d.seats, min_guests: Math.min(base.min_guests ?? 1, d.seats),
      })));
      setTables(list => [...list, ...created]);
      if (proposal.features.length) await saveArea({ features: proposal.features });
      setProposal(null);
      setStatus(template
        ? `${created.length} tables added with ${template.name}'s price. Drag any into place or tap to change them.`
        : `${created.length} tables added, hidden from guests until you set a price. Tap a table → Edit details.`);
    } catch (e) { Alert.alert('Could not add the tables', errorMessage(e)); }
  }

  // ------------------------------------------------------------------ availability
  async function changeAvailability(ids: string[], available: boolean) {
    if (!ids.length) return;
    setWorking(true);
    try {
      const r = await setTableAvailability(ids, range.start, range.end, available, available ? undefined : 'Closed by the venue');
      await loadBusy();
      setStatus(r.booked ? `${r.booked} table(s) already have bookings on these nights and stay open. Manage them in Bookings.` : '');
    } catch (e) { Alert.alert('Could not update availability', errorMessage(e)); }
    finally { setWorking(false); }
  }
  function toggleAvailability(m: MapTable) {
    const state = states[m.id];
    if (state === 'booked') { Alert.alert(`${m.name} is booked`, 'It has a booking on these nights. You can manage it in Bookings.'); return; }
    void changeAvailability([m.id], state === 'closed');
  }
  const nightsLabel = nights === 1
    ? range.start.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    : `${range.start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${new Date(range.end.getTime() - 86400000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;

  return (
    <View style={s.screen}>
      <ScrollView scrollEnabled={scrollEnabled} contentContainerStyle={[s.pad, { paddingBottom: 48 }]} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl tintColor={colors.accent} refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); if (tab === 'availability') await loadBusy(); setRefreshing(false); }} />}>
        {groups.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {groups.map(g => <Chip key={g.building} label={`🏢 ${g.building}`} selected={g.building === building.building} onPress={() => setAreaId(g.areas[0].id)} />)}
        </ScrollView>}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {building.areas.map(a => <Chip key={a.id} label={a.name} selected={a.id === area.id} onPress={() => { setAreaId(a.id); setProposal(null); setStatus(''); }} />)}
          <Chip label="⋯ Floors" onPress={floorOptions} />
        </ScrollView>

        <View style={[s.row, { backgroundColor: colors.card, borderRadius: 12, padding: 4, marginTop: 8, marginBottom: 14 }]}>
          {(['layout', 'availability', 'list'] as Tab[]).map(t => <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}
            onPress={() => { setTab(t); setStatus(''); }}
            style={{ flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center', backgroundColor: tab === t ? colors.accent : 'transparent' }}>
            <Text style={{ color: tab === t ? colors.accentText : colors.text, fontWeight: '700' }}>{t === 'layout' ? 'Layout' : t === 'availability' ? 'Availability' : 'List'}</Text>
          </Pressable>)}
        </View>

        {tab === 'layout' && <>
          <View style={[s.row, { gap: 8, marginBottom: 12, flexWrap: 'wrap' }]}>
            <Button title="+ Table" onPress={quickAdd} style={{ flex: 1, minWidth: 100 }} />
            <Button title={importing ? 'Reading…' : 'From a picture'} variant="secondary" loading={importing} onPress={importPicture} style={{ flex: 1, minWidth: 140 }} />
          </View>
          {proposal && proposal.tables.length > 0 && <View style={[s.card, s.pad]}>
            <Text style={s.h2}>Found {proposal.tables.length} tables{proposal.features.length ? ` and ${proposal.features.length} landmarks` : ''}</Text>
            <Text style={[s.muted, { marginTop: 4 }]}>Shown dashed on the plan. {template ? `They get ${template.name}'s price and booking length; seats follow the picture.` : 'They start hidden until you set a price.'}{proposal.notes ? ` ${proposal.notes}` : ''}</Text>
            <View style={[s.row, { gap: 8, marginTop: 12 }]}>
              <Button title={`Add ${proposal.tables.length} tables`} onPress={acceptProposal} style={{ flex: 1 }} />
              <Button title="Not now" variant="secondary" onPress={() => setProposal(null)} style={{ flex: 1 }} />
            </View>
          </View>}
          <FloorPlan mode="arrange" area={area} tables={floorTables} drafts={proposal?.tables}
            onMoveTable={moveTable} onSelect={tableOptions}
            onMoveFeature={(id, x, y) => setFeatures(features.map(f => (f.id === id ? { ...f, x, y } : f)))}
            onPressFeature={featureOptions} onDragStateChange={d => setScrollEnabled(!d)} />
          {importing && <View style={[s.row, { marginTop: 8, gap: 8 }]}><ActivityIndicator color={colors.accent} /><Text style={s.muted}>Reading tables from your picture…</Text></View>}
        </>}

        {tab === 'availability' && <>
          <BookingDateInput label="First night" value={day} onChange={d => setDay(d)} />
          <View style={[s.row, { justifyContent: 'space-between', marginTop: 12 }]}>
            <Text style={s.body}>Nights</Text>
            <Stepper value={nights} min={1} max={60} onChange={setNights} />
          </View>
          <Text style={[s.muted, { marginTop: 12, marginBottom: 12 }]}>
            {nightsLabel}: tap a table to close or open it. Guests can't book closed tables; bookings you already have stay.
          </Text>
          {busy ? <FloorPlan mode="availability" area={area} tables={floorTables} states={states} onSelect={working ? undefined : toggleAvailability} />
            : <ActivityIndicator color={colors.accent} style={{ marginVertical: 40 }} />}
          <Text style={[s.body, { marginTop: 10 }]}>
            {counts.open ?? 0} open · {counts.closed ?? 0} closed · {counts.booked ?? 0} booked
          </Text>
          <View style={[s.row, { gap: 8, marginTop: 12 }]}>
            <Button title="Close whole floor" variant="secondary" disabled={working || !busy} onPress={() => changeAvailability(floorTables.filter(t => states[t.id] === 'open').map(t => t.id), false)} style={{ flex: 1 }} />
            <Button title="Open whole floor" variant="secondary" disabled={working || !busy} onPress={() => changeAvailability(floorTables.filter(t => states[t.id] === 'closed').map(t => t.id), true)} style={{ flex: 1 }} />
          </View>
        </>}

        {tab === 'list' && <>
          {!floorTables.length && <Empty title="No tables on this floor" body="Add them on the Layout tab with “+ Table” or “From a picture”." />}
          {floorTables.map(t => <Pressable key={t.id} style={s.card} onPress={() => navigation.navigate('TableEditor', { venueId, tableId: t.id })}>
            <View style={s.row}>
              {t.images[0] ? <Image source={{ uri: t.images[0].url }} style={{ width: 80, height: 80 }} />
                : <View style={[s.placeholder, { width: 80, height: 80, backgroundColor: t.map_color }]}><Text style={{ fontWeight: '800', color: '#16131b' }}>{t.name}</Text></View>}
              <View style={{ flex: 1, padding: 12 }}>
                <Text style={s.h2} numberOfLines={1}>{t.name}</Text>
                <Text style={[s.muted, { marginTop: 4 }]}>
                  {t.min_guests}–{t.max_guests} guests{t.minimum_spend != null ? ` · min ${money(t.minimum_spend, t.currency)}` : ''}{!priced(t) ? ' · no price yet' : ''}
                </Text>
              </View>
              <View style={{ paddingRight: 12, alignItems: 'center' }}>
                <Switch value={t.is_active} accessibilityLabel={`${t.name} bookable`}
                  onValueChange={v => (v && !priced(t) ? Alert.alert('Set a price first', 'Tap the table and add a deposit or minimum spend.') : quickUpdate(t, { is_active: v }))}
                  trackColor={{ true: colors.accent, false: colors.border }} />
                <Text style={[s.muted, { fontSize: 11, marginTop: 2 }]}>{t.is_active ? 'Bookable' : 'Hidden'}</Text>
              </View>
            </View>
          </Pressable>)}
        </>}

        {!!status && <Text accessibilityLiveRegion="polite" style={[s.muted, { marginTop: 12, color: colors.text }]}>{status}</Text>}
      </ScrollView>
      <FormPrompt request={prompt} onClose={() => setPrompt(null)} />
    </View>
  );
}
