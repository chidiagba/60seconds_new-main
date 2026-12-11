// Public storefront a business's QR code opens: menu, upcoming events and table
// bookings, all payable without an account.
import React from 'react';
import { ActivityIndicator, Image, Linking, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { listVenueTables } from '@/features/tables/api';
import type { VenueTable } from '@/features/tables/types';
import type { Storefront } from '@/utils/business-storefront';
import MenuSection from '@/features/storefront/MenuSection';
import EventsSection from '@/features/storefront/EventsSection';
import VenueTablesSection, { bookingPrice } from '@/features/storefront/VenueTablesSection';
import { useBusinessCheckout } from '@/features/storefront/useBusinessCheckout';
import { CheckoutStatus, colors, st } from '@/features/storefront/ui';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function BusinessStorefrontPage() {
  const { id, attempt, cancelled } = useLocalSearchParams<{ id: string; attempt?: string; cancelled?: string }>();
  const router = useRouter();
  const businessId = UUID.test(String(id || '')) ? String(id).toLowerCase() : '';
  const checkout = useBusinessCheckout(businessId, attempt);
  const [page, setPage] = React.useState<Storefront | null>(null);
  const [tables, setTables] = React.useState<VenueTable[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    if (!businessId) { setLoading(false); setLoadError('This QR code is not valid.'); return; }
    setLoading(true); setLoadError('');
    (async () => {
      const [{ data, error }, venueTables] = await Promise.all([
        supabase.rpc('public_business_storefront', { business_key: businessId }),
        listVenueTables(businessId).catch(() => [] as VenueTable[]),
      ]);
      if (!active) return;
      if (error) throw error;
      if (!data) { setLoadError('This business page is not available.'); return; }
      setPage(data as Storefront);
      setTables(venueTables.filter(t => t.is_active && bookingPrice(t) > 0));
    })()
      .catch(() => { if (active) setLoadError('Could not load this page. Check your connection and try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [businessId, revision]);

  // Refresh stock after a purchase finishes.
  React.useEffect(() => { if (checkout.paymentState === 'paid') setRevision(r => r + 1); }, [checkout.paymentState]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));
  if (loading && !page) return <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View>;

  const business = page?.business;
  const empty = page && !page.menu.length && !tables.length && !page.events.some(e => e.products.length || e.hasTables);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, paddingBottom: 80, maxWidth: 720, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" onPress={close} style={{ paddingVertical: 12 }}>
        <Text style={{ color: colors.muted }}>✕ Close</Text>
      </TouchableOpacity>
      {!!loadError && !page && (
        <View style={st.card}>
          <Text style={st.title}>{loadError}</Text>
          <TouchableOpacity style={st.button} onPress={() => setRevision(r => r + 1)}><Text style={st.buttonText}>Try again</Text></TouchableOpacity>
        </View>
      )}
      {business && (
        <View style={[st.row, { gap: 14, marginTop: 8 }]}>
          {business.avatarUrl
            ? <Image source={{ uri: business.avatarUrl }} style={{ width: 72, height: 72, borderRadius: 36 }} accessibilityIgnoresInvertColors />
            : <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 30, fontWeight: '700' }}>{business.name.slice(0, 1).toUpperCase()}</Text></View>}
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>{business.name}</Text>
            {!!(business.address || business.city) && <Text style={st.muted}>{[business.address, business.city].filter(Boolean).join(', ')}</Text>}
            {!!business.website && /^https?:\/\//.test(business.website) && (
              <Text accessibilityRole="link" style={{ color: '#aaa3ff', marginTop: 4 }} onPress={() => void Linking.openURL(business.website!)}>{business.website.replace(/^https?:\/\//, '')}</Text>
            )}
          </View>
        </View>
      )}
      {!!business?.description && <Text style={[st.muted, { marginTop: 14, color: '#ddd' }]}>{business.description}</Text>}
      {cancelled === '1' && !checkout.paymentState && <Text style={[st.muted, { marginTop: 16 }]}>Payment was cancelled. Nothing was charged.</Text>}
      {!!checkout.error && <Text accessibilityRole="alert" style={{ color: colors.bad, marginTop: 16 }}>{checkout.error}</Text>}
      <CheckoutStatus checkout={checkout} />
      {page && (
        <>
          <MenuSection items={page.menu} fallbackCurrency={page.business.currency} checkout={checkout} />
          <VenueTablesSection venueId={page.business.id} tables={tables} checkout={checkout} />
          <EventsSection events={page.events} />
          {empty && <View style={st.card}><Text style={st.title}>Nothing on sale right now</Text><Text style={st.muted}>Check back soon for drinks, events and table bookings.</Text></View>}
        </>
      )}
      <TouchableOpacity style={{ paddingVertical: 24 }} onPress={() => router.push('/guest-order')}><Text style={{ color: '#aaa3ff' }}>Already paid? Find your order</Text></TouchableOpacity>
      <Text style={[st.muted, { textAlign: 'center' }]}>Powered by 60seconds</Text>
    </ScrollView>
  );
}
