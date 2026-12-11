// Venue table reservations for guests: choose a table, night, arrival time and party size.
import React from 'react';
import { Image, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { getBusyRanges, isSlotTaken } from '@/features/tables/api';
import { buildBookableDays, buildSlotsForNight, dayLabel, timeLabel, withinBookingWindow } from '@/features/tables/format';
import type { BusyRange, VenueTable } from '@/features/tables/types';
import { markedPrice } from '@/utils/commerce-rules';
import { formatMoney } from '@/utils/business-storefront';
import { Chip, PayForm, Stepper, colors, st } from './ui';
import type { useBusinessCheckout } from './useBusinessCheckout';

export const bookingPrice = (t: VenueTable) => Number(t.deposit_amount || t.minimum_spend || 0);

export default function VenueTablesSection({ venueId, tables, checkout }: {
  venueId: string; tables: VenueTable[]; checkout: ReturnType<typeof useBusinessCheckout>;
}) {
  const bookable = tables.filter(t => bookingPrice(t) > 0);
  const days = React.useMemo(() => buildBookableDays(), []);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [day, setDay] = React.useState(days[0]);
  const [slot, setSlot] = React.useState<Date | null>(null);
  const [party, setParty] = React.useState(2);
  const [name, setName] = React.useState('');
  const [note, setNote] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [busy, setBusy] = React.useState<BusyRange[] | null>(null);
  const table = bookable.find(t => t.id === selectedId) || null;

  React.useEffect(() => {
    if (!table) return;
    let active = true;
    setBusy(null);
    const to = new Date(day); to.setDate(to.getDate() + 2);
    getBusyRanges(venueId, day, to)
      .then(ranges => { if (active) setBusy(ranges); })
      .catch(() => { if (active) checkout.setError('Could not load table availability. Choose the night again to retry.'); });
    return () => { active = false; };
  }, [venueId, table?.id, day]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!bookable.length) return null;
  const locked = checkout.busy || checkout.pending;
  const free = (d: Date) => !!table && busy !== null && withinBookingWindow(table, d) && !isSlotTaken(table.id, d, table.booking_duration_minutes, busy);
  const choose = (t: VenueTable) => {
    setSelectedId(t.id === selectedId ? null : t.id); setSlot(null);
    setParty(Math.max(t.min_guests, Math.min(2, t.max_guests)));
  };

  return (
    <View>
      <Text style={st.h2} accessibilityRole="header">Book a table</Text>
      <Text style={st.muted}>Pay the booking amount now; your table is confirmed as soon as payment goes through.</Text>
      {bookable.map(t => {
        const price = markedPrice(bookingPrice(t), t.currency);
        const open = t.id === selectedId;
        return (
          <View key={t.id} style={[st.card, open && { borderColor: colors.accent }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={locked} onPress={() => choose(t)} style={[st.row, { gap: 12 }]}>
              {!!t.images?.[0]?.url && <Image source={{ uri: t.images[0].url }} style={{ width: 64, height: 64, borderRadius: 8 }} accessibilityIgnoresInvertColors />}
              <View style={{ flex: 1 }}>
                <Text style={st.title}>{t.name}</Text>
                <Text style={st.muted}>{t.min_guests}–{t.max_guests} guests · {Math.round(t.booking_duration_minutes / 6) / 10} h{t.location ? ` · ${t.location}` : ''}</Text>
                <Text style={[st.price, { marginTop: 4 }]}>{t.deposit_amount ? 'Deposit' : 'Booking'} {formatMoney(price, t.currency)}</Text>
              </View>
              <Text style={{ color: colors.muted }}>{open ? '▲' : '▼'}</Text>
            </TouchableOpacity>
            {open && (
              <View>
                {!!t.description && <Text style={st.muted}>{t.description}</Text>}
                <Text style={st.label}>Night</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {days.map(d => (
                    <Chip key={d.toISOString()} label={dayLabel(d)} selected={d.getTime() === day.getTime()} disabled={locked || !buildSlotsForNight(d).some(s => withinBookingWindow(t, s))}
                      onPress={() => { setDay(d); setSlot(null); }} />
                  ))}
                </ScrollView>
                <Text style={st.label}>Arrival time</Text>
                <Text style={st.muted}>Times are shown in your device’s time zone.</Text>
                {busy === null ? <Text style={st.muted}>Checking availability…</Text> : (
                  <View style={[st.row, { flexWrap: 'wrap' }]}>
                    {buildSlotsForNight(day).map(d => (
                      <Chip key={d.toISOString()} label={timeLabel(d)} selected={slot?.getTime() === d.getTime()} disabled={locked || !free(d)} onPress={() => setSlot(d)} />
                    ))}
                    {!buildSlotsForNight(day).some(free) && <Text style={st.muted}>No free times this night. Try another night.</Text>}
                  </View>
                )}
                <Text style={st.label}>Guests</Text>
                <Stepper label="guests" value={party} max={t.max_guests} disabled={locked} onChange={v => setParty(Math.max(t.min_guests, v))} />
                <Text style={st.label}>Name for the booking</Text>
                <TextInput accessibilityLabel="Name for the booking" editable={!locked} value={name} onChangeText={setName} maxLength={120} autoComplete="name" style={st.input} />
                <Text style={st.label}>Note for the venue (optional)</Text>
                <TextInput accessibilityLabel="Note for the venue" editable={!locked} value={note} onChangeText={setNote} maxLength={500} multiline
                  placeholder="Birthday, bottle preferences…" placeholderTextColor="#888" style={[st.input, { minHeight: 64, textAlignVertical: 'top' }]} />
                <PayForm checkout={checkout} email={email} onEmail={setEmail} currency={t.currency.toUpperCase()} total={slot ? price : 0}
                  payLabel={slot ? `Book ${dayLabel(day)} ${timeLabel(slot)}` : 'Pick an arrival time'}
                  disabled={!slot || !free(slot) || !name.trim()}
                  onPay={() => slot && void checkout.start('venue', email, { booking: {
                    tableId: t.id, startsAt: slot.toISOString(), partySize: party, name: name.trim(), note: note.trim() || null,
                  } }, t.currency.toUpperCase())} />
                {!name.trim() && !!slot && <Text style={st.muted}>Enter the name for the booking to continue.</Text>}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
