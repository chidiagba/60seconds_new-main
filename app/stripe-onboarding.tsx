import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle } from 'lucide-react-native';
import Colors from '@/constants/colors';

// Stripe sends businesses here when they leave its payout setup form.
export default function StripeOnboardingReturn() {
  const { result } = useLocalSearchParams<{ result?: string }>();
  const router = useRouter();
  const expired = result === 'refresh';
  return (
    <View style={styles.page}>
      <CheckCircle size={40} color={expired ? Colors.dark.warning : Colors.dark.success} />
      <Text style={styles.title}>{expired ? 'This Stripe link has expired' : 'Back from Stripe'}</Text>
      <Text style={styles.body}>
        {expired
          ? 'Go back to 60seconds and tap “Continue Stripe setup” on the Bank Account screen for a new link.'
          : 'You can close this window. In 60seconds, the Bank Account screen shows whether Stripe has verified your account.'}
      </Text>
      <Text style={styles.link} onPress={() => router.replace('/bank-accounts')}>Open Bank Account</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14, backgroundColor: Colors.dark.background },
  title: { color: Colors.dark.text, fontSize: 20, fontWeight: '700', textAlign: 'center' },
  body: { color: Colors.dark.subtext, fontSize: 15, lineHeight: 22, textAlign: 'center', maxWidth: 420 },
  link: { color: Colors.dark.primary, fontSize: 15, fontWeight: '600' },
});
