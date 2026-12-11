import React, { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { s, colors } from './ui';

type Props = { onChange: (day: Date) => void; value?: Date; minimumDate?: Date; maximumDate?: Date; disabled?: boolean; label?: string };
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Shared calendar picker for native and web; dates never require typing. */
export default function BookingDateInput({ onChange, value, minimumDate = new Date(), maximumDate, disabled, label = 'Booking date' }: Props) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(midnight(value || minimumDate));
  const min = midnight(minimumDate);
  const max = maximumDate && midnight(maximumDate);
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const locale = Intl.DateTimeFormat().resolvedOptions().locale;
  const Locale = (Intl as any).Locale;
  const localeInfo = Locale ? new Locale(locale) : null;
  const firstWeekday = ((localeInfo?.weekInfo || localeInfo?.getWeekInfo?.())?.firstDay ?? 1) % 7;
  const padding = (first.getDay() - firstWeekday + 7) % 7;
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 1 + (firstWeekday + i) % 7).toLocaleDateString(locale, { weekday: 'short' }));
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const move = (offset: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));
  return <>
    <Text style={s.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Choose ${label.toLowerCase()}`} disabled={disabled} style={s.input} onPress={() => { setMonth(midnight(value || minimumDate)); setOpen(true); }}>
      <Text style={s.body}>📅 {value ? value.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : 'Choose a date'}</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 24 }}>
        <View accessibilityViewIsModal style={{ backgroundColor: colors.bg, borderRadius: 24, padding: 20, width: '100%', maxWidth: 400, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={first <= new Date(min.getFullYear(), min.getMonth(), 1)} onPress={() => move(-1)} style={{ padding: 12 }}><Text style={s.body}>‹</Text></Pressable>
            <Text style={s.h2}>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={!!max && new Date(month.getFullYear(), month.getMonth() + 1, 1) > max} onPress={() => move(1)} style={{ padding: 12 }}><Text style={s.body}>›</Text></Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {weekdays.map(label => <Text key={label} style={[s.muted, { width: '14.2857%', textAlign: 'center', paddingVertical: 10 }]}>{label}</Text>)}
            {Array.from({ length: padding + count }, (_, index) => {
              const number = index - padding + 1;
              if (number < 1) return <View key={index} style={{ width: '14.2857%' }} />;
              const date = new Date(month.getFullYear(), month.getMonth(), number);
              const disabled = date < min || (!!max && date > max);
              const selected = value && midnight(value).getTime() === date.getTime();
              return <Pressable key={index} accessibilityRole="button" accessibilityLabel={date.toDateString()} accessibilityState={{ disabled, selected: !!selected }} disabled={disabled} onPress={() => { onChange(date); setOpen(false); }} style={{ width: '14.2857%', paddingVertical: 13, borderRadius: 12, backgroundColor: selected ? colors.accent : 'transparent', opacity: disabled ? 0.25 : 1 }}><Text style={[s.body, { textAlign: 'center' }]}>{number}</Text></Pressable>;
            })}
          </View>
          <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={{ padding: 16, alignItems: 'center' }}><Text style={s.body}>Cancel</Text></Pressable>
        </View>
      </View>
    </Modal>
  </>;
}
