// Business: dine-in orders. Accept new tables, follow each tab's items (ordered → preparing → ready →
// served), order for guests, print table QR codes, and create links for kitchen or bar screens.
import React from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, SafeAreaView, ScrollView, Share, Switch, Text, TextInput, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useActionSheet } from '@expo/react-native-action-sheet';
import QRCode from 'react-native-qrcode-svg';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { markedPrice } from '@/utils/commerce-rules';
import { PUBLIC_WEB_BASE_URL, formatMoney } from '@/utils/business-storefront';
import { listVenueTables } from '@/features/tables/api';
import type { VenueTable } from '@/features/tables/types';
import { Button, Chip, Empty, Stepper, colors, s } from '@/features/tables/ui';
import {
  ITEM_LABEL, RUNNING, acceptTab, closeTab, createKitchenLink, declineTab, kitchenLinks, kitchenUrl, revokeKitchenLink,
  setDineEnabled, setItemStatus, staffOpenTab, staffOrder, tableUrl, venueBoard,
  type ItemStatus, type KitchenLink, type Line, type Tab,
} from '@/features/dine/api';
import { rounds } from '@/features/dine/money';

type Section = 'orders' | 'tables' | 'screens';
type MenuItem = { id: string; name: string; price: number; currency: string | null; available_quantity: number; type: string };
const STATUS_LABEL: Record<string, string> = {
  requested: 'New · waiting for you', open: 'Open', billing: 'Bill requested', paying: 'Paying', paid: 'Paid', closed: 'Closed', declined: 'Declined',
};
const STATUS_COLOR: Record<string, string> = { requested: '#ffb020', billing: '#28c5f6', paying: '#28c5f6', paid: '#3ddc84', open: colors.text };

