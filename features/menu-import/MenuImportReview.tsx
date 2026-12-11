// Review what was read from the menu photos: fix names and prices, choose sections
// and types, untick anything that shouldn't be sold, then save.
import React from 'react';
import { Switch, Text, TextInput, TouchableOpacity, View, StyleSheet } from 'react-native';
import { importProblem, type ImportRow, type MenuKind } from '@/utils/menu-import';

const KINDS: { id: MenuKind; label: string }[] = [{ id: 'drink', label: 'Drink' }, { id: 'food', label: 'Food' }, { id: 'merchandise', label: 'Merch' }];

export default function MenuImportReview({ rows, onChange, currency, detectedCurrency, notes, saving, onSave, onCancel }: {
  rows: ImportRow[]; onChange: (rows: ImportRow[]) => void; currency: string; detectedCurrency: string | null; notes: string | null;
  saving: boolean; onSave: () => void; onCancel: () => void;
}) {
  const update = (key: string, patch: Partial<ImportRow>) => onChange(rows.map(row => (row.key === key ? { ...row, ...patch } : row)));
  const chosen = rows.filter(row => row.include);
  const problem = importProblem(rows);
  const counts = { add: chosen.filter(r => r.action === 'add').length, update: chosen.filter(r => r.action !== 'add').length };
  const allOn = rows.every(row => row.include);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Check your menu</Text>
      <Text style={styles.muted}>We read {rows.length} item{rows.length === 1 ? '' : 's'} from your photos. Fix anything that's wrong, untick what you don't sell, then save. You can change everything later.</Text>
      {!!detectedCurrency && detectedCurrency !== currency && (
        <Text style={[styles.muted, styles.warn]}>Your menu shows prices in {detectedCurrency}, but your account sells in {currency}. Prices will be saved in {currency}; check them before saving.</Text>
      )}
      {!!notes && <Text style={[styles.muted, styles.warn]}>Note: {notes}</Text>}
      <TouchableOpacity accessibilityRole="button" onPress={() => onChange(rows.map(row => ({ ...row, include: !allOn })))} style={{ marginTop: 12 }}>
        <Text style={styles.link}>{allOn ? 'Untick all' : 'Tick all'}</Text>
      </TouchableOpacity>

      {rows.map(row => {
        const priceMissing = row.include && !(Number(row.price.replace(',', '.')) > 0);
        return (
          <View key={row.key} style={[styles.row, !row.include && { opacity: 0.55 }]}>
            <View style={styles.rowHead}>
              <Switch accessibilityLabel={`Include ${row.name}`} value={row.include} onValueChange={include => update(row.key, { include })} />
              <Text style={[styles.badge, row.action === 'add' ? styles.badgeNew : styles.badgeUpdate]}>
                {row.action === 'add' ? 'New' : row.action === 'update' ? 'Update' : 'Already on menu'}
              </Text>
            </View>
            <TextInput accessibilityLabel="Item name" value={row.name} onChangeText={name => update(row.key, { name })} maxLength={80} style={styles.input} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.small}>Price ({currency})</Text>
                <TextInput accessibilityLabel={`Price for ${row.name}`} value={row.price} onChangeText={price => update(row.key, { price })} keyboardType="decimal-pad"
                  placeholder="Add price" placeholderTextColor="#c55" style={[styles.input, priceMissing && { borderColor: '#ff6b6b', borderWidth: 2 }]} />
              </View>
              <View style={{ flex: 1.3 }}>
                <Text style={styles.small}>Section</Text>
                <TextInput accessibilityLabel={`Section for ${row.name}`} value={row.section} onChangeText={section => update(row.key, { section })} maxLength={60}
                  placeholder="e.g. Cocktails" placeholderTextColor="#888" style={styles.input} />
              </View>
            </View>
            {row.previousPrice != null && row.action === 'update' && Number(row.price) !== row.previousPrice && (
              <Text style={styles.small}>Currently {row.previousPrice} {currency}</Text>
            )}
            <TextInput accessibilityLabel={`Description for ${row.name}`} value={row.description} onChangeText={description => update(row.key, { description })} maxLength={300}
              placeholder="Description (optional)" placeholderTextColor="#888" style={styles.input} />
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
              {KINDS.map(kind => (
                <TouchableOpacity key={kind.id} accessibilityRole="radio" accessibilityState={{ checked: row.type === kind.id }} onPress={() => update(row.key, { type: kind.id })}
                  style={[styles.chip, row.type === kind.id && styles.chipOn]}>
                  <Text style={{ color: '#fff', fontSize: 13 }}>{kind.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        );
      })}

      {!!problem && chosen.length > 0 && <Text accessibilityRole="alert" style={[styles.muted, { color: '#ff9a9a', marginTop: 12 }]}>{problem}</Text>}
      <TouchableOpacity accessibilityRole="button" disabled={!!problem || saving} onPress={onSave} style={[styles.button, (!!problem || saving) && { opacity: 0.5 }]}>
        <Text style={styles.buttonText}>
          {saving ? 'Saving…' : `Save ${chosen.length} item${chosen.length === 1 ? '' : 's'}${counts.update ? ` (${counts.add} new, ${counts.update} updated)` : ''}`}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={onCancel} style={styles.secondary}><Text style={{ color: '#fff', fontWeight: '600' }}>Discard</Text></TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#181820', borderRadius: 12, padding: 16, marginTop: 14, borderWidth: 1, borderColor: '#ed365b' },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  muted: { color: '#a9a9b8', marginTop: 6, lineHeight: 20 },
  warn: { color: '#ffd27a' },
  link: { color: '#aaa3ff', fontWeight: '600' },
  row: { borderTopWidth: 1, borderTopColor: '#2c2c38', paddingTop: 12, marginTop: 12 },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden', color: '#fff' },
  badgeNew: { backgroundColor: '#2f7d4f' },
  badgeUpdate: { backgroundColor: '#5b4fb0' },
  small: { color: '#a9a9b8', fontSize: 12, marginTop: 8 },
  input: { backgroundColor: '#fff', color: '#000', paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8, marginTop: 6 },
  chip: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16, backgroundColor: '#292934' },
  chipOn: { backgroundColor: '#ed365b' },
  button: { backgroundColor: '#ed365b', padding: 15, borderRadius: 10, marginTop: 18, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
  secondary: { borderWidth: 1, borderColor: '#34343f', padding: 13, borderRadius: 10, marginTop: 10, alignItems: 'center' },
});
