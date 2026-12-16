// A date picked from a calendar plus a time picked from chips; no typing. Value is an ISO string or ''.
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import BookingDateInput from './BookingDateInput';
import { Chip, s } from './ui';

const TIMES = Array.from({ length: 48 }, (_, i) => ({ h: Math.floor(i / 2), m: (i % 2) * 30 }));

export default function DateTimeField({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const current = value && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
  const set = (day: Date, h: number, m: number) => onChange(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).toISOString());
  const scroller = React.useRef<ScrollView>(null);
  const selectedIndex = current ? current.getHours() * 2 + (current.getMinutes() >= 30 ? 1 : 0) : 36;
  return <View>
    <BookingDateInput label={label} value={current ?? undefined} minimumDate={current && current < new Date() ? current : new Date()}
      onChange={d => set(d, current?.getHours() ?? 18, current ? (current.getMinutes() >= 30 ? 30 : 0) : 0)} />
    {current && <>
      <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}
        onContentSizeChange={() => scroller.current?.scrollTo({ x: Math.max(0, selectedIndex * 72 - 100), animated: false })}>
        {TIMES.map(t => <Chip key={`${t.h}:${t.m}`} label={`${String(t.h).padStart(2, '0')}:${String(t.m).padStart(2, '0')}`}
          selected={current.getHours() === t.h && (current.getMinutes() >= 30 ? 30 : 0) === t.m} onPress={() => set(current, t.h, t.m)} />)}
      </ScrollView>
      <Pressable accessibilityRole="button" onPress={() => onChange('')} hitSlop={8}><Text style={[s.muted, { textDecorationLine: 'underline' }]}>Clear {label.toLowerCase()}</Text></Pressable>
    </>}
  </View>;
}
