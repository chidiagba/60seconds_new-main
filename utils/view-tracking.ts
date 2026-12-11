// Anonymous view counting for business analytics.
// A random key is kept on this device (never linked to the account) and the
// server stores only a hash of it, so businesses see how many people looked,
// not who. Each page or video is sent at most once per app session; the server
// also counts each visitor once per page per day.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { uuid } from 'expo-modules-core';
import { supabase } from '@/lib/supabase';

export type ViewSubject = 'event' | 'video' | 'storefront';

const KEY = '60seconds-viewer-key';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sent = new Set<string>();
let viewerKey: Promise<string | null> | null = null;

function loadViewerKey(): Promise<string | null> {
  viewerKey ??= (async () => {
    try {
      const saved = await AsyncStorage.getItem(KEY);
      if (saved && UUID.test(saved)) return saved;
      const fresh = String(uuid.v4());
      await AsyncStorage.setItem(KEY, fresh);
      return fresh;
    } catch {
      return null; // storage unavailable (private browsing): don't count rather than over-count
    }
  })();
  return viewerKey;
}

/** Records a view. Never throws and never blocks the screen. */
export function recordContentView(subject: ViewSubject, id: string | null | undefined): void {
  if (!id || !UUID.test(id)) return;
  const once = `${subject}:${id.toLowerCase()}`;
  if (sent.has(once)) return;
  sent.add(once);
  void loadViewerKey().then(key => {
    if (!key) return;
    return supabase.rpc('record_content_view', {
      subject_kind: subject, subject_key: id, viewer_key: key, view_source: Platform.OS === 'web' ? 'web' : 'app',
    });
  }).catch(() => { sent.delete(once); });
}
