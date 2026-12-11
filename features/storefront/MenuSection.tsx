// The business's permanent menu: pick quantities, then pay as a guest.
import React from 'react';
import { Image, Text, View } from 'react-native';
import { markedPrice } from '@/utils/commerce-rules';
import { basketCurrency, basketLines, basketTotal, formatMoney, type StorefrontItem } from '@/utils/business-storefront';
import { PayForm, Stepper, st } from './ui';
import type { useBusinessCheckout } from './useBusinessCheckout';

const TYPE_LABEL: Record<string, string> = { drink: 'Drinks', food: 'Food', merchandise: 'Merchandise', reservation: 'Reservations', ticket: 'Tickets' };

export default function MenuSection({ items, fallbackCurrency, checkout }: {
  items: StorefrontItem[]; fallbackCurrency: string; checkout: ReturnType<typeof useBusinessCheckout>;
}) {
  const [quantities, setQuantities] = React.useState<Record<string, number>>({});
  const [email, setEmail] = React.useState('');
  React.useEffect(() => { if (checkout.paymentState === 'paid' && checkout.kind === 'menu') setQuantities({}); }, [checkout.paymentState, checkout.kind]);
  if (!items.length) return null;

  const lines = basketLines(items, quantities);
  const currency = basketCurrency(lines, fallbackCurrency) ?? undefined;
  const total = currency ? basketTotal(lines, currency) : 0;
  const locked = checkout.busy || checkout.pending;
  // Group by the business's own menu sections, in menu order; unsectioned items fall back to their type.
  const groups: [string, StorefrontItem[]][] = [];
  for (const item of items) {
    const heading = item.section?.trim() || TYPE_LABEL[item.type] || 'Other';
    const last = groups[groups.length - 1];
    if (last && last[0] === heading) last[1].push(item);
    else {
      const existing = groups.find(([name]) => name === heading);
      if (existing) existing[1].push(item); else groups.push([heading, [item]]);
    }
  }

  return (
    <View>
      <Text style={st.h2} accessibilityRole="header">Menu</Text>
      {groups.map(([type, group]) => (
        <View key={type}>
          {groups.length > 1 && <Text accessibilityRole="header" style={[st.muted, { marginTop: 16, textTransform: 'uppercase', letterSpacing: 1 }]}>{type}</Text>}
          {group.map(item => {
            const itemCurrency = (item.currency || fallbackCurrency).toUpperCase();
            return (
              <View key={item.id} style={[st.card, st.row, { gap: 12 }]}>
                {!!item.imageUrl && <Image source={{ uri: item.imageUrl }} style={{ width: 56, height: 56, borderRadius: 8 }} accessibilityIgnoresInvertColors />}
                <View style={{ flex: 1 }}>
                  <Text style={st.title}>{item.name}</Text>
                  {!!item.description && <Text style={st.muted} numberOfLines={2}>{item.description}</Text>}
                  <Text style={[st.price, { marginTop: 6 }]}>{formatMoney(markedPrice(Number(item.price), itemCurrency), itemCurrency)}</Text>
                </View>
                <Stepper label={item.name} value={quantities[item.id] || 0} max={Math.min(20, item.available)} disabled={locked}
                  onChange={value => setQuantities(q => ({ ...q, [item.id]: Math.max(0, value) }))} />
              </View>
            );
          })}
        </View>
      ))}
      {lines.length > 0 && (
        <View style={st.card}>
          <Text style={st.title}>Your order</Text>
          {lines.map(line => <Text key={line.id} style={st.muted}>{line.quantity} × {line.name}</Text>)}
          {!currency
            ? <Text style={[st.muted, { color: '#ff9a9a' }]}>These items are priced in different currencies. Please buy them separately.</Text>
            : <PayForm checkout={checkout} email={email} onEmail={setEmail} currency={currency} total={total} payLabel="Pay"
                onPay={() => void checkout.start('menu', email, { items: lines.map(l => ({ id: l.id, quantity: l.quantity })) }, currency)} />}
        </View>
      )}
    </View>
  );
}
