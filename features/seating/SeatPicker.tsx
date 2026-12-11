// Buyers choose seats (or places in standing areas) on the event's seating plan.
import React from 'react';
import { ActivityIndicator, Modal, Pressable, SafeAreaView, Text, View } from 'react-native';
import { markedPrice, currencyDigits } from '@/utils/commerce-rules';
import { colors } from '@/features/tables/ui';
import { pictureUrl, takenSeats, type EventSeatSection, type EventSeating } from './api';
import { SeatGrid } from './SeatGrid';
import { SeatingMapView } from './SeatingMapView';
import { seatLabel, toggleSeat } from './seats';

const MAX_PER_SECTION = 20;

export function SeatPicker({ eventId, seating, picks, onPicksChange, counts, onCountChange, disabled, conflict }: {
  eventId: string;
  seating: NonNullable<EventSeating>;
  picks: Record<string, string[]>;
  onPicksChange: (productId: string, seats: string[]) => void;
  counts: Record<string, number>;
  onCountChange: (productId: string, count: number) => void;
  disabled?: boolean;
  /** Seats checkout said were just taken; shown in red. */
  conflict?: string[];
}) {
  const [open, setOpen] = React.useState<EventSeatSection | null>(null);
  const [taken, setTaken] = React.useState<string[] | null>(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (!open || open.kind !== 'seated') return;
    let active = true;
    setTaken(null); setError('');
    takenSeats(eventId, open.id).then(t => { if (active) setTaken([...t, ...(conflict ?? [])]); })
      .catch(() => { if (active) { setTaken([]); setError('Could not load which seats are taken. Pull down to refresh.'); } });
    return () => { active = false; };
  }, [open, eventId, conflict]);

  const price = (s: EventSeatSection) => `${markedPrice(s.price, s.currency).toFixed(currencyDigits(s.currency))} ${s.currency}`;
  const sections = seating.sections.map(s => ({
    ...s, caption: price(s), dimmed: !s.onSale, soldOut: !s.onSale || s.available <= 0,
    picked: (picks[s.productId]?.length || counts[s.productId] || 0),
  }));
  const chosen = seating.sections.flatMap(s => (picks[s.productId] ?? []).map(k => ({ s, k })));

  return <View>
    <Text style={{ color: '#ccc', marginBottom: 10 }}>
      {seating.map.venueName}{seating.map.city ? `, ${seating.map.city}` : ''} · {seating.map.name}. Tap a section to choose your seats. Prices include the 4% platform fee.
    </Text>
    <SeatingMapView imageUrl={pictureUrl(seating.map.imagePath)} sections={sections}
      onPressSection={disabled ? undefined : s => setOpen(seating.sections.find(x => x.key === s.key) ?? null)} />
    <View style={{ marginTop: 12, gap: 8 }}>
      {seating.sections.filter(s => s.onSale).map(s => <Pressable key={s.id} disabled={disabled || s.available <= 0} onPress={() => setOpen(s)}
        accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#333' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>{s.name} <Text style={{ color: '#888', fontWeight: '400' }}>({s.key})</Text></Text>
          <Text style={{ color: '#aaa', fontSize: 12 }}>{s.kind === 'seated' ? 'Choose your seats' : 'Standing'} · {s.available > 0 ? `${s.available} left` : 'Sold out'}</Text>
        </View>
        <Text style={{ color: '#fff' }}>{price(s)}</Text>
      </Pressable>)}
    </View>
    {chosen.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
      {chosen.map(({ s, k }) => <Pressable key={k} disabled={disabled} onPress={() => onPicksChange(s.productId, (picks[s.productId] ?? []).filter(x => x !== k))}
        accessibilityRole="button" accessibilityLabel={`Remove ${s.name} ${seatLabel(k)}`}
        style={{ backgroundColor: conflict?.includes(k) ? '#ff5a5a' : '#2A2A36', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Text style={{ color: '#fff', fontSize: 12 }}>{s.key} · {seatLabel(k)}  ✕</Text>
      </Pressable>)}
    </View>}

    <Modal visible={!!open} animationType="slide" onRequestClose={() => setOpen(null)}>
      {open && <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ padding: 16, flex: 1 }}>
          <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>{open.name}</Text>
          <Text style={{ color: colors.muted, marginBottom: 14 }}>{price(open)} each · {open.available} left · up to {MAX_PER_SECTION} per order</Text>
          {open.kind === 'seated'
            ? (taken === null ? <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} /> : <>
                {!!error && <Text style={{ color: '#ff9a9a', marginBottom: 8 }}>{error}</Text>}
                <SeatGrid section={open} taken={taken} selected={picks[open.productId] ?? []}
                  onToggle={k => onPicksChange(open.productId, toggleSeat(picks[open.productId] ?? [], k, Math.min(MAX_PER_SECTION, open.available + (picks[open.productId]?.length ?? 0))))} />
              </>)
            : <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28, marginTop: 30 }}>
                <Pressable accessibilityRole="button" accessibilityLabel="One fewer" onPress={() => onCountChange(open.productId, Math.max(0, (counts[open.productId] || 0) - 1))}><Text style={{ color: '#fff', fontSize: 36 }}>−</Text></Pressable>
                <Text style={{ color: '#fff', fontSize: 28 }}>{counts[open.productId] || 0}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="One more" onPress={() => onCountChange(open.productId, Math.min(MAX_PER_SECTION, open.available, (counts[open.productId] || 0) + 1))}><Text style={{ color: '#fff', fontSize: 36 }}>+</Text></Pressable>
              </View>}
        </View>
        <View style={{ padding: 16, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text style={{ color: '#fff', marginBottom: 10 }}>
            {open.kind === 'seated' ? `${picks[open.productId]?.length ?? 0} seat(s) selected` : `${counts[open.productId] || 0} place(s)`}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => setOpen(null)} style={{ backgroundColor: colors.accent, borderRadius: 12, padding: 14, alignItems: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800' }}>Done</Text>
          </Pressable>
        </View>
      </SafeAreaView>}
    </Modal>
  </View>;
}
