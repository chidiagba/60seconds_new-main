import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import Colors from '@/constants/colors';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { logger } from '@/lib/logger';

type Key = 'social' | 'messages' | 'purchases' | 'sales' | 'event_updates';
type Preferences = Record<Key, boolean>;
const DEFAULTS: Preferences = { social: true, messages: true, purchases: true, sales: true, event_updates: true };

const ROWS: { key: Key; label: string; detail: string; businessOnly?: boolean }[] = [
  { key: 'social', label: 'Followers and activity', detail: 'New followers, likes, comments, replies and ratings on your videos' },
  { key: 'messages', label: 'Messages', detail: 'Direct and group chat messages' },
  { key: 'sales', label: 'Sales and bookings', detail: 'Tickets sold, tables booked, orders paid and reservation requests', businessOnly: true },
  { key: 'purchases', label: 'Payments and reservations', detail: 'Payment confirmations and replies to your table reservations' },
  { key: 'event_updates', label: 'Events you have tickets for', detail: 'Announcements, new videos, and changes to date, time or venue' },
];

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, profile } = useAuth();
  const isBusinessAccount = profile?.user_type === 'business';
  const [prefs, setPrefs] = useState<Preferences>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [phoneAllowed, setPhoneAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    supabase.from('notification_preferences').select('social,messages,purchases,sales,event_updates').eq('user_id', user.id).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) logger.warn('Unable to load notification settings', error);
        if (data) setPrefs({ ...DEFAULTS, ...(data as Partial<Preferences>) });
        setLoading(false);
      });
    if (Platform.OS !== 'web') {
      try {
        require('expo-notifications').getPermissionsAsync().then((p: { status: string }) => active && setPhoneAllowed(p.status === 'granted'));
      } catch { setPhoneAllowed(null); }
    }
    return () => { active = false; };
  }, [user?.id]);

  const toggle = async (key: Key, value: boolean) => {
    if (!user?.id) return;
    const previous = prefs;
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    const { error } = await supabase.from('notification_preferences')
      .upsert({ user_id: user.id, ...next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) {
      setPrefs(previous);
      Alert.alert('Not saved', 'Please check your connection and try again.');
    }
  };

  const rows = ROWS.filter((row) => !row.businessOnly || isBusinessAccount);
  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: Math.max(40, insets.bottom + 20) }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} style={styles.back} accessibilityLabel="Back">
          <ChevronLeft size={24} color={Colors.dark.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Notifications</Text>
      </View>
      {phoneAllowed === false && (
        <TouchableOpacity style={styles.warning} onPress={() => Linking.openSettings()}>
          <Text style={styles.warningTitle}>Notifications are off on this phone</Text>
          <Text style={styles.warningText}>Tap to open your phone settings and allow notifications for 60seconds.</Text>
        </TouchableOpacity>
      )}
      <Text style={styles.intro}>Choose what we send to your phone.</Text>
      {loading ? <ActivityIndicator color={Colors.dark.primaryLight} style={{ marginTop: 24 }} /> : (
        <View style={styles.card}>
          {rows.map((row, i) => (
            <View key={row.key} style={[styles.row, i > 0 && styles.divider]}>
              <View style={styles.rowText}>
                <Text style={styles.label}>{row.label}</Text>
                <Text style={styles.detail}>{row.detail}</Text>
              </View>
              <Switch value={prefs[row.key]} onValueChange={(v) => void toggle(row.key, v)} accessibilityLabel={row.label}
                trackColor={{ true: Colors.dark.primary, false: Colors.dark.surface }} thumbColor="#FFFFFF" />
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.dark.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginBottom: 8 },
  back: { padding: 8 },
  title: { color: Colors.dark.text, fontSize: 22, fontWeight: '700', marginLeft: 4 },
  intro: { color: Colors.dark.subtext, fontSize: 14, marginHorizontal: 20, marginVertical: 12 },
  card: { backgroundColor: Colors.dark.card, borderRadius: 12, marginHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.dark.surface },
  rowText: { flex: 1, paddingRight: 12 },
  label: { color: Colors.dark.text, fontSize: 16, fontWeight: '600' },
  detail: { color: Colors.dark.caption, fontSize: 13, marginTop: 3 },
  warning: { backgroundColor: Colors.dark.surface, borderRadius: 12, marginHorizontal: 16, padding: 14, marginTop: 4 },
  warningTitle: { color: Colors.dark.text, fontWeight: '700', fontSize: 15 },
  warningText: { color: Colors.dark.subtext, fontSize: 13, marginTop: 4 },
});
