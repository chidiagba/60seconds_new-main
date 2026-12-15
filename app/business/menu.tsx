// A business's permanent menu: products not tied to an event, sold from its QR page.
// Items can be imported from photos of the printed menu, then edited, hidden,
// reordered or deleted at any time.
import React from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { markedPrice } from '@/utils/commerce-rules';
import { formatMoney } from '@/utils/business-storefront';
import { planMenuImport, priceOf, type ImportRow, type MenuKind } from '@/utils/menu-import';
import { pickMenuPhotos, scanMenuPhotos } from '@/features/menu-import/scan';
import MenuImportReview from '@/features/menu-import/MenuImportReview';
import { resolveCurrencyFromCountry } from '@/utils/country-currency';

type MenuItem = {
  id: string; name: string; description: string | null; price: number; currency: string | null; type: MenuKind;
  available_quantity: number; sold_quantity: number | null; is_active: boolean; menu_section: string | null; menu_position: number | null;
};
type Draft = { id?: string; name: string; description: string; price: string; type: MenuKind; quantity: string; section: string };
const EMPTY: Draft = { name: '', description: '', price: '', type: 'drink', quantity: '100', section: '' };
const TYPES: { id: MenuKind; label: string }[] = [{ id: 'drink', label: 'Drink' }, { id: 'food', label: 'Food' }, { id: 'merchandise', label: 'Merchandise' }];
const TYPE_LABEL: Record<string, string> = { drink: 'Drink', food: 'Food', merchandise: 'Merchandise' };
const DEFAULT_STOCK = 100;

