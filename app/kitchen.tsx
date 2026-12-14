// Kitchen or bar screen, opened from a private link (the token is after "#", so it never reaches
// server logs). Shows items to prepare per table, live; tap to mark preparing, ready, served.
import React from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { colors } from '@/features/storefront/ui';
import { kitchenBoard, kitchenSetStatus, type KitchenBoard, type KitchenItem } from '@/features/dine/api';

const NEXT: Record<string, ['preparing' | 'ready' | 'served', string]> = {
  ordered: ['preparing', 'Start'], preparing: ['ready', 'Ready'], ready: ['served', 'Served'],
};
const TINT: Record<string, string> = { ordered: '#ffb020', preparing: '#28c5f6', ready: '#3ddc84' };

export default function KitchenScreen() {
  const { k } = useLocalSearchParams<{ k?: string }>();
  const token = (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '') || String(k || '');
  const [board, setBoard] = React.useState<KitchenBoard | null>(null);
  const [error, setError] = React.useState('');
  const [updated, setUpdated] = React.useState<Date | null>(null);

  const load = React.useCallback(async () => {
    if (!/^[0-9a-f]{64}$/.test(token)) { setError('This screen link is not complete. Open the full link from the 60seconds app.'); return; }
    try { setBoard(await kitchenBoard(token)); setError(''); setUpdated(new Date()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load orders.'); }
  }, [token]);
  React.useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 4000);
    return () => clearInterval(timer);
  }, [load]);

  const advance = async (item: KitchenItem) => {
    const next = NEXT[item.status];
    if (!next) return;
    try { setBoard(await kitchenSetStatus(token, item.id, next[0])); } catch (e) { setError(e instanceof Error ? e.message : 'Could not update.'); }
  };

  const byTable = new Map<string, KitchenItem[]>();
  for (const i of board?.items ?? []) byTable.set(i.table, [...(byTable.get(i.table) ?? []), i]);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
        <Text accessibilityRole="header" style={{ color: '#fff', fontSize: 28, fontWeight: '800' }}>{board ? `${board.business} · ${board.label}` : 'Orders'}</Text>
        {updated && <Text style={{ color: colors.muted }}>Updated {updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</Text>}
      </View>
      {!!error && <Text accessibilityRole="alert" style={{ color: colors.bad, fontSize: 18, marginBottom: 12 }}>{error}</Text>}
      {board && !board.items.length && <Text style={{ color: colors.muted, fontSize: 20, marginTop: 40, textAlign: 'center' }}>Nothing to prepare right now.</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {[...byTable.entries()].map(([table, items]) => <View key={table} style={{ backgroundColor: colors.card, borderRadius: 14, padding: 14, width: 320, borderWidth: 1, borderColor: colors.line }}>
          <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>{table}</Text>
          {!!items[0].guest && <Text style={{ color: colors.muted }}>{items[0].guest}</Text>}
          {items.map(i => {
            const next = NEXT[i.status];
            const minutes = Math.max(0, Math.round((Date.now() - Date.parse(i.createdAt)) / 60000));
            return <View key={i.id} style={{ marginTop: 12, borderLeftWidth: 5, borderLeftColor: TINT[i.status] ?? colors.line, paddingLeft: 10 }}>
              <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700' }}>{i.quantity} × {i.name}</Text>
              {!!i.note && <Text style={{ color: '#ffd27a', fontSize: 16 }}>“{i.note}”</Text>}
              <Text style={{ color: colors.muted }}>Order {i.round} · {minutes} min ago · {i.status}</Text>
              {next && <Pressable accessibilityRole="button" accessibilityLabel={`${next[1]}: ${i.quantity} ${i.name}, ${table}`} onPress={() => void advance(i)}
                style={{ backgroundColor: TINT[next[0]] ?? colors.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 8 }}>
                <Text style={{ color: '#0d0d12', fontWeight: '800', fontSize: 18 }}>{next[1]}</Text>
              </Pressable>}
            </View>;
          })}
        </View>)}
      </View>
    </ScrollView>
  );
}
