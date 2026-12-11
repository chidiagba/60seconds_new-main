// Upload a picture of a venue's seating plan; the app reads the venue, its location, the layout name
// and the sections, and shows plans of the same venue already in the app.
import React from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '@/lib/auth';
import { Button, colors, s } from '@/features/tables/ui';
import { createSeatingMap, pictureUrl, readSeatingPicture, uploadSeatingPicture, type ReadSeatingPlan } from '@/features/seating/api';
import { sectionCapacity } from '@/features/seating/seats';

export default function NewSeatingPlanScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { hint } = useLocalSearchParams<{ hint?: string }>();
  const [path, setPath] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const [plan, setPlan] = React.useState<ReadSeatingPlan | null>(null);
  const [fields, setFields] = React.useState({ name: '', venue_name: '', address: '', city: '', country_code: '' });
  const [saving, setSaving] = React.useState(false);

  async function pick(camera: boolean) {
    const permission = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { Alert.alert('Access needed', 'Allow access in Settings to add a seating plan picture.'); return; }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.75 };
    const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (res.canceled || !user) return;
    setReading(true); setPlan(null);
    try {
      const uploaded = await uploadSeatingPicture(user.id, res.assets[0].uri);
      setPath(uploaded);
      try {
        const read = await readSeatingPicture(uploaded, hint);
        setPlan(read);
        setFields({ name: read.layoutName, venue_name: read.venueName || String(hint || ''), address: read.address, city: read.city, country_code: read.countryCode ?? '' });
      } catch (e: any) {
        Alert.alert('Could not read the plan', `${e.message} You can still add the venue details and draw the sections yourself.`);
        setFields(f => ({ ...f, venue_name: f.venue_name || String(hint || '') }));
      }
    } catch (e: any) { Alert.alert('Could not upload the picture', e.message); }
    finally { setReading(false); }
  }

  async function save() {
    if (!user || !path) return;
    if (!fields.venue_name.trim() || !fields.name.trim()) { Alert.alert('Add the venue and layout name', 'For example “Eko Convention Centre” and “Main hall · theatre”.'); return; }
    const country = fields.country_code.trim().toUpperCase();
    setSaving(true);
    try {
      const id = await createSeatingMap(user.id, {
        name: fields.name.trim(), venue_name: fields.venue_name.trim(), address: fields.address.trim() || null,
        city: fields.city.trim() || null, country_code: /^[A-Z]{2}$/.test(country) ? country : null, image_path: path,
      }, (plan?.sections ?? []).map(x => ({ ...x, removedSeats: [] })));
      router.replace({ pathname: '/seating/[id]' as any, params: { id } });
    } catch (e: any) { Alert.alert('Could not save', e.message); }
    finally { setSaving(false); }
  }

  const field = (key: keyof typeof fields, label: string, placeholder: string) => <View>
    <Text style={s.label}>{label}</Text>
    <TextInput value={fields[key]} onChangeText={v => setFields(f => ({ ...f, [key]: v }))} placeholder={placeholder}
      placeholderTextColor={colors.muted} style={s.input} accessibilityLabel={label} autoCapitalize={key === 'country_code' ? 'characters' : 'sentences'} />
  </View>;

  return <ScrollView style={s.screen} contentContainerStyle={[s.pad, { paddingBottom: 48 }]} keyboardShouldPersistTaps="handled">
    <Stack.Screen options={{ title: 'Add a seating plan' }} />
    <Text style={s.muted}>Upload the seating plan of a stadium, hall or theatre: an official seat map, a screenshot or a photo. The app reads the venue, where it is, the layout and its sections. You check everything before saving.</Text>
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
      <Button title="Choose a picture" onPress={() => pick(false)} disabled={reading} style={{ flex: 1 }} />
      <Button title="Take a photo" variant="secondary" onPress={() => pick(true)} disabled={reading} style={{ flex: 1 }} />
    </View>
    {reading && <View style={{ flexDirection: 'row', gap: 8, marginTop: 16, alignItems: 'center' }}><ActivityIndicator color={colors.accent} /><Text style={s.muted}>Reading the venue and its sections…</Text></View>}
    {path && !reading && <>
      <Image source={{ uri: pictureUrl(path) }} style={{ width: '100%', height: 220, borderRadius: 12, marginTop: 16, backgroundColor: '#000' }} resizeMode="contain" />
      {!!plan?.matches.length && <View style={[s.card, s.pad, { marginTop: 16 }]}>
        <Text style={s.h2}>Already in the app</Text>
        <Text style={[s.muted, { marginBottom: 6 }]}>Other organisers have published plans for this venue. You can use one of them instead.</Text>
        {plan.matches.map(m => <Pressable key={m.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/seating/[id]' as any, params: { id: m.id } })} style={{ paddingVertical: 8 }}>
          <Text style={{ color: colors.accent }}>{m.venue_name} · {m.name}{m.city ? ` · ${m.city}` : ''} ›</Text>
        </Pressable>)}
      </View>}
      {plan && <Text style={[s.body, { marginTop: 16 }]}>
        Found {plan.sections.length} section(s) · {plan.sections.reduce((n, x) => n + sectionCapacity({ ...x, removedSeats: [] }), 0).toLocaleString()} places.{plan.notes ? ` ${plan.notes}` : ''}
      </Text>}
      {field('venue_name', 'Venue', 'Eko Convention Centre')}
      {field('name', 'Layout name', 'Main hall · theatre layout')}
      {field('address', 'Address', 'Street and number')}
      {field('city', 'City', 'Lagos')}
      {field('country_code', 'Country code', 'NG')}
      <Button title="Save and check the sections" loading={saving} onPress={save} style={{ marginTop: 20 }} />
    </>}
  </ScrollView>;
}
