// The page a table's QR code opens: start or join the table's tab, order in rounds, and pay the bill
// with an optional tip at the end. Works in the phone browser without an account, and in the app.
import React from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { markedPrice } from '@/utils/commerce-rules';
import { formatMoney, type Storefront, type StorefrontItem } from '@/utils/business-storefront';
import { CheckoutStatus, Chip, PayForm, Stepper, colors, st } from '@/features/storefront/ui';
import { useBusinessCheckout } from '@/features/storefront/useBusinessCheckout';
import {
  ITEM_LABEL, RUNNING, getTab, joinTab, openTab, orderItems, requestBill, saveTab, savedTab, tableInfo,
  type Tab, type TableInfo,
} from '@/features/dine/api';
import { TIP_CHOICES, rounds, tipFor } from '@/features/dine/money';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function TablePage() {
  const { id, attempt } = useLocalSearchParams<{ id: string; attempt?: string }>();
  const tableId = UUID.test(String(id || '')) ? String(id).toLowerCase() : '';
  const router = useRouter();
  const { user, profile } = useAuth();
  const [info, setInfo] = React.useState<TableInfo | null>(null);
  const [menu, setMenu] = React.useState<StorefrontItem[]>([]);
  const [access, setAccess] = React.useState<{ tabId: string; token: string } | null>(null);
  const [tab, setTab] = React.useState<Tab | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const checkout = useBusinessCheckout(info?.business.id ?? '', attempt);

  const load = React.useCallback(async () => {
    if (!tableId) { setError('This table QR code is not valid.'); setLoading(false); return; }
    try {
      const t = await tableInfo(tableId);
      if (!t) { setError('This table is not available.'); return; }
      setInfo(t);
      const { data } = await supabase.rpc('public_business_storefront', { business_key: t.business.id });
      setMenu(((data as Storefront | null)?.menu ?? []).filter(m => m.available > 0));
      const saved = await savedTab(tableId);
      if (saved) {
        try { setTab(await getTab(saved)); setAccess(saved); }
        catch { await saveTab(tableId, null); }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this table. Check your connection.');
    } finally { setLoading(false); }
  }, [tableId]);
  React.useEffect(() => { void load(); }, [load]);

  // Keep the tab fresh while it runs: staff accept it, items get served.
  React.useEffect(() => {
    if (!access || !tab || !RUNNING.includes(tab.status)) return;
    const timer = setInterval(() => { getTab(access).then(setTab).catch(() => undefined); }, 6000);
    return () => clearInterval(timer);
  }, [access, tab?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (access && checkout.paymentState) getTab(access).then(setTab).catch(() => undefined); }, [checkout.paymentState]); // eslint-disable-line react-hooks/exhaustive-deps

  const started = async (result: { tabId: string; token: string; tab: Tab }) => {
    const saved = { tabId: result.tabId, token: result.token };
    await saveTab(tableId, saved);
    setAccess(saved); setTab(result.tab); setError('');
  };
  const leave = async () => { await saveTab(tableId, null); setAccess(null); setTab(null); checkout.reset(); void load(); };

  if (loading) return <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View>;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, paddingBottom: 80, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      <TouchableOpacity accessibilityRole="button" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} style={{ paddingVertical: 12 }}>
        <Text style={{ color: colors.muted }}>✕ Close</Text>
      </TouchableOpacity>
      {info && <>
        <Text accessibilityRole="header" style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>{info.business.name}</Text>
        <Text style={[st.muted, { fontSize: 16 }]}>{info.table.name}</Text>
      </>}
      {!!error && <Text accessibilityRole="alert" style={{ color: colors.bad, marginTop: 14 }}>{error}</Text>}
      {info && !tab && <StartTab info={info} defaultName={profile?.full_name || ''} onStarted={started} onError={setError} />}
      {info && tab && access && <TabView tab={tab} access={access} menu={menu} checkout={checkout} defaultEmail={user?.email || ''}
        onTab={setTab} onError={setError} onLeave={leave} />}
      <Text style={[st.muted, { textAlign: 'center', marginTop: 32 }]}>Powered by 60seconds</Text>
    </ScrollView>
  );
}

