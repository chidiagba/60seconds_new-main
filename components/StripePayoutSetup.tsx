import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { AlertCircle, CheckCircle, Clock } from 'lucide-react-native';
import Colors from '@/constants/colors';
import { supabase } from '@/lib/supabase';
import { functionErrorMessage } from '@/utils/function-error';
import { stripeSetupView, type StripeSetupState } from '@/utils/stripe-payouts';

type Props = {
  /** Bank country, used when the Stripe account is first created. */
  countryCode: string;
  /** Called after Stripe's status was refreshed and saved, so the screen can reload the bank account. */
  onChanged?: () => void | Promise<void>;
};

/** Links a bank for Stripe payouts through Stripe's own verification form, and shows where that stands. */
export default function StripePayoutSetup({ countryCode, onChanged }: Props) {
  const [state, setState] = useState<StripeSetupState | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const { data, error } = await supabase.functions.invoke('stripe-connect-onboarding', { body: { action: 'status' } });
      if (error) throw new Error(await functionErrorMessage(error, data, 'Could not check Stripe.'));
      setState(data?.state ?? 'not_started');
      setReason(data?.reason ?? null);
      await onChanged?.();
    } catch {
      // Keep the last known state; the button still works.
    } finally {
      setChecking(false);
    }
  }, [onChanged]);

  useEffect(() => { void refresh(); }, [refresh]);

  const view = stripeSetupView(state, reason);

  const run = async (action: 'start' | 'dashboard') => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('stripe-connect-onboarding', { body: { action, countryCode } });
      if (error || !data?.url) throw new Error(await functionErrorMessage(error, data, 'Could not open Stripe. Please try again.'));
      await WebBrowser.openBrowserAsync(String(data.url));
      // In the app the browser has closed by now; on the web Stripe opened in another tab.
      if (Platform.OS !== 'web') await refresh();
    } catch (error) {
      Alert.alert('Stripe', error instanceof Error ? error.message : 'Could not open Stripe.');
    } finally {
      setBusy(false);
    }
  };

  const Icon = view.tone === 'good' ? CheckCircle : view.tone === 'waiting' ? Clock : AlertCircle;
  const iconColor = view.tone === 'good' ? Colors.dark.success : view.tone === 'bad' ? (Colors.dark.error || '#FF6B6B') : Colors.dark.warning;

  return (
    <View style={styles.box}>
      <View style={styles.row}>
        {checking ? <ActivityIndicator size="small" color={Colors.dark.primary} /> : <Icon size={20} color={iconColor} />}
        <Text style={styles.title}>{checking && state === null ? 'Checking Stripe…' : view.title}</Text>
      </View>
      <Text style={styles.body}>{view.body}</Text>
      {view.button && (
        <TouchableOpacity style={styles.button} onPress={() => run(view.button!.action)} disabled={busy}>
          {busy ? <ActivityIndicator size="small" color={Colors.dark.text} /> : <Text style={styles.buttonText}>{view.button.label}</Text>}
        </TouchableOpacity>
      )}
      <TouchableOpacity onPress={refresh} disabled={checking} style={styles.link}>
        <Text style={styles.linkText}>{"I've finished in Stripe – check again"}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: Colors.dark.surface, backgroundColor: Colors.dark.card, borderRadius: 12, padding: 16, marginVertical: 12, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: Colors.dark.text, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  body: { color: Colors.dark.subtext, fontSize: 14, lineHeight: 20 },
  button: { backgroundColor: Colors.dark.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  buttonText: { color: Colors.dark.text, fontSize: 15, fontWeight: '600' },
  link: { alignItems: 'center', paddingVertical: 4 },
  linkText: { color: Colors.dark.primary, fontSize: 13 },
});