export default function BusinessMenuScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const [currency, setCurrency] = React.useState('USD');
  const [items, setItems] = React.useState<MenuItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [scanning, setScanning] = React.useState(false);
  const [review, setReview] = React.useState<{ rows: ImportRow[]; currency: string | null; notes: string | null } | null>(null);

  const load = React.useCallback(async () => {
    if (!user) return;
    setLoading(true);
    // The checkout prices menu items in the profile's currency, so the editor uses the same one.
    const { data: owner } = await supabase.from('profiles').select('currency,country_code,country').eq('id', user.id).maybeSingle();
    // The profile currency comes from the country chosen at sign-up; the country is the fallback.
    setCurrency(String(owner?.currency || '').trim().toUpperCase()
      || resolveCurrencyFromCountry({ countryCode: owner?.country_code, country: owner?.country, fallbackCurrency: 'USD' }));
    const { data, error } = await supabase.from('products')
      .select('id,name,description,price,currency,type,available_quantity,sold_quantity,is_active,menu_section,menu_position')
      .eq('business_id', user.id).is('event_id', null)
      .order('menu_position', { ascending: true, nullsFirst: false }).order('menu_section', { ascending: true, nullsFirst: false }).order('name');
    if (error) Alert.alert('Could not load your menu', error.message);
    setItems((data || []) as MenuItem[]);
    setLoading(false);
  }, [user]);
  React.useEffect(() => { void load(); }, [load]);

  if (!user || !profile) return <View style={styles.center}><ActivityIndicator color="#fff" /></View>;
  if (profile.user_type !== 'business') return <View style={styles.center}><Text style={styles.muted}>Menus are available for business accounts.</Text></View>;
  const nextPosition = () => items.reduce((max, item) => Math.max(max, item.menu_position ?? 0), 0) + 1;

  // ---- Import from photos ------------------------------------------------------
  const importPhotos = async (source: 'camera' | 'library') => {
    try {
      const photos = await pickMenuPhotos(source);
      if (!photos.length) return;
      setScanning(true); setDraft(null);
      const menu = await scanMenuPhotos(photos);
      setReview({ rows: planMenuImport(menu.items, items.map(i => ({ ...i, price: Number(i.price) }))), currency: menu.currency, notes: menu.notes });
    } catch (e) {
      Alert.alert('Menu import', e instanceof Error ? e.message : 'The menu could not be read. Please try again.');
    } finally {
      setScanning(false);
    }
  };
  const chooseSource = () => {
    if (Platform.OS === 'web') { void importPhotos('library'); return; }
    Alert.alert('Import your menu', 'Photograph each page of your printed menu, or choose up to 5 photos.', [
      { text: 'Take a photo', onPress: () => void importPhotos('camera') },
      { text: 'Choose photos', onPress: () => void importPhotos('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const saveImport = async () => {
    if (!review) return;
    setSaving(true);
    try {
      const chosen = review.rows.filter(row => row.include);
      let position = nextPosition();
      const inserts = chosen.filter(row => row.action === 'add').map(row => ({
        business_id: user.id, event_id: null, currency, is_active: true, sold_quantity: 0, available_quantity: DEFAULT_STOCK,
        name: row.name.trim(), description: row.description.trim() || null, price: priceOf(row), type: row.type,
        menu_section: row.section.trim() || null, menu_position: position++,
      }));
      if (inserts.length) {
        const { error } = await supabase.from('products').insert(inserts);
        if (error) throw error;
      }
      for (const row of chosen.filter(r => r.action !== 'add' && r.existingId)) {
        const { error } = await supabase.from('products').update({
          name: row.name.trim(), description: row.description.trim() || null, price: priceOf(row), type: row.type, menu_section: row.section.trim() || null,
        }).eq('id', row.existingId!).eq('business_id', user.id);
        if (error) throw error;
      }
      setReview(null);
      await load();
      Alert.alert('Menu saved', `${chosen.length} item${chosen.length === 1 ? '' : 's'} saved. New items start with ${DEFAULT_STOCK} in stock; adjust them below if needed.`);
    } catch (e) {
      Alert.alert('Could not save the menu', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  // ---- Single item edit --------------------------------------------------------
  const save = async () => {
    if (!draft) return;
    const price = Number(draft.price.replace(',', '.'));
    const quantity = Number.parseInt(draft.quantity, 10);
    if (!draft.name.trim()) return Alert.alert('Menu item', 'Enter a name.');
    if (!Number.isFinite(price) || price <= 0) return Alert.alert('Menu item', 'Enter a price above zero.');
    if (!Number.isInteger(quantity) || quantity < 0) return Alert.alert('Menu item', 'Enter how many you have available (0 or more).');
    setSaving(true);
    const fields = { name: draft.name.trim(), description: draft.description.trim() || null, price, type: draft.type, available_quantity: quantity, menu_section: draft.section.trim() || null };
    const { error } = draft.id
      ? await supabase.from('products').update(fields).eq('id', draft.id).eq('business_id', user.id)
      : await supabase.from('products').insert({ ...fields, business_id: user.id, event_id: null, currency, is_active: true, sold_quantity: 0, menu_position: nextPosition() });
    setSaving(false);
    if (error) return Alert.alert('Could not save', error.message);
    setDraft(null);
    void load();
  };

  const toggle = async (item: MenuItem) => {
    const { error } = await supabase.from('products').update({ is_active: !item.is_active }).eq('id', item.id).eq('business_id', user.id);
    if (error) Alert.alert('Could not update', error.message); else void load();
  };

  /** Swaps an item with its neighbour; positions are renumbered so the order is always explicit. */
  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const ordered = [...items];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    setItems(ordered);
    const changes = ordered.map((item, i) => ({ id: item.id, position: i + 1 })).filter((c, i) => ordered[i].menu_position !== c.position);
    for (const change of changes) {
      const { error } = await supabase.from('products').update({ menu_position: change.position }).eq('id', change.id).eq('business_id', user.id);
      if (error) { Alert.alert('Could not reorder', error.message); break; }
    }
    void load();
  };

  const remove = (item: MenuItem) => {
    const run = async () => {
      const { error } = await supabase.from('products').delete().eq('id', item.id).eq('business_id', user.id);
      if (error) Alert.alert('Could not delete', `${error.message}\n\nYou can hide the item instead.`); else void load();
    };
    if (Platform.OS === 'web') { if (window.confirm(`Delete ${item.name}?`)) void run(); return; }
    Alert.alert('Delete item?', `${item.name} will be removed from your menu. Past orders are kept.`, [
      { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run() },
    ]);
  };

  const sections = [...new Set(items.map(item => item.menu_section).filter(Boolean))] as string[];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#0d0d12' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: 'Menu' }} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <Text style={styles.muted}>
          Items here are always on sale from your QR page, separate from event tickets. Prices are in {currency}; guests pay a 4% service fee on top.
        </Text>
        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/business/qr' as any)}><Text style={styles.secondaryText}>Show my QR code</Text></TouchableOpacity>

        {review ? (
          <MenuImportReview rows={review.rows} onChange={rows => setReview({ ...review, rows })} currency={currency} detectedCurrency={review.currency}
            notes={review.notes} saving={saving} onSave={saveImport} onCancel={() => setReview(null)} />
        ) : scanning ? (
          <View style={[styles.card, { alignItems: 'center' }]}>
            <ActivityIndicator color="#fff" />
            <Text style={[styles.muted, { textAlign: 'center' }]}>Reading your menu… this can take up to a minute for long menus.</Text>
          </View>
        ) : draft ? (
          <View style={styles.card}>
            <Text style={styles.title}>{draft.id ? 'Edit item' : 'New item'}</Text>
            <Text style={styles.label}>Name</Text>
            <TextInput accessibilityLabel="Item name" style={styles.input} value={draft.name} onChangeText={name => setDraft({ ...draft, name })} maxLength={80} placeholder="Mojito" placeholderTextColor="#888" />
            <Text style={styles.label}>Description (optional)</Text>
            <TextInput accessibilityLabel="Item description" style={[styles.input, { minHeight: 60 }]} multiline value={draft.description} onChangeText={description => setDraft({ ...draft, description })} maxLength={300} />
            <Text style={styles.label}>Type</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {TYPES.map(t => (
                <TouchableOpacity key={t.id} accessibilityRole="radio" accessibilityState={{ checked: draft.type === t.id }} onPress={() => setDraft({ ...draft, type: t.id })}
                  style={[styles.chip, draft.type === t.id && styles.chipOn]}><Text style={{ color: '#fff' }}>{t.label}</Text></TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>Section (optional)</Text>
            <TextInput accessibilityLabel="Menu section" style={styles.input} value={draft.section} onChangeText={section => setDraft({ ...draft, section })} maxLength={60} placeholder="Cocktails" placeholderTextColor="#888" />
            {sections.length > 0 && (
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                {sections.map(section => (
                  <TouchableOpacity key={section} onPress={() => setDraft({ ...draft, section })} style={[styles.chip, { paddingVertical: 6 }]}><Text style={{ color: '#fff', fontSize: 13 }}>{section}</Text></TouchableOpacity>
                ))}
              </View>
            )}
            <Text style={styles.label}>Price ({currency})</Text>
            <TextInput accessibilityLabel="Price" style={styles.input} keyboardType="decimal-pad" value={draft.price} onChangeText={price => setDraft({ ...draft, price })} placeholder="0.00" placeholderTextColor="#888" />
            {Number(draft.price) > 0 && <Text style={styles.muted}>Guests pay {formatMoney(markedPrice(Number(draft.price), currency), currency)}</Text>}
            <Text style={styles.label}>Available</Text>
            <TextInput accessibilityLabel="Quantity available" style={styles.input} keyboardType="number-pad" value={draft.quantity} onChangeText={quantity => setDraft({ ...draft, quantity })} />
            <Text style={styles.muted}>Goes down with every sale. The item disappears from your page at 0.</Text>
            <TouchableOpacity style={styles.button} disabled={saving} onPress={save}><Text style={styles.buttonText}>{saving ? 'Saving…' : 'Save item'}</Text></TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={() => setDraft(null)}><Text style={styles.secondaryText}>Cancel</Text></TouchableOpacity>
          </View>
        ) : (
          <>
            {Platform.OS !== 'web' && <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={chooseSource}>
              <Text style={styles.buttonText}>📷  Import from menu photos</Text>
            </TouchableOpacity>}
            <Text style={[styles.muted, { textAlign: 'center' }]}>{Platform.OS === 'web' ? 'Use the Android or iOS app to import menu photos, or add items below.' : 'We read the items and prices on your device; you check them before anything is saved.'}</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => setDraft(EMPTY)}><Text style={styles.secondaryText}>+ Add an item by hand</Text></TouchableOpacity>
          </>
        )}

        {loading ? <ActivityIndicator color="#fff" style={{ marginTop: 24 }} /> : !items.length ? (
          !review && <Text style={[styles.muted, { marginTop: 24 }]}>Your menu is empty. Import it from photos or add items by hand to sell them from your QR page.</Text>
        ) : items.map((item, index) => {
          const newSection = (item.menu_section || '') !== (items[index - 1]?.menu_section || '') || index === 0;
          return (
            <View key={item.id}>
              {newSection && !!item.menu_section && <Text style={styles.section}>{item.menu_section}</Text>}
              <View style={[styles.card, !item.is_active && { opacity: 0.6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.title}>{item.name}</Text>
                    <Text style={styles.muted}>{TYPE_LABEL[item.type] || 'Item'} · {formatMoney(Number(item.price), (item.currency || currency).toUpperCase())} · {item.available_quantity} left · {item.sold_quantity || 0} sold</Text>
                  </View>
                  <Switch accessibilityLabel={`Show ${item.name} on my page`} value={item.is_active} onValueChange={() => void toggle(item)} />
                </View>
                <View style={{ flexDirection: 'row', gap: 18, marginTop: 10, alignItems: 'center' }}>
                  <Text accessibilityRole="button" style={styles.link} onPress={() => setDraft({ id: item.id, name: item.name, description: item.description || '', price: String(item.price), type: item.type, quantity: String(item.available_quantity), section: item.menu_section || '' })}>Edit</Text>
                  <Text accessibilityRole="button" style={[styles.link, { color: '#ff9a9a' }]} onPress={() => remove(item)}>Delete</Text>
                  <View style={{ flex: 1 }} />
                  <Text accessibilityRole="button" accessibilityLabel={`Move ${item.name} up`} style={[styles.link, index === 0 && { opacity: 0.3 }]} onPress={() => void move(index, -1)}>↑</Text>
                  <Text accessibilityRole="button" accessibilityLabel={`Move ${item.name} down`} style={[styles.link, index === items.length - 1 && { opacity: 0.3 }]} onPress={() => void move(index, 1)}>↓</Text>
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0d0d12', alignItems: 'center', justifyContent: 'center', padding: 24 },
  muted: { color: '#a9a9b8', marginTop: 4, lineHeight: 20 },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  section: { color: '#fff', fontSize: 15, fontWeight: '800', marginTop: 24, textTransform: 'uppercase', letterSpacing: 1 },
  label: { color: '#fff', fontWeight: '600', marginTop: 14 },
  input: { backgroundColor: '#fff', color: '#000', padding: 12, borderRadius: 8, marginTop: 6 },
  card: { backgroundColor: '#181820', borderRadius: 12, padding: 16, marginTop: 14, borderWidth: 1, borderColor: '#2c2c38' },
  chip: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#292934', marginTop: 6 },
  chipOn: { backgroundColor: '#ed365b' },
  button: { backgroundColor: '#ed365b', padding: 15, borderRadius: 10, marginTop: 18, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
  secondary: { borderWidth: 1, borderColor: '#34343f', padding: 13, borderRadius: 10, marginTop: 10, alignItems: 'center' },
  secondaryText: { color: '#fff', fontWeight: '600' },
  link: { color: '#aaa3ff', fontWeight: '600', fontSize: 15 },
});
