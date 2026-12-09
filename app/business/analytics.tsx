// Business analytics: real figures for what a business sold through 60seconds.
import React from 'react';
import { ActivityIndicator, Alert, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { ArrowLeft, Download } from 'lucide-react-native';
import { useAuth } from '@/lib/auth';
import { fetchAnalytics, exportSales } from '@/features/analytics/api';
import { BarList, C, ColumnChart, Heatmap, Meter, SplitBar, StatTile } from '@/features/analytics/charts';
import {
  PERIOD_PRESETS, busiestTime, currenciesBySales, heatmapGrid, percentChange, ratio, salesSeries, typeLabel,
  type AnalyticsReport, type PeriodPreset,
} from '@/utils/business-analytics';

type Tab = 'overview' | 'products' | 'customers' | 'timing' | 'money';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'products', label: 'Products' }, { id: 'customers', label: 'Customers' },
  { id: 'timing', label: 'Timing' }, { id: 'money', label: 'Money' },
];

const money = (amount: number | null | undefined, currency: string, compact = false) => {
  const value = Number(amount) || 0;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, notation: compact && Math.abs(value) >= 100_000 ? 'compact' : 'standard', maximumFractionDigits: compact || Math.abs(value) >= 1000 ? 0 : 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
};
const count = (n: number | null | undefined) => new Intl.NumberFormat().format(Number(n) || 0);
const localDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dayOf = (iso: string, timeZone: string) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
  catch { return iso.slice(0, 10); }
};

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <View style={st.card}>
      <Text style={st.sectionTitle} accessibilityRole="header">{title}</Text>
      {!!note && <Text style={st.note}>{note}</Text>}
      {children}
    </View>
  );
}

