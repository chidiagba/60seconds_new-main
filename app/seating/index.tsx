// Seating plans of stadiums, halls and theatres, shared by all organisers.
import React from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, Text, TextInput, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Button, colors, s } from '@/features/tables/ui';
import { pictureUrl, searchSeatingMaps, type SeatingMapSummary } from '@/features/seating/api';

export default function SeatingLibraryScreen() {
  const router = useRouter();
  const [query, setQuery] = React.useState('');
  const [maps, setMaps] = React.useState<SeatingMapSummary[] | null>(null);
  const load = React.useCallback((text: string) => {
    setMaps(null);
    searchSeatingMaps(text).then(setMaps).catch(() => setMaps([]));
  }, []);
  useFocusEffect(React.useCallback(() => { load(query); }, [load])); // eslint-disable-line react-hooks/exhaustive-deps

  return <View style={s.screen}>
    <Stack.Screen options={{ title: 'Seating plans' }} />
    <FlatList data={maps ?? []} keyExtractor={m => m.id} contentContainerStyle={s.pad}
      ListHeaderComponent={<>
        <Text style={s.muted}>Seating plans of stadiums, halls and theatres. Any organiser can use a published plan for their event.</Text>
        <TextInput value={query} onChangeText={t => { setQuery(t); load(t); }} placeholder="Search venue, city or layout"
          placeholderTextColor={colors.muted} style={[s.input, { marginVertical: 12 }]} accessibilityLabel="Search seating plans" />
        <Button title="Upload a seating plan" onPress={() => router.push('/seating/new' as any)} style={{ marginBottom: 16 }} />
        {maps === null && <ActivityIndicator color={colors.accent} />}
        {maps?.length === 0 && <Text style={s.muted}>No seating plans found.</Text>}
      </>}
      renderItem={({ item: m }) => <Pressable onPress={() => router.push({ pathname: '/seating/[id]' as any, params: { id: m.id } })}
        accessibilityRole="button" style={[s.card, { flexDirection: 'row' }]}>
        <Image source={{ uri: pictureUrl(m.image_path) }} style={{ width: 96, height: 80, backgroundColor: '#000' }} />
        <View style={{ flex: 1, padding: 10 }}>
          <Text style={s.body} numberOfLines={1}>{m.venue_name}</Text>
          <Text style={[s.muted, { fontSize: 12 }]} numberOfLines={1}>{m.name}{m.city ? ` · ${m.city}` : ''}{m.country_code ? `, ${m.country_code}` : ''}</Text>
          <Text style={[s.muted, { fontSize: 12, marginTop: 2 }]}>
            {m.sections} sections · {Number(m.capacity).toLocaleString()} places{m.events_using ? ` · ${m.events_using} event(s)` : ''}
            {m.mine ? ' · yours' : ''}{m.status === 'draft' ? ' · draft' : ''}
          </Text>
        </View>
      </Pressable>} />
  </View>;
}