function StartTab({ info, defaultName, onStarted, onError }: {
  info: TableInfo; defaultName: string; onStarted: (r: { tabId: string; token: string; tab: Tab }) => void; onError: (m: string) => void;
}) {
  const [name, setName] = React.useState(defaultName);
  const [party, setParty] = React.useState(2);
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const run = async (action: () => Promise<{ tabId: string; token: string; tab: Tab }>) => {
    setBusy(true); onError('');
    try { onStarted(await action()); } catch (e) { onError(e instanceof Error ? e.message : 'Please try again.'); } finally { setBusy(false); }
  };
  if (!info.enabled) return <View style={st.card}><Text style={st.title}>Ordering at the table isn't available here</Text><Text style={st.muted}>Please order with a member of staff.</Text></View>;
  return <>
    {!info.hasOpenTab && <View style={st.card}>
      <Text style={st.title}>Start your tab</Text>
      <Text style={st.muted}>Order as you go and pay once at the end. Staff confirm your table before your first order is prepared.</Text>
      <Text style={st.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={60} placeholder="So staff can find you" placeholderTextColor="#888" style={st.input} accessibilityLabel="Your name" />
      <Text style={st.label}>People at the table</Text>
      <View style={{ marginTop: 8 }}><Stepper label="People at the table" value={party} max={50} onChange={v => setParty(Math.max(1, v))} /></View>
      <TouchableOpacity accessibilityRole="button" disabled={busy || !name.trim()} onPress={() => run(() => openTab(info.table.id, name.trim(), party))}
        style={[st.button, (busy || !name.trim()) && { opacity: 0.5 }]}><Text style={st.buttonText}>{busy ? 'Please wait…' : 'Start ordering'}</Text></TouchableOpacity>
    </View>}
    <View style={st.card}>
      <Text style={st.title}>{info.hasOpenTab ? 'Join your table\'s tab' : 'Someone at your table already started?'}</Text>
      <Text style={st.muted}>Enter the 6-digit code shown on their phone.</Text>
      <TextInput value={code} onChangeText={v => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" placeholder="123456"
        placeholderTextColor="#888" style={st.input} accessibilityLabel="Tab code" />
      <TouchableOpacity accessibilityRole="button" disabled={busy || code.length !== 6} onPress={() => run(() => joinTab(info.table.id, code))}
        style={[st.secondary, (busy || code.length !== 6) && { opacity: 0.5 }]}><Text style={{ color: '#fff' }}>Join tab</Text></TouchableOpacity>
    </View>
  </>;
}

function TabView({ tab, access, menu, checkout, defaultEmail, onTab, onError, onLeave }: {
  tab: Tab; access: { tabId: string; token: string }; menu: StorefrontItem[]; checkout: ReturnType<typeof useBusinessCheckout>;
  defaultEmail: string; onTab: (t: Tab) => void; onError: (m: string) => void; onLeave: () => void;
}) {
  const [quantities, setQuantities] = React.useState<Record<string, number>>({});
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [tipPercent, setTipPercent] = React.useState(0);
  const [email, setEmail] = React.useState(defaultEmail);
  const currency = tab.currency;
  const picked = Object.entries(quantities).filter(([, q]) => q > 0);
  const roundTotal = picked.reduce((sum, [id, q]) => sum + markedPrice(Number(menu.find(m => m.id === id)?.price ?? 0), currency) * q, 0);
  const running = RUNNING.includes(tab.status);
  const canOrder = ['requested', 'open', 'billing'].includes(tab.status);
  const tip = tipFor(tab.total, tipPercent, currency);

  const send = async () => {
    setBusy(true); onError('');
    try {
      onTab(await orderItems(access, picked.map(([id, quantity], i) => ({ id, quantity, ...(i === 0 && note.trim() ? { note: note.trim() } : {}) }))));
      setQuantities({}); setNote('');
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not send your order.'); } finally { setBusy(false); }
  };

  const banner: Record<string, [string, string]> = {
    requested: ['Waiting for staff to confirm your table', 'You can choose your first order now; it is prepared once staff confirm.'],
    open: ['Your tab is open', 'Order whenever you like. Pay once at the end.'],
    billing: ['Bill requested', 'Add a tip if you like and pay below. You can still order more.'],
    paying: ['Payment in progress', 'Finish paying, or check the payment status below.'],
    paid: ['Paid. Thank you!', 'Your receipt is on its way to your email.'],
    closed: ['This tab was closed by staff', 'If something is wrong, please speak to a member of staff.'],
    declined: ['Staff could not confirm this table', tab.declineReason || 'Please speak to a member of staff.'],
  };
  const [title, body] = banner[tab.status];
  return <>
    <View accessibilityLiveRegion="polite" style={[st.card, { borderColor: tab.status === 'paid' ? colors.ok : tab.status === 'declined' ? colors.bad : colors.line }]}>
      <Text style={st.title}>{title}</Text>
      <Text style={st.muted}>{body}</Text>
      {running && <Text style={[st.muted, { color: '#ddd', marginTop: 10 }]}>Friends at your table can join with code <Text selectable style={{ fontWeight: '800', color: '#fff', letterSpacing: 2 }}>{tab.joinCode}</Text></Text>}
      {!running && <TouchableOpacity style={st.secondary} onPress={onLeave}><Text style={{ color: '#fff' }}>Start a new tab</Text></TouchableOpacity>}
    </View>
    {!!checkout.error && <Text accessibilityRole="alert" style={{ color: colors.bad, marginTop: 12 }}>{checkout.error}</Text>}
    <CheckoutStatus checkout={checkout} />

    {tab.items.length > 0 && <View style={st.card}>
      <Text style={st.title}>Your tab</Text>
      {rounds(tab.items).map(r => <View key={r.round} style={{ marginTop: 10 }}>
        <Text style={[st.muted, { fontSize: 12, textTransform: 'uppercase', letterSpacing: 1 }]}>Order {r.round}</Text>
        {r.items.map(i => <View key={i.id} style={[st.row, { justifyContent: 'space-between', marginTop: 6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#fff' }}>{i.quantity} × {i.name}</Text>
            <Text style={[st.muted, { fontSize: 12, marginTop: 0 }]}>{ITEM_LABEL[i.status]}{i.note ? ` · ${i.note}` : ''}</Text>
          </View>
          <Text style={st.price}>{formatMoney(i.unitPrice * i.quantity, currency)}</Text>
        </View>)}
      </View>)}
      <View style={[st.row, { justifyContent: 'space-between', marginTop: 14, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }]}>
        <Text style={st.title}>Total so far</Text><Text style={st.title}>{formatMoney(tab.total, currency)}</Text>
      </View>
    </View>}

    {canOrder && <>
      <Text style={st.h2} accessibilityRole="header">Menu</Text>
      {!menu.length && <Text style={st.muted}>The menu is not available right now. Please order with staff.</Text>}
      {menu.map(item => <View key={item.id} style={[st.card, st.row, { gap: 12 }]}>
        <View style={{ flex: 1 }}>
          <Text style={st.title}>{item.name}</Text>
          {!!item.description && <Text style={st.muted} numberOfLines={2}>{item.description}</Text>}
          <Text style={[st.price, { marginTop: 6 }]}>{formatMoney(markedPrice(Number(item.price), currency), currency)}</Text>
        </View>
        <Stepper label={item.name} value={quantities[item.id] || 0} max={Math.min(20, item.available)} disabled={busy}
          onChange={v => setQuantities(q => ({ ...q, [item.id]: Math.max(0, v) }))} />
      </View>)}
      {picked.length > 0 && <View style={st.card}>
        <Text style={st.title}>This order</Text>
        {picked.map(([id, q]) => <Text key={id} style={st.muted}>{q} × {menu.find(m => m.id === id)?.name}</Text>)}
        <Text style={st.label}>Note for the kitchen (optional)</Text>
        <TextInput value={note} onChangeText={setNote} maxLength={200} placeholder="No onions, extra spicy…" placeholderTextColor="#888" style={st.input} accessibilityLabel="Note for the kitchen" />
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={send} style={[st.button, busy && { opacity: 0.5 }]}>
          <Text style={st.buttonText}>{busy ? 'Sending…' : `Send order · ${formatMoney(roundTotal, currency)}`}</Text>
        </TouchableOpacity>
        <Text style={st.muted}>Added to your tab. You pay at the end.</Text>
      </View>}
    </>}

    {['open', 'billing', 'paying'].includes(tab.status) && tab.total > 0 && <View style={st.card}>
      <Text style={st.title}>Pay the bill</Text>
      {tab.status === 'open' && <TouchableOpacity style={st.secondary} disabled={busy} onPress={async () => {
        try { onTab(await requestBill(access)); } catch (e) { onError(e instanceof Error ? e.message : 'Please try again.'); }
      }}><Text style={{ color: '#fff' }}>Ask for the bill</Text></TouchableOpacity>}
      <Text style={st.label}>Add a tip</Text>
      <View style={[st.row, { flexWrap: 'wrap' }]}>
        {TIP_CHOICES.map(p => <Chip key={p} label={p === 0 ? 'No tip' : `${p}% · ${formatMoney(tipFor(tab.total, p, currency), currency)}`}
          selected={tipPercent === p} disabled={checkout.busy || checkout.pending} onPress={() => setTipPercent(p)} />)}
      </View>
      <PayForm checkout={checkout} email={email} onEmail={setEmail} currency={currency} total={tab.total + tip} payLabel="Pay bill"
        disabled={tab.status === 'paying' && !checkout.pending}
        onPay={() => void checkout.start('tab', email, { bill: { tabId: access.tabId, token: access.token, tip, tableId: tab.table.id } }, currency)} />
      <Text style={st.muted}>The 4% service fee also applies to the tip.</Text>
    </View>}
  </>;
}