export default function BusinessAnalyticsScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const [preset, setPreset] = React.useState<PeriodPreset>('30d');
  const [tab, setTab] = React.useState<Tab>('overview');
  const [report, setReport] = React.useState<AnalyticsReport | null>(null);
  const [currency, setCurrency] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState('');
  const [exporting, setExporting] = React.useState(false);
  const request = React.useRef(0);

  const load = React.useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    const id = ++request.current;
    mode === 'refresh' ? setRefreshing(true) : setLoading(true);
    setError('');
    try {
      const data = await fetchAnalytics(preset);
      if (id !== request.current) return; // a newer period was chosen meanwhile
      setReport(data);
      setCurrency(current => {
        const order = currenciesBySales(data.money);
        return current && order.includes(current) ? current : order[0] ?? null;
      });
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Analytics could not be loaded.');
    } finally {
      if (id === request.current) { setLoading(false); setRefreshing(false); }
    }
  }, [preset]);
  React.useEffect(() => { void load(); }, [load]);

  const runExport = async () => {
    setExporting(true);
    try {
      const rows = await exportSales(preset);
      if (!rows) Alert.alert('Nothing to export', 'There are no sales in this period.');
      else if (Platform.OS === 'web') Alert.alert('Export ready', `${rows} order lines downloaded as CSV.`);
    } catch (e) {
      Alert.alert('Export failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabsbusiness)/profile' as any));
  const header = (
    <View style={st.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={st.iconButton}><ArrowLeft size={22} color="#fff" /></TouchableOpacity>
      <Text style={st.title} accessibilityRole="header">Analytics</Text>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Export sales as CSV" disabled={exporting || !report} onPress={runExport} style={[st.iconButton, (exporting || !report) && { opacity: 0.4 }]}>
        {exporting ? <ActivityIndicator color="#fff" size="small" /> : <Download size={20} color="#fff" />}
      </TouchableOpacity>
    </View>
  );

  if (profile && profile.user_type !== 'business') {
    return <View style={st.screen}><Stack.Screen options={{ headerShown: false }} />{header}<Text style={[st.note, { padding: 20 }]}>Analytics are available for business accounts.</Text></View>;
  }

  const r = report;
  const cur = currency || r?.money[0]?.currency || 'USD';
  const m = r?.money.find(row => row.currency === cur);
  const currencies = r ? currenciesBySales(r.money) : [];
  const tz = r?.period.timezone || 'UTC';
  const series = r ? salesSeries(r.timeline, cur, dayOf(r.period.start, tz), dayOf(r.period.end, tz)) : [];
  const products = (r?.products || []).filter(p => p.currency === cur);
  const categories = (r?.categories || []).filter(p => p.currency === cur).sort((a, b) => b.revenue - a.revenue);
  const top = products[0];
  const busy = r ? busiestTime(r.heatmap) : null;
  const totalOrders = r ? r.money.reduce((sum, row) => sum + row.orders, 0) : 0;
  const hasSales = !!r && r.money.some(row => row.orders > 0);

  return (
    <View style={st.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      {header}
      <ScrollView contentContainerStyle={st.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} tintColor="#fff" />}>
        <View style={st.chips} accessibilityRole="radiogroup" accessibilityLabel="Period">
          {PERIOD_PRESETS.map(p => (
            <TouchableOpacity key={p.id} accessibilityRole="radio" accessibilityState={{ checked: preset === p.id }} onPress={() => setPreset(p.id)} style={[st.chip, preset === p.id && st.chipOn]}>
              <Text style={st.chipText}>{p.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {currencies.length > 1 && (
          <View style={st.chips} accessibilityRole="radiogroup" accessibilityLabel="Currency">
            {currencies.map(code => (
              <TouchableOpacity key={code} accessibilityRole="radio" accessibilityState={{ checked: cur === code }} onPress={() => setCurrency(code)} style={[st.chip, st.chipSmall, cur === code && st.chipOn]}>
                <Text style={st.chipText}>{code}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabs} accessibilityRole="tablist">
          {TABS.map(t => (
            <TouchableOpacity key={t.id} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }} onPress={() => setTab(t.id)} style={[st.tab, tab === t.id && st.tabOn]}>
              <Text style={[st.tabText, tab === t.id && { color: '#fff' }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {loading && !r ? <ActivityIndicator color="#fff" style={{ marginTop: 40 }} /> : error && !r ? (
          <View style={st.card}>
            <Text style={st.sectionTitle}>Analytics could not be loaded</Text>
            <Text style={st.note}>{error}</Text>
            <TouchableOpacity style={st.button} onPress={() => void load()}><Text style={st.buttonText}>Try again</Text></TouchableOpacity>
          </View>
        ) : r ? (
          <View style={{ opacity: loading ? 0.5 : 1 }}>
            {!!error && <Text style={[st.note, { color: '#ff9a9a' }]}>{error}</Text>}
            {!hasSales && tab !== 'overview' && tab !== 'timing' && (
              <View style={st.card}><Text style={st.note}>No sales in this period yet. Choose a longer period, or check back after your next event.</Text></View>
            )}

            {tab === 'overview' && (
              <>
                <View style={st.tiles}>
                  <StatTile label="Sales" value={money(m?.gross, cur, true)} change={m ? percentChange(m.gross, m.previousGross) : null} hint="No sales yet" />
                  <StatTile label="Orders" value={count(m?.orders)} change={m ? percentChange(m.orders, m.previousOrders) : null} />
                  <StatTile label="Customers" value={count(r.customers?.total)} change={r.customers ? percentChange(r.customers.total, r.customers.previousTotal) : null} />
                  <StatTile label="Average order" value={m?.averageOrder != null ? money(m.averageOrder, cur) : '—'} />
                </View>
                <Section title="Sales over time" note={`${cur}, including the 4% service fee guests pay. ${series.length > 92 ? 'Grouped by week.' : ''}`}>
                  <ColumnChart unit="Sales" emptyText="No sales in this period."
                    data={series.map(d => ({ label: d.label, value: d.gross, detail: `${d.orders} order${d.orders === 1 ? '' : 's'}` }))}
                    format={v => money(v, cur)} />
                </Section>
                {hasSales && (
                  <Section title="Highlights">
                    {!!top && <Text style={st.insight}>Best seller: <Text style={st.strong}>{top.name}</Text> · {count(top.quantity)} sold · {money(top.revenue, cur)}</Text>}
                    {!!busy && <Text style={st.insight}>Busiest time: <Text style={st.strong}>{busy.weekday} {busy.hour}</Text> ({busy.orders} orders)</Text>}
                    {!!r.customers && <Text style={st.insight}><Text style={st.strong}>{count(r.customers.new)}</Text> new and <Text style={st.strong}>{count(r.customers.returning)}</Text> returning customers</Text>}
                  </Section>
                )}
                <Section title="Views" note="Anonymous visits to your event pages (web), videos and QR page. Each visitor counts once per page per day; your own visits are excluded. Orders per 100 visitors is a rough guide: some buyers never open a counted page.">
                  <View style={st.tiles}>
                    <StatTile label="Views" value={count(r.views.total)} change={percentChange(r.views.total, r.views.previousTotal)} />
                    <StatTile label="Visitors" value={count(r.views.uniqueViewers)} />
                    <StatTile label="Orders per 100 visitors" value={r.views.uniqueViewers > 0 ? (Math.round((totalOrders / r.views.uniqueViewers) * 1000) / 10).toString() : '—'} hint="approximate" />
                    <StatTile label="From the web" value={r.views.total > 0 ? `${Math.round((r.views.bySource.web / r.views.total) * 100)}%` : '—'} hint="vs in the app" />
                  </View>
                  <BarList emptyText="No views recorded yet. Views are counted from this update onwards." rows={[
                    { key: 'event', label: 'Event pages', value: r.views.bySubject.event, valueText: count(r.views.bySubject.event) },
                    { key: 'video', label: 'Videos', value: r.views.bySubject.video, valueText: count(r.views.bySubject.video) },
                    { key: 'storefront', label: 'QR page', value: r.views.bySubject.storefront, valueText: count(r.views.bySubject.storefront) },
                  ].filter(row => row.value > 0)} />
                </Section>
              </>
            )}

            {tab === 'products' && hasSales && (
              <>
                <Section title="Sales by category" note={`${cur}, including the service fee.`}>
                  <BarList emptyText="No sales in this currency." rows={categories.map(c => ({ key: c.type, label: typeLabel(c.type), value: c.revenue, valueText: money(c.revenue, cur), sub: `${count(c.quantity)} sold` }))} />
                </Section>
                <Section title="Top products and services">
                  <BarList emptyText="No sales in this currency." rows={products.slice(0, 12).map((p, i) => ({
                    key: `${p.productId || p.name}-${i}`, label: p.name, value: p.revenue, valueText: money(p.revenue, cur),
                    sub: `${typeLabel(p.type)} · ${count(p.quantity)} sold in ${count(p.orders)} order${p.orders === 1 ? '' : 's'}`,
                  }))} />
                </Section>
              </>
            )}
            {tab === 'products' && (
              <Section title="Events in this period" note="Sales, tickets and web page views for events starting in the period.">
                {!r.events.length ? <Text style={st.note}>No events start in this period.</Text> : r.events.map(e => {
                  const sellThrough = ratio(e.ticketsSold, e.ticketsAvailable);
                  return (
                    <View key={e.id} style={st.eventRow}>
                      <Text style={st.strong}>{e.name}</Text>
                      <Text style={st.note}>{localDay(e.startDate)} · {money(e.revenue, e.currency)} · {count(e.orders)} orders · {count(e.views)} web page views</Text>
                      {e.ticketsAvailable > 0 && <Meter label="Tickets sold" part={e.ticketsSold} whole={e.ticketsAvailable} partLabel="sold" wholeLabel="available" />}
                      {e.past && e.ticketsSold > 0 && <Meter label="Tickets scanned at the door" part={e.ticketsScanned} whole={e.ticketsSold} partLabel="scanned" wholeLabel="sold" />}
                      {sellThrough == null && !e.past && <Text style={st.note}>No tickets on sale for this event.</Text>}
                    </View>
                  );
                })}
              </Section>
            )}

            {tab === 'customers' && hasSales && r.customers && (
              <>
                <Section title="New and returning" note="New customers bought from you for the first time in this period.">
                  <SplitBar parts={[{ label: 'New', value: r.customers.new }, { label: 'Returning', value: r.customers.returning }]} />
                  <View style={[st.tiles, { marginTop: 14 }]}>
                    <StatTile label="App members" value={count(r.customers.members)} />
                    <StatTile label="Guests (no account)" value={count(r.customers.guests)} />
                    <StatTile label="Bought more than once" value={`${ratio(r.customers.repeatInPeriod, r.customers.total) ?? 0}%`} hint="in this period" />
                    <StatTile label="Spend per customer" value={m && r.customers.total ? money(m.gross / r.customers.total, cur) : '—'} hint={cur} />
                  </View>
                </Section>
                <Section title="Top customers" note={`By spend in ${cur}. Guests are shown with a shortened email.`}>
                  <BarList emptyText="No customers in this currency." rows={r.topCustomers.filter(t => t.currency === cur).map((t, i) => ({
                    key: `${t.name}-${i}`, label: `${t.name}${t.member ? '' : ' (guest)'}`, value: t.spent, valueText: money(t.spent, cur), sub: `${count(t.orders)} order${t.orders === 1 ? '' : 's'}`,
                  }))} />
                </Section>
                <Section title="Where customers come from" note="From app members' profiles; guests don't share a location.">
                  <BarList emptyText="No locations shared yet." rows={r.places.cities.map(c => ({ key: c.name, label: c.name, value: c.customers, valueText: count(c.customers) }))} />
                  {r.places.countries.length > 1 && (
                    <BarList emptyText="" rows={r.places.countries.map(c => ({ key: `country-${c.name}`, label: c.name, value: c.customers, valueText: count(c.customers) }))} />
                  )}
                </Section>
              </>
            )}

            {tab === 'timing' && (
              <>
                <Section title="Busiest times" note={`Paid orders by weekday and hour, in ${tz.replace(/_/g, ' ')} time.`}>
                  {busy ? <Text style={st.insight}>Most orders: <Text style={st.strong}>{busy.weekday} {busy.hour}</Text></Text> : <Text style={st.note}>No orders in this period.</Text>}
                  <Heatmap grid={heatmapGrid(r.heatmap)} />
                </Section>
                <Section title="Attendance" note="For events and bookings that have already taken place in this period.">
                  <Meter label="Tickets scanned at the door" part={r.attendance.tickets.scanned} whole={r.attendance.tickets.issued} partLabel="scanned" wholeLabel="tickets" />
                  <Meter label="Drinks and items collected" part={r.attendance.products.collected} whole={r.attendance.products.issued} partLabel="collected" wholeLabel="paid for" />
                  <Meter label="Event table seats checked in" part={r.attendance.eventTables.checkedInSeats} whole={r.attendance.eventTables.seats} partLabel="checked in" wholeLabel="seats booked" />
                </Section>
                <Section title="Venue table bookings">
                  <View style={st.tiles}>
                    <StatTile label="Bookings" value={count(r.attendance.venueTables.bookings)} />
                    <StatTile label="Checked in" value={count(r.attendance.venueTables.checkedIn)} />
                    <StatTile label="No-shows" value={count(r.attendance.venueTables.noShows)} hint={ratio(r.attendance.venueTables.noShows, r.attendance.venueTables.confirmed) != null ? `${ratio(r.attendance.venueTables.noShows, r.attendance.venueTables.confirmed)}% of confirmed` : undefined} />
                    <StatTile label="Average party" value={r.attendance.venueTables.averageParty != null ? String(r.attendance.venueTables.averageParty) : '—'} hint={`${count(r.attendance.venueTables.cancelled)} cancelled or declined`} />
                  </View>
                </Section>
              </>
            )}

            {tab === 'money' && (
              <>
                {r.money.length === 0 && <View style={st.card}><Text style={st.note}>No sales in this period.</Text></View>}
                {currenciesBySales(r.money).map(code => {
                  const row = r.money.find(x => x.currency === code)!;
                  return (
                    <Section key={code} title={`Money in ${code}`} note="Your earnings are what is credited to your wallet: sales minus the 4% platform fee.">
                      {[
                        ['Sales (what guests paid)', money(row.gross, code)],
                        ['Platform fees', `− ${money(row.fees, code)}`],
                        [`Refunded (${count(row.refundCount)} order${row.refundCount === 1 ? '' : 's'})`, `− ${money(row.refunds, code)}`],
                        ['Your earnings', money(row.net, code)],
                        ['Discount codes used', money(row.discounts, code)],
                      ].map(([label, value], i) => (
                        <View key={label} style={[st.moneyRow, i === 3 && st.moneyTotal]}>
                          <Text style={i === 3 ? st.strong : st.moneyLabel}>{label}</Text>
                          <Text style={i === 3 ? st.strong : st.moneyValue}>{value}</Text>
                        </View>
                      ))}
                      <Text style={st.note}>{count(row.orders)} orders · {count(row.itemsSold)} items · previous period {money(row.previousGross, code)}</Text>
                    </Section>
                  );
                })}
                <TouchableOpacity accessibilityRole="button" style={[st.button, exporting && { opacity: 0.5 }]} disabled={exporting} onPress={runExport}>
                  <Text style={st.buttonText}>{exporting ? 'Preparing…' : 'Export sales (CSV)'}</Text>
                </TouchableOpacity>
                <Text style={[st.note, { textAlign: 'center' }]}>One row per item sold, with fees and your earnings, for your accountant.</Text>
              </>
            )}
            <Text style={[st.note, { textAlign: 'center', marginTop: 18 }]}>Updated {new Date(r.generatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · pull down to refresh</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d0d12' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: Platform.OS === 'ios' ? 54 : 16, paddingBottom: 8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  content: { padding: 16, paddingBottom: 60, maxWidth: 760, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 20, backgroundColor: '#23232c' },
  chipSmall: { paddingVertical: 6, paddingHorizontal: 12 },
  chipOn: { backgroundColor: '#ed365b' },
  chipText: { color: '#fff', fontWeight: '600' },
  tabs: { gap: 6, paddingVertical: 4, marginBottom: 4 },
  tab: { paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: '#ed365b' },
  tabText: { color: C.muted, fontWeight: '700' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  card: { backgroundColor: C.surface, borderRadius: 12, padding: 16, marginTop: 12, borderWidth: 1, borderColor: C.line },
  sectionTitle: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 4 },
  note: { color: C.muted, fontSize: 13, lineHeight: 18, marginTop: 4 },
  insight: { color: '#ddd', marginTop: 8, lineHeight: 20 },
  strong: { color: '#fff', fontWeight: '700' },
  eventRow: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.line, marginTop: 8 },
  moneyRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line },
  moneyTotal: { borderBottomWidth: 0, borderTopWidth: 2, borderTopColor: '#555' },
  moneyLabel: { color: '#ddd' },
  moneyValue: { color: '#fff', fontVariant: ['tabular-nums'] },
  button: { backgroundColor: '#ed365b', padding: 15, borderRadius: 10, marginTop: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
});
