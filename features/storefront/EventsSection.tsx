// Upcoming events: tickets and offers with prices. Buying opens the event's own page,
// which already handles tickets, event tables with time slots, and payment status.
import React from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { markedPrice } from '@/utils/commerce-rules';
import { formatMoney, type StorefrontEvent } from '@/utils/business-storefront';
import { st } from './ui';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function EventsSection({ events }: { events: StorefrontEvent[] }) {
  const router = useRouter();
  const withOffers = events.filter(e => e.products.length || e.hasTables);
  if (!withOffers.length) return null;
  return (
    <View>
      <Text style={st.h2} accessibilityRole="header">Events & tickets</Text>
      {withOffers.map(event => (
        <View key={event.id} style={st.card}>
          {!!event.imageUrl && <Image source={{ uri: event.imageUrl }} style={{ width: '100%', height: 180, borderRadius: 8, marginBottom: 12 }} resizeMode="cover" accessibilityIgnoresInvertColors />}
          <Text style={st.title}>{event.name}</Text>
          <Text style={st.muted}>{when(event.startDate)}{event.locationName ? ` · ${event.locationName}` : ''}</Text>
          {event.products.slice(0, 6).map(p => (
            <View key={p.id} style={[st.row, { justifyContent: 'space-between', marginTop: 8 }]}>
              <Text style={{ color: '#ddd', flex: 1 }} numberOfLines={1}>{p.name}</Text>
              <Text style={st.price}>{formatMoney(markedPrice(Number(p.price), event.currency), event.currency)}</Text>
            </View>
          ))}
          {event.products.length > 6 && <Text style={st.muted}>+ {event.products.length - 6} more</Text>}
          {event.hasTables && <Text style={st.muted}>Tables available to book for this event.</Text>}
          <TouchableOpacity accessibilityRole="link" style={st.button} onPress={() => router.push({ pathname: '/web-event/[id]', params: { id: event.id } })}>
            <Text style={st.buttonText}>{event.products.length ? 'Buy tickets' : 'Book a table'}</Text>
          </TouchableOpacity>
        </View>
      ))}
    </View>
  );
}
