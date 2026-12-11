import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Colors from '@/constants/colors';
import { supabase } from '@/lib/supabase';
import { logger } from '@/lib/logger';

type Announcement = { id: string; message: string; created_at: string };

/**
 * Organisers post short announcements; every ticket holder gets a push and can read them here.
 * Anyone else sees nothing: the database only returns announcements to the organiser and ticket holders.
 */
export default function EventAnnouncements({ eventId, isOrganiser }: { eventId: string; isOrganiser: boolean }) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('event_announcements_for', { event_key: eventId });
    if (error) logger.warn('Unable to load announcements', error);
    else setItems((data ?? []) as Announcement[]);
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);

  const post = async () => {
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    const { data, error } = await supabase.rpc('post_event_announcement', { event_key: eventId, message });
    setSending(false);
    if (error) {
      Alert.alert('Not sent', error.message.includes('Too many') ? 'You can post up to 5 announcements an hour.' : 'Please try again.');
      return;
    }
    setDraft('');
    const notified = Number((data as { notified?: number } | null)?.notified ?? 0);
    Alert.alert('Announcement sent', notified === 1 ? '1 ticket holder was notified.' : `${notified} ticket holders were notified.`);
    void load();
  };

  if (!isOrganiser && items.length === 0) return null;
  return (
    <View style={styles.box}>
      <Text style={styles.heading}>Announcements</Text>
      {isOrganiser && (
        <>
          <Text style={styles.hint}>Everyone with a ticket gets this on their phone.</Text>
          <TextInput value={draft} onChangeText={setDraft} maxLength={500} multiline placeholder="e.g. Doors open at 10pm. Bring your QR code."
            placeholderTextColor={Colors.dark.caption} style={styles.input} accessibilityLabel="Announcement" />
          <TouchableOpacity onPress={post} disabled={!draft.trim() || sending} style={[styles.button, (!draft.trim() || sending) && styles.disabled]}>
            {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Send to ticket holders</Text>}
          </TouchableOpacity>
        </>
      )}
      {items.map((a) => (
        <View key={a.id} style={styles.item}>
          <Text style={styles.message}>{a.message}</Text>
          <Text style={styles.time}>{new Date(a.created_at).toLocaleString()}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 16, backgroundColor: Colors.dark.card, borderRadius: 10, padding: 14 },
  heading: { color: Colors.dark.text, fontSize: 17, fontWeight: '700' },
  hint: { color: Colors.dark.caption, fontSize: 13, marginTop: 4 },
  input: { color: Colors.dark.text, backgroundColor: Colors.dark.surface, borderRadius: 8, padding: 12, marginTop: 10, minHeight: 70, textAlignVertical: 'top' },
  button: { backgroundColor: '#ed365b', borderRadius: 8, padding: 12, alignItems: 'center', marginTop: 10 },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: '700' },
  item: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.dark.surface, paddingTop: 10, marginTop: 10 },
  message: { color: Colors.dark.text, fontSize: 15 },
  time: { color: Colors.dark.caption, fontSize: 12, marginTop: 4 },
});