export default function DineInScreen() {
  const { user } = useAuth();
  const businessId = user?.id ?? '';
  const router = useRouter();
  const [section, setSection] = React.useState<Section>('orders');
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [tabs, setTabs] = React.useState<Tab[] | null>(null);
  const [tables, setTables] = React.useState<VenueTable[]>([]);
  const [tablesState, setTablesState] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const loadTables = React.useCallback(async () => {
    if (!businessId) return;
    setTablesState('loading');
    try { setTables(await listVenueTables(businessId)); setTablesState('ready'); }
    catch (e) { logger.warn('Could not load tables', e); setTablesState('error'); }
  }, [businessId]);
  const [menu, setMenu] = React.useState<MenuItem[]>([]);
  const [refreshing, setRefreshing] = React.useState(false);
  const [ordering, setOrdering] = React.useState<Tab | null>(null);
  const [opening, setOpening] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!businessId) return;
    try {
      const board = await venueBoard(businessId);
      setEnabled(board.enabled); setTabs(board.tabs);
    } catch (e) { setTabs(t => t ?? []); logger.warn('Could not load dine-in orders', e); }
  }, [businessId]);
  React.useEffect(() => {
    void load();
    if (!businessId) return;
    void loadTables();
    supabase.from('products').select('id,name,price,currency,available_quantity,type').eq('business_id', businessId).is('event_id', null)
      .eq('is_active', true).gt('price', 0).order('name').then(({ data }) => setMenu((data ?? []) as MenuItem[]));
  }, [businessId, load, loadTables]);
  // Live enough for a busy service: refresh every 5 seconds while the orders list is shown.
  React.useEffect(() => {
    if (section !== 'orders') return;
    const timer = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(timer);
  }, [section, load]);

  const toggle = async (value: boolean) => {
    setEnabled(value);
    try { await setDineEnabled(businessId, value); } catch (e: any) { setEnabled(!value); Alert.alert('Could not save', e.message); }
  };
  const replace = (t: Tab) => setTabs(list => (list ?? []).map(x => (x.id === t.id ? t : x)));
  const act = async (fn: () => Promise<Tab>) => { try { replace(await fn()); } catch (e: any) { Alert.alert('Could not update', e.message); void load(); } };

  const running = (tabs ?? []).filter(t => RUNNING.includes(t.status));
  const finished = (tabs ?? []).filter(t => !RUNNING.includes(t.status));
  const busyTables = new Set(running.map(t => t.table.id));

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: 'Dine-in orders' }} />
      <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 60 }]}
        refreshControl={<RefreshControl tintColor={colors.accent} refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        <View style={[s.card, s.pad, s.row, { justifyContent: 'space-between' }]}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={s.h2}>Order at the table</Text>
            <Text style={s.muted}>Guests scan the QR on their table, order in rounds and pay at the end. You accept each new table first.</Text>
          </View>
          {enabled === null ? <ActivityIndicator color={colors.accent} /> :
            <Switch value={enabled} onValueChange={toggle} accessibilityLabel="Order at the table" trackColor={{ true: colors.accent, false: colors.border }} />}
        </View>

        <View style={[s.row, { backgroundColor: colors.card, borderRadius: 12, padding: 4, marginVertical: 12 }]}>
          {(['orders', 'tables', 'screens'] as Section[]).map(x => <Pressable key={x} accessibilityRole="tab" accessibilityState={{ selected: section === x }}
            onPress={() => setSection(x)} style={{ flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center', backgroundColor: section === x ? colors.accent : 'transparent' }}>
            <Text style={{ color: section === x ? colors.accentText : colors.text, fontWeight: '700' }}>
              {x === 'orders' ? `Orders${running.length ? ` (${running.length})` : ''}` : x === 'tables' ? 'Table QR codes' : 'Kitchen screens'}
            </Text>
          </Pressable>)}
        </View>

        {section === 'orders' && <>
          <Button title="+ Open a tab for a table" variant="secondary" onPress={() => { setOpening(true); void loadTables(); void load(); }} />
          {tabs === null && <ActivityIndicator color={colors.accent} style={{ marginTop: 30 }} />}
          {tabs !== null && !running.length && <Empty title="No tables ordering right now" body={enabled ? 'New tables appear here, and you get a notification.' : 'Switch on “Order at the table” above to start.'} />}
          {running.map(t => <TabCard key={t.id} tab={t} onAct={act} onOrder={() => setOrdering(t)} />)}
          {finished.length > 0 && <Text style={[s.label, { marginTop: 24 }]}>Earlier today</Text>}
          {finished.map(t => <TabCard key={t.id} tab={t} onAct={act} onOrder={() => undefined} compact />)}
        </>}

        {section === 'tables' && <TableCodes tables={tables} />}
        {section === 'screens' && <KitchenScreens businessId={businessId} />}
      </ScrollView>

      <StaffOrderModal tab={ordering} menu={menu} onClose={() => setOrdering(null)} onSaved={t => { replace(t); setOrdering(null); }} />
      <OpenTabModal visible={opening} allTables={tables} tables={tables.filter(t => !busyTables.has(t.id))} tablesState={tablesState}
        onRetry={loadTables} onAddTables={() => { setOpening(false); router.push({ pathname: '/tables/manage', params: { venueId: businessId } } as any); }}
        onClose={() => setOpening(false)}
        onOpened={t => { setTabs(list => [t, ...(list ?? [])]); setOpening(false); setOrdering(t); }} />
    </View>
  );
}

function TabCard({ tab, onAct, onOrder, compact }: { tab: Tab; onAct: (fn: () => Promise<Tab>) => void; onOrder: () => void; compact?: boolean }) {
  const { showActionSheetWithOptions } = useActionSheet();
  const running = RUNNING.includes(tab.status);
  const itemActions = (itemId: string, name: string, status: ItemStatus) => {
    const next: [string, ItemStatus][] = [['Preparing', 'preparing'], ['Ready', 'ready'], ['Served', 'served'], ['Remove from bill', 'void']];
    const options = next.filter(([, v]) => v !== status);
    showActionSheetWithOptions({ title: name, options: [...options.map(([l]) => l), 'Cancel'], cancelButtonIndex: options.length, destructiveButtonIndex: options.findIndex(([, v]) => v === 'void') },
      i => { if (i != null && i < options.length) onAct(() => setItemStatus(itemId, options[i][1])); });
  };
  const since = new Date(tab.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return <View style={[s.card, s.pad, { borderWidth: tab.status === 'requested' ? 2 : 0, borderColor: '#ffb020' }]}>
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Text style={s.h2}>{tab.table.name}</Text>
      <Text style={{ color: STATUS_COLOR[tab.status] ?? colors.muted, fontWeight: '700' }}>{STATUS_LABEL[tab.status]}</Text>
    </View>
    <Text style={s.muted}>{[tab.guestName, tab.partySize ? `${tab.partySize} guest(s)` : null, `since ${since}`, tab.openedByStaff ? 'opened by staff' : null].filter(Boolean).join(' · ')}</Text>
    {!compact && running && <Text style={[s.muted, { marginTop: 2 }]}>Guests join or pay with code <Text style={{ color: colors.text, fontWeight: '800' }}>{tab.joinCode}</Text></Text>}
    {!compact && rounds(tab.items, true).map(r => <View key={r.round} style={{ marginTop: 10 }}>
      <Text style={[s.muted, { fontSize: 12 }]}>ORDER {r.round}</Text>
      {r.items.map(i => <Pressable key={i.id} disabled={!running || i.status === 'void'} onPress={() => itemActions(i.id, `${i.quantity} × ${i.name}`, i.status)}
        accessibilityRole="button" style={[s.row, { justifyContent: 'space-between', paddingVertical: 6 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[s.body, i.status === 'void' && { textDecorationLine: 'line-through', color: colors.muted }]}>{i.quantity} × {i.name}</Text>
          {!!i.note && <Text style={[s.muted, { fontSize: 12 }]}>“{i.note}”</Text>}
        </View>
        <Text style={{ color: i.status === 'ready' ? '#3ddc84' : i.status === 'served' ? colors.muted : colors.text, fontSize: 13 }}>{ITEM_LABEL[i.status]}</Text>
      </Pressable>)}
    </View>)}
    <Text style={[s.body, { marginTop: 10, fontWeight: '700' }]}>Total {formatMoney(tab.total, tab.currency)}</Text>
    {tab.status === 'requested' && <View style={[s.row, { gap: 8, marginTop: 12 }]}>
      <Button title="Accept table" onPress={() => onAct(() => acceptTab(tab.id))} style={{ flex: 1 }} />
      <Button title="Decline" variant="danger" style={{ flex: 1 }} onPress={() => Alert.alert(`Decline ${tab.table.name}?`, 'The guests see that staff could not confirm their table, and nothing is prepared.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Decline', style: 'destructive', onPress: () => onAct(() => declineTab(tab.id, 'Staff could not confirm you are seated at this table.')) },
      ])} />
    </View>}
    {['open', 'billing'].includes(tab.status) && <View style={[s.row, { gap: 8, marginTop: 12 }]}>
      <Button title="Add items" variant="secondary" onPress={onOrder} style={{ flex: 1 }} />
      <Button title="Close tab" variant="secondary" style={{ flex: 1 }} onPress={() => Alert.alert(`Close ${tab.table.name}'s tab?`, 'Only if the bill was settled another way or there is nothing to pay. Guests can then no longer pay in the app.', [
        { text: 'Keep open', style: 'cancel' },
        { text: 'Close tab', style: 'destructive', onPress: () => onAct(() => closeTab(tab.id, 'Closed by staff')) },
      ])} />
    </View>}
  </View>;
}

function StaffOrderModal({ tab, menu, onClose, onSaved }: { tab: Tab | null; menu: MenuItem[]; onClose: () => void; onSaved: (t: Tab) => void }) {
  const [quantities, setQuantities] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { setQuantities({}); }, [tab?.id]);
  if (!tab) return null;
  const lines: Line[] = Object.entries(quantities).filter(([, q]) => q > 0).map(([id, quantity]) => ({ id, quantity }));
  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={[s.screen, { flex: 1 }]}>
      <ScrollView contentContainerStyle={s.pad}>
        <Text style={s.h2}>Add to {tab.table.name}</Text>
        {!menu.length && <Empty title="No menu items" body="Add items in Business → Menu first." />}
        {menu.map(m => <View key={m.id} style={[s.row, { justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.body}>{m.name}</Text>
            <Text style={s.muted}>{formatMoney(markedPrice(Number(m.price), tab.currency), tab.currency)} · {m.available_quantity} left</Text>
          </View>
          <Stepper value={quantities[m.id] || 0} min={0} max={Math.min(20, m.available_quantity)} onChange={v => setQuantities(q => ({ ...q, [m.id]: v }))} />
        </View>)}
      </ScrollView>
      <View style={s.pad}>
        <Button title={`Add ${lines.reduce((n, l) => n + l.quantity, 0)} item(s)`} disabled={!lines.length} loading={busy} onPress={async () => {
          setBusy(true);
          try { onSaved(await staffOrder(tab.id, lines)); } catch (e: any) { Alert.alert('Could not add', e.message); } finally { setBusy(false); }
        }} />
        <Button title="Cancel" variant="secondary" onPress={onClose} style={{ marginTop: 8 }} />
      </View>
    </SafeAreaView>
  </Modal>;
}

function OpenTabModal({ visible, tables, allTables, tablesState, onRetry, onAddTables, onClose, onOpened }: {
  visible: boolean; tables: VenueTable[]; allTables: VenueTable[]; tablesState: 'loading' | 'ready' | 'error';
  onRetry: () => void; onAddTables: () => void; onClose: () => void; onOpened: (t: Tab) => void;
}) {
  const [tableId, setTableId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('');
  const [party, setParty] = React.useState(2);
  const [busy, setBusy] = React.useState(false);
  if (!visible) return null;
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 20 }}>
      <View style={[s.card, s.pad]}>
        <Text style={s.h2}>Open a tab</Text>
        <Text style={s.muted}>For guests who order with staff. They can still scan the table QR and enter the code to see and pay the bill.</Text>
        <Text style={s.label}>Table</Text>
        {tablesState === 'loading' && !allTables.length && <ActivityIndicator color={colors.accent} style={{ marginVertical: 8 }} />}
        {tablesState === 'error' && <>
          <Text style={s.muted}>Your tables could not be loaded. Check your connection and try again.</Text>
          <Button title="Try again" variant="secondary" onPress={onRetry} style={{ marginTop: 8 }} />
        </>}
        {tablesState === 'ready' && !allTables.length && <>
          <Text style={s.muted}>You have not added any tables yet. Add them once and each one gets its own QR code.</Text>
          <Button title="Add tables" variant="secondary" onPress={onAddTables} style={{ marginTop: 8 }} />
        </>}
        {tablesState !== 'error' && allTables.length > 0 && !tables.length &&
          <Text style={s.muted}>Every table already has an open tab. Close or finish a tab under Orders to free its table.</Text>}
        {tables.length > 0 && !tableId && <Text style={s.muted}>Choose the table to open.</Text>}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>{tables.map(t => <Chip key={t.id} label={t.name} selected={tableId === t.id} onPress={() => setTableId(t.id)} />)}</ScrollView>
        <Text style={s.label}>Guest name (optional)</Text>
        <TextInput value={name} onChangeText={setName} maxLength={60} style={s.input} placeholderTextColor={colors.muted} placeholder="e.g. Ada" accessibilityLabel="Guest name" />
        <View style={[s.row, { justifyContent: 'space-between', marginTop: 12 }]}>
          <Text style={s.body}>Guests</Text><Stepper value={party} min={1} max={50} onChange={setParty} />
        </View>
        <Button title="Open tab" disabled={!tableId} loading={busy} style={{ marginTop: 16 }} onPress={async () => {
          setBusy(true);
          try { onOpened(await staffOpenTab(tableId!, name.trim(), party)); setTableId(null); setName(''); }
          catch (e: any) { Alert.alert('Could not open', e.message); } finally { setBusy(false); }
        }} />
        <Button title="Cancel" variant="secondary" onPress={onClose} style={{ marginTop: 8 }} />
      </View>
    </View>
  </Modal>;
}

function TableCodes({ tables }: { tables: VenueTable[] }) {
  if (!tables.length) return <Empty title="No tables yet" body="Add your tables in Profile → Tables & reservations → Manage tables & availability. Each one gets its own QR code here." />;
  return <>
    <Text style={s.muted}>Print each code and place it on its table. Scanning it opens the menu for that table in the phone's browser; no app needed.</Text>
    {tables.map(t => {
      const url = tableUrl(PUBLIC_WEB_BASE_URL, t.id);
      return <View key={t.id} style={[s.card, s.pad, { alignItems: 'center' }]}>
        <Text style={s.h2}>{t.name}</Text>
        <View style={{ backgroundColor: '#fff', padding: 12, borderRadius: 12, marginVertical: 12 }}>
          <QRCode value={url} size={180} ecl="M" />
        </View>
        <Text selectable style={[s.muted, { fontSize: 12 }]}>{url}</Text>
        <Button title="Share or print" variant="secondary" style={{ marginTop: 10, alignSelf: 'stretch' }}
          onPress={() => void Share.share({ message: `${t.name}: scan to order and pay at your table ${url}`, url })} />
      </View>;
    })}
  </>;
}

function KitchenScreens({ businessId }: { businessId: string }) {
  const [links, setLinks] = React.useState<KitchenLink[] | null>(null);
  const [label, setLabel] = React.useState('Kitchen');
  const [scope, setScope] = React.useState<KitchenLink['scope']>('food');
  const [fresh, setFresh] = React.useState<{ label: string; url: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(() => { kitchenLinks(businessId).then(setLinks).catch(() => setLinks([])); }, [businessId]);
  React.useEffect(load, [load]);
  return <>
    <Text style={s.muted}>Open a link on a tablet or computer in the kitchen or at the bar. It shows the items to prepare, live, with no sign-in. Anyone with the link can see orders, so keep it on your own screens.</Text>
    <View style={[s.card, s.pad]}>
      <Text style={s.label}>Screen name</Text>
      <TextInput value={label} onChangeText={setLabel} maxLength={40} style={s.input} accessibilityLabel="Screen name" />
      <Text style={s.label}>Shows</Text>
      <View style={s.row}>
        {([['food', 'Food'], ['drinks', 'Drinks'], ['all', 'Everything']] as const).map(([v, l]) => <Chip key={v} label={l} selected={scope === v} onPress={() => setScope(v)} />)}
      </View>
      <Button title="Create screen link" loading={busy} disabled={!label.trim()} style={{ marginTop: 12 }} onPress={async () => {
        setBusy(true);
        try {
          const link = await createKitchenLink(businessId, label.trim(), scope);
          setFresh({ label: link.label, url: kitchenUrl(PUBLIC_WEB_BASE_URL, link.token) }); load();
        } catch (e: any) { Alert.alert('Could not create', e.message); } finally { setBusy(false); }
      }} />
    </View>
    {fresh && <View style={[s.card, s.pad, { borderWidth: 1, borderColor: colors.accent }]}>
      <Text style={s.h2}>{fresh.label} link</Text>
      <Text style={s.muted}>Shown only now. Open it on the screen, or share it to that device.</Text>
      <Text selectable style={[s.body, { marginTop: 8 }]}>{fresh.url}</Text>
      <Button title="Share link" variant="secondary" style={{ marginTop: 10 }} onPress={() => void Share.share({ message: fresh.url })} />
    </View>}
    {links?.map(l => <View key={l.id} style={[s.card, s.pad, s.row, { justifyContent: 'space-between' }]}>
      <View><Text style={s.body}>{l.label}</Text><Text style={s.muted}>{l.scope === 'all' ? 'Everything' : l.scope === 'food' ? 'Food' : 'Drinks'} · since {new Date(l.created_at).toLocaleDateString()}</Text></View>
      <Button title="Remove" variant="danger" onPress={() => Alert.alert(`Remove ${l.label}?`, 'The screen using this link stops showing orders.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: async () => { try { await revokeKitchenLink(l.id); load(); } catch (e: any) { Alert.alert('Could not remove', e.message); } } },
      ])} />
    </View>)}
  </>;
}
