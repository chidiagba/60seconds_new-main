import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { s, colors } from './ui';

type Props = { onChange: (day: Date) => void; value?: Date; minimumDate?: Date; maximumDate?: Date; disabled?: boolean; label?: string };
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** The month the calendar opens on: the chosen date, else today, kept inside the allowed range. */
export function startMonth(value: Date | undefined, minimumDate: Date, maximumDate?: Date, today: Date = new Date()): Date {
  let day = midnight(value || today);
  if (!value && day < midnight(minimumDate)) day = midnight(minimumDate);
  if (!value && maximumDate && day > midnight(maximumDate)) day = midnight(maximumDate);
  return new Date(day.getFullYear(), day.getMonth(), 1);
}

/** Years offered in the year list: the allowed range, or ten years either side of the shown one. */
export function years(min: Date, max: Date | undefined, shown: number): number[] {
  const from = Math.max(min.getFullYear(), shown - 10);
  const to = max ? max.getFullYear() : Math.max(shown, new Date().getFullYear()) + 10;
  return Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => from + i);
}
/** Keeps a shown month inside the allowed range after the year changes. */
export function clampMonth(m: Date, min: Date, max?: Date): Date {
  if (m < new Date(min.getFullYear(), min.getMonth(), 1)) return new Date(min.getFullYear(), min.getMonth(), 1);
  if (max && m > max) return new Date(max.getFullYear(), max.getMonth(), 1);
  return m;
}

/** Shared calendar picker for native and web; dates never require typing. */
export default function BookingDateInput({ onChange, value, minimumDate = new Date(), maximumDate, disabled, label = 'Booking date' }: Props) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<'days' | 'months'>('days');
  const [month, setMonth] = useState(() => startMonth(value, minimumDate, maximumDate));
  const min = midnight(minimumDate);
  const max = maximumDate && midnight(maximumDate);
  const today = midnight(new Date());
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
    <Pressable accessibilityRole="button" accessibilityLabel={`Choose ${label.toLowerCase()}`} disabled={disabled} style={s.input} onPress={() => { setMonth(startMonth(value, minimumDate, maximumDate)); setPicking('days'); setOpen(true); }}>
      <Text style={s.body}>📅 {value ? value.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : 'Choose a date'}</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 24 }}>
        <View accessibilityViewIsModal style={{ backgroundColor: colors.bg, borderRadius: 24, padding: 20, width: '100%', maxWidth: 400, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={picking === 'days' ? 'Previous month' : 'Previous year'} disabled={picking === 'days' ? first <= new Date(min.getFullYear(), min.getMonth(), 1) : month.getFullYear() <= min.getFullYear()} onPress={() => (picking === 'days' ? move(-1) : move(-12))} style={{ padding: 12 }}><Text style={s.body}>‹</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={picking === 'days' ? 'Choose month and year' : 'Back to days'} onPress={() => setPicking(p => (p === 'days' ? 'months' : 'days'))} style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.card }}>
              <Text style={s.h2}>{picking === 'days' ? `${month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} ▾` : `${month.getFullYear()} ▴`}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={picking === 'days' ? 'Next month' : 'Next year'} disabled={!!max && (picking === 'days' ? new Date(month.getFullYear(), month.getMonth() + 1, 1) > max : month.getFullYear() >= max.getFullYear())} onPress={() => (picking === 'days' ? move(1) : move(12))} style={{ padding: 12 }}><Text style={s.body}>›</Text></Pressable>
          </View>
          {picking === 'months' && <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }} contentContainerStyle={{ gap: 8 }}>
              {years(min, max, month.getFullYear()).map(y => <Pressable key={y} accessibilityRole="button" accessibilityState={{ selected: y === month.getFullYear() }} onPress={() => setMonth(clampMonth(new Date(y, month.getMonth(), 1), min, max))}
                style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: 12, backgroundColor: y === month.getFullYear() ? colors.accent : colors.card }}>
                <Text style={[s.body, y === month.getFullYear() && { color: colors.accentText, fontWeight: '700' }]}>{y}</Text></Pressable>)}
            </ScrollView>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 }}>
              {Array.from({ length: 12 }, (_, m) => {
                const start = new Date(month.getFullYear(), m, 1); const endDay = new Date(month.getFullYear(), m + 1, 0);
                const off = endDay < min || (!!max && start > max); const on = m === month.getMonth();
                return <Pressable key={m} accessibilityRole="button" accessibilityState={{ disabled: off, selected: on }} disabled={off} onPress={() => { setMonth(start); setPicking('days'); }}
                  style={{ width: '33.333%', paddingVertical: 14, borderRadius: 12, backgroundColor: on ? colors.accent : 'transparent', opacity: off ? 0.25 : 1 }}>
                  <Text style={[s.body, { textAlign: 'center' }, on && { color: colors.accentText, fontWeight: '700' }]}>{start.toLocaleDateString(undefined, { month: 'short' })}</Text></Pressable>;
              })}
            </View>
          </>}
          {picking === 'days' && <>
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
          {!(today < min || (!!max && today > max)) && <Pressable accessibilityRole="button" onPress={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))} style={{ paddingTop: 8, alignItems: 'center' }}>
            <Text style={[s.muted, { textDecorationLine: 'underline' }]}>Go to today</Text></Pressable>}
          </>}
          <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={{ padding: 16, alignItems: 'center' }}><Text style={s.body}>Cancel</Text></Pressable>
        </View>
      </View>
    </Modal>
  </>;
}
