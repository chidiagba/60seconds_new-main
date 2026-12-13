// Asks signed-in users who have no city on their profile to add one. The city is required at
// sign-up now, but older accounts may not have one. "Later" asks again next time the app opens.
import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Colors from '@/constants/colors';
import { useAuth } from '@/lib/auth';

export default function CityPrompt() {
  const { user, profile, updateProfile } = useAuth();
  const [dismissed, setDismissed] = React.useState(false);
  const [city, setCity] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  const missing = !!user?.id && !!profile?.id && profile.id === user.id && !String(profile.location_city ?? '').trim();
  if (!missing || dismissed) return null;

  const save = async () => {
    const value = city.trim();
    if (value.length < 2) { setError('Enter your city or town.'); return; }
    setSaving(true); setError('');
    const { error: saveError } = await updateProfile({ location_city: value.slice(0, 120) });
    setSaving(false);
    if (saveError) setError('Could not save. Please check your connection and try again.');
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setDismissed(true)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title}>Which city are you in?</Text>
          <Text style={styles.body}>
            Add your city or town so we can show you events and venues near you{profile?.country ? ` in ${profile.country}` : ''}.
          </Text>
          <TextInput value={city} onChangeText={setCity} placeholder="City or town" placeholderTextColor={Colors.dark.subtext}
            style={styles.input} autoFocus maxLength={120} autoCapitalize="words" textContentType="addressCity"
            accessibilityLabel="City or town" returnKeyType="done" onSubmitEditing={save} />
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <Pressable accessibilityRole="button" onPress={save} disabled={saving} style={styles.primary}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Save city</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setDismissed(true)} style={styles.secondary}>
            <Text style={styles.secondaryText}>Later</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000b', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: Colors.dark.card, borderRadius: 16, padding: 20 },
  title: { color: Colors.dark.text, fontSize: 20, fontWeight: '700' },
  body: { color: Colors.dark.subtext, fontSize: 14, marginTop: 8, marginBottom: 14 },
  input: { color: Colors.dark.text, backgroundColor: Colors.dark.surface, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  error: { color: '#ff8a8a', marginTop: 8 },
  primary: { backgroundColor: Colors.dark.primary, borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 16 },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { color: Colors.dark.subtext, fontSize: 15 },
});
