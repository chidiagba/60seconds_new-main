// Rows of seats of one section. Buyers pick seats; organisers editing a draft remove seats that do not exist.
import React from 'react';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { colors } from '@/features/tables/ui';
import { seatLabel, seatRows, seatKey, rowLabel, type SeatSection } from './seats';

const SEAT = 26;

export function SeatGrid({ section, taken = [], selected = [], mode = 'pick', onToggle }: {
  section: SeatSection;
  taken?: string[];
  selected?: string[];
  mode?: 'pick' | 'edit';
  onToggle: (key: string) => void;
}) {
  const takenSet = React.useMemo(() => new Set(taken), [taken]);
  const chosen = React.useMemo(() => new Set(selected), [selected]);
  // In edit mode removed seats stay visible (as gaps you can tap back), so build rows without removals.
  const rows = React.useMemo(() => mode === 'edit'
    ? Array.from({ length: section.rows ?? 0 }, (_, r) => {
        const label = rowLabel(r + 1, section.rowStyle);
        return { label, seats: Array.from({ length: section.seatsPerRow ?? 0 }, (_, n) => seatKey(section.key, label, n + 1)) };
      })
    : seatRows(section), [section, mode]);
  const removed = React.useMemo(() => new Set(section.removedSeats), [section.removedSeats]);

  return <View style={{ flex: 1 }}>
    <View style={{ alignSelf: 'center', paddingHorizontal: 28, paddingVertical: 6, borderRadius: 6, backgroundColor: '#2A2A36', marginBottom: 10 }}>
      <Text style={{ color: colors.muted, fontSize: 11, letterSpacing: 2 }}>FRONT · STAGE / PITCH</Text>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <FlatList data={rows} keyExtractor={r => r.label} initialNumToRender={20} scrollEnabled={false}
        renderItem={({ item: row }) => <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
          <Text style={{ color: colors.muted, width: 26, fontSize: 11, textAlign: 'right', marginRight: 6 }}>{row.label}</Text>
          {row.seats.map((key, n) => {
            if (!key) return <View key={`${row.label}-${n}`} style={{ width: SEAT, height: SEAT, marginRight: 3 }} />;
            const isTaken = mode === 'pick' && takenSet.has(key);
            const isMine = chosen.has(key);
            const isRemoved = mode === 'edit' && removed.has(key);
            const bg = isRemoved ? 'transparent' : isMine && isTaken ? '#ff5a5a' : isMine ? '#FF3B6B' : isTaken ? '#3a3a46' : '#22c3a6';
            return <Pressable key={key} disabled={isTaken && !isMine} onPress={() => onToggle(key)} hitSlop={2}
              accessibilityRole="button" accessibilityLabel={`${seatLabel(key)}${isTaken ? ', taken' : isMine ? ', selected' : isRemoved ? ', removed' : ''}`}
              accessibilityState={{ selected: isMine, disabled: isTaken && !isMine }}
              style={{ width: SEAT, height: SEAT, marginRight: 3, borderRadius: 7, backgroundColor: bg,
                borderWidth: isRemoved ? 1 : 0, borderColor: '#555', borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 9, color: isTaken && !isMine ? '#888' : '#0E0E12', fontWeight: '700' }}>{isRemoved ? '' : n + 1}</Text>
            </Pressable>;
          })}
        </View>} />
    </ScrollView>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 10 }}>
      {(mode === 'pick'
        ? [['#22c3a6', 'Free'], ['#FF3B6B', 'Your seats'], ['#3a3a46', 'Taken']]
        : [['#22c3a6', 'Seat'], ['transparent', 'Removed (tap to restore)']]).map(([c, l]) =>
        <View key={l} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: c, borderWidth: c === 'transparent' ? 1 : 0, borderColor: '#555', borderStyle: 'dashed' }} />
          <Text style={{ color: colors.muted, fontSize: 12 }}>{l}</Text>
        </View>)}
    </View>
  </View>;
}
