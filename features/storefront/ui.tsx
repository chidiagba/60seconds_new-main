// Small building blocks shared by the QR storefront sections.
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import CheckoutPaymentMethod from '@/components/CheckoutPaymentMethod';
import { webPaymentOptions } from '@/utils/web-payment-methods';
import { formatMoney } from '@/utils/business-storefront';
import type { useBusinessCheckout } from './useBusinessCheckout';

export const colors = { bg: '#0d0d12', card: '#181820', line: '#2c2c38', text: '#fff', muted: '#a9a9b8', accent: '#ed365b', ok: '#9be89b', bad: '#ff9a9a' };

export const st = StyleSheet.create({
  h2: { color: colors.text, fontSize: 22, fontWeight: '700', marginTop: 32, marginBottom: 4 },
  muted: { color: colors.muted, marginTop: 4 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 16, marginTop: 12, borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center' },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  price: { color: colors.text, fontWeight: '600' },
  input: { backgroundColor: '#fff', color: '#000', padding: 14, borderRadius: 8, marginTop: 8 },
  label: { color: colors.text, marginTop: 16, fontWeight: '600' },
  button: { backgroundColor: colors.accent, padding: 16, borderRadius: 10, marginTop: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  secondary: { borderWidth: 1, borderColor: colors.line, padding: 14, borderRadius: 10, marginTop: 10, alignItems: 'center' },
  chip: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 20, backgroundColor: '#292934', marginRight: 8, marginTop: 8 },
  chipOn: { backgroundColor: colors.accent },
});

export function Stepper({ value, max, onChange, disabled, label }: { value: number; max: number; onChange: (v: number) => void; disabled?: boolean; label: string }) {
  return (
    <View style={[st.row, { gap: 16 }]}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove ${label}`} disabled={disabled || value <= 0} onPress={() => onChange(value - 1)} style={{ opacity: disabled || value <= 0 ? 0.4 : 1 }}>
        <Text style={{ color: colors.text, fontSize: 26, width: 28, textAlign: 'center' }}>−</Text>
      </TouchableOpacity>
      <Text accessibilityLabel={`${value} ${label}`} style={{ color: colors.text, minWidth: 18, textAlign: 'center' }}>{value}</Text>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Add ${label}`} disabled={disabled || value >= max} onPress={() => onChange(value + 1)} style={{ opacity: disabled || value >= max ? 0.4 : 1 }}>
        <Text style={{ color: colors.text, fontSize: 26, width: 28, textAlign: 'center' }}>+</Text>
      </TouchableOpacity>
    </View>
  );
}

export function Chip({ label, selected, disabled, onPress }: { label: string; selected?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[st.chip, selected && st.chipOn, disabled && { opacity: 0.35 }]}>
      <Text style={{ color: '#fff' }}>{label}</Text>
    </TouchableOpacity>
  );
}

type Checkout = ReturnType<typeof useBusinessCheckout>;

/** Email, payment country and method, then Pay. */
export function PayForm({ checkout, email, onEmail, currency, total, onPay, disabled, payLabel }: {
  checkout: Checkout; email: string; onEmail: (v: string) => void; currency: string; total: number;
  onPay: () => void; disabled?: boolean; payLabel: string;
}) {
  const locked = checkout.busy || checkout.pending;
  const options = webPaymentOptions(checkout.buyerRegion, currency);
  const selected = options.some(o => o.id === checkout.paymentMethod) ? checkout.paymentMethod : options[0].id;
  return (
    <View style={{ marginTop: 8 }}>
      <Text style={st.label}>Email for your receipt and QR code</Text>
      <TextInput accessibilityLabel="Email for your receipt" editable={!locked} value={email} onChangeText={onEmail}
        autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="you@example.com" placeholderTextColor="#888" style={st.input} />
      <Text style={st.label}>Where are you paying from?</Text>
      <View accessibilityRole="radiogroup" style={[st.row, { flexWrap: 'wrap' }]}>
        {(['NG', 'OTHER'] as const).map(region => (
          <Chip key={region} label={region === 'NG' ? 'Nigeria' : 'Another country'} selected={checkout.buyerRegion === region} disabled={locked}
            onPress={() => { checkout.setBuyerRegion(region); checkout.setPaymentMethod(webPaymentOptions(region, currency)[0].id); }} />
        ))}
      </View>
      <CheckoutPaymentMethod options={options} selected={selected} onSelect={checkout.setPaymentMethod} disabled={locked} total={total || 1} />
      <TouchableOpacity accessibilityRole="button" disabled={disabled || locked || total <= 0} onPress={onPay}
        style={[st.button, (disabled || locked || total <= 0) && { opacity: 0.5 }]}>
        <Text style={st.buttonText}>{checkout.busy ? 'Please wait…' : `${payLabel} · ${formatMoney(total, currency)}`}</Text>
      </TouchableOpacity>
      <Text style={st.muted}>Prices include a 4% service fee. No account needed.</Text>
    </View>
  );
}

/** Shown after the guest returns from paying, or while a payment is open. */
export function CheckoutStatus({ checkout }: { checkout: Checkout }) {
  const router = useRouter();
  if (!checkout.attemptKey) return null;
  const title = checkout.paymentState === 'paid' ? 'Payment confirmed' : checkout.paymentState === 'released' ? 'Checkout closed' : 'Payment in progress';
  return (
    <View accessibilityLiveRegion="polite" style={[st.card, { borderColor: checkout.paymentState === 'paid' ? colors.ok : colors.line }]}>
      <Text style={st.title}>{title}</Text>
      {checkout.busy && <ActivityIndicator color="#fff" style={{ marginTop: 8 }} />}
      {!!checkout.notice && <Text style={[st.muted, { color: checkout.paymentState === 'paid' ? colors.ok : colors.muted }]}>{checkout.notice}</Text>}
      {checkout.paymentState === 'paid' && checkout.kind === 'menu' && <Text style={st.muted}>Show the QR code from your email at the bar or counter to collect your order.</Text>}
      {checkout.paymentState === 'paid' && checkout.kind === 'venue' && <Text style={st.muted}>Your table is confirmed. Show the QR code from your email when you arrive.</Text>}
      {checkout.paymentState === 'paid' && checkout.kind === 'tab' && <Text style={st.muted}>Your bill is paid. Thank you! An itemised receipt is on its way to your email.</Text>}
      {!!checkout.trackingCode && <Text selectable style={[st.muted, { color: '#ddd' }]}>Tracking code: {checkout.trackingCode}</Text>}
      {checkout.pending && !!checkout.resumeUrl && (
        <TouchableOpacity style={st.button} disabled={checkout.busy} onPress={() => void checkout.resume()}><Text style={st.buttonText}>Resume payment</Text></TouchableOpacity>
      )}
      <TouchableOpacity style={st.secondary} disabled={checkout.busy} onPress={() => void checkout.checkStatus()}><Text style={{ color: '#fff' }}>Check payment status</Text></TouchableOpacity>
      <TouchableOpacity style={st.secondary} onPress={() => router.push('/guest-order')}><Text style={{ color: '#fff' }}>Find my order / download receipt</Text></TouchableOpacity>
      {(checkout.paymentState === 'paid' || checkout.paymentState === 'released') && checkout.kind !== 'tab' && (
        <TouchableOpacity style={st.secondary} onPress={checkout.reset}><Text style={{ color: '#fff' }}>Buy something else</Text></TouchableOpacity>
      )}
    </View>
  );
}
