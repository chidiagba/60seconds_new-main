// Content moderation for admins: watch flagged and pending videos, then approve or reject.
// Approve releases a video to every feed. Reject hides it for everyone and deletes its files.
import React from 'react';
import { ActivityIndicator, Image, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Video, ResizeMode } from 'expo-av';
import { ArrowLeft, Check, Trash2 } from 'lucide-react-native';
import {
  CATEGORY_LABELS, decide, isModerationAdmin, loadReviewList, playableUrl,
  type ReviewItem, type ReviewList, type ReviewPage,
} from '@/features/moderation/api';

const LISTS: { id: ReviewList; label: string }[] = [
  { id: 'flagged', label: 'To review' }, { id: 'pending', label: 'Not checked yet' },
  { id: 'approved', label: 'Approved' }, { id: 'rejected', label: 'Rejected' },
];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export default function ModerationScreen() {
  const router = useRouter();
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  const [list, setList] = React.useState<ReviewList>('flagged');
  const [page, setPage] = React.useState<ReviewPage | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState('');
  const request = React.useRef(0);

  React.useEffect(() => { isModerationAdmin().then(setAllowed); }, []);

  const load = React.useCallback(async (mode: 'initial' | 'refresh' | 'more' = 'initial') => {
    const id = ++request.current;
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const offset = mode === 'more' ? page?.items.length || 0 : 0;
      const next = await loadReviewList(list, offset);
      if (id !== request.current) return;
      setPage(prev => (mode === 'more' && prev ? { ...next, items: [...prev.items, ...next.items] } : next));
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'The list could not be loaded.');
    } finally {
      if (id === request.current) { setLoading(false); setRefreshing(false); }
    }
  }, [list, page?.items.length]);

  React.useEffect(() => { if (allowed) { setPage(null); load(); } }, [allowed, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDecided = (videoId: string) => {
    // Remove the card at once; counts refresh with the next load.
    setPage(prev => prev && {
      ...prev,
      items: prev.items.filter(i => i.video_id !== videoId),
      counts: list === 'flagged' || list === 'pending' ? { ...prev.counts, [list]: Math.max(0, prev.counts[list] - 1) } : prev.counts,
    });
  };

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ headerShown: false, title: 'Content moderation' }} />
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={s.iconButton}>
          <ArrowLeft size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={s.title} accessibilityRole="header">Content moderation</Text>
        <View style={s.iconButton} />
      </View>

      {allowed === null ? <ActivityIndicator color="#fff" style={{ marginTop: 40 }} /> : !allowed ? (
        <View style={s.content}>
          <View style={s.card}>
            <Text style={s.cardTitle}>Admins only</Text>
            <Text style={s.note}>This page is for 60seconds moderation admins. Ask an existing admin to add your account in public.moderation_admins.</Text>
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor="#fff" />}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs} accessibilityRole="tablist">
            {LISTS.map(l => {
              const n = l.id === 'flagged' || l.id === 'pending' ? page?.counts?.[l.id] : undefined;
              return (
                <TouchableOpacity key={l.id} accessibilityRole="tab" accessibilityState={{ selected: list === l.id }} onPress={() => setList(l.id)} style={[s.tab, list === l.id && s.tabOn]}>
                  <Text style={[s.tabText, list === l.id && { color: '#fff' }]}>{l.label}{n !== undefined ? ` (${n})` : ''}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          {list === 'pending' && <Text style={s.note}>Uploads waiting for the automatic check. Only their uploader can see them. You can decide now instead of waiting.</Text>}
          {list === 'flagged' && <Text style={s.note}>Flagged by the automatic check, or waiting for a person because no check could be made. Only their uploader can see them.</Text>}
          {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
          {loading && !page ? <ActivityIndicator color="#fff" style={{ marginTop: 30 }} /> : page && page.items.length === 0 ? (
            <View style={s.card}><Text style={s.cardTitle}>Nothing here</Text><Text style={s.note}>{list === 'flagged' ? 'No videos are waiting for review.' : 'No videos in this list.'}</Text></View>
          ) : page?.items.map(item => (
            <ReviewCard key={item.video_id} item={item} list={list} onDecided={onDecided} />
          ))}
          {page?.hasMore && (
            <TouchableOpacity accessibilityRole="button" style={s.secondary} onPress={() => load('more')} disabled={loading}>
              <Text style={s.secondaryText}>{loading ? 'Loading…' : 'Show more'}</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      )}
    </View>
  );
}

function ReviewCard({ item, list, onDecided }: { item: ReviewItem; list: ReviewList; onDecided: (videoId: string) => void }) {
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState<null | 'approve' | 'reject'>(null);
  const [confirmReject, setConfirmReject] = React.useState(false);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = React.useState(false);
  const url = playableUrl(item);
  const canApprove = list !== 'approved' && list !== 'rejected';
  const canReject = list !== 'rejected';

  React.useEffect(() => {
    if (!confirmReject) return;
    const timer = setTimeout(() => setConfirmReject(false), 6000);
    return () => clearTimeout(timer);
  }, [confirmReject]);

  const run = async (decision: 'approve' | 'reject') => {
    if (decision === 'reject' && !confirmReject) { setConfirmReject(true); return; }
    setBusy(decision); setMessage(null);
    try {
      const result = await decide(item.video_id, decision, note);
      setDone(true);
      setMessage({ ok: true, text: decision === 'approve' ? 'Approved. The video is now in the feeds.' : result.filesDeleted === false
        ? 'Rejected and hidden. Deleting the files failed; it will be retried automatically.' : 'Rejected. The video is hidden and its files were deleted.' });
      setTimeout(() => onDecided(item.video_id), 1600);
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'Please try again.' });
    } finally {
      setBusy(null); setConfirmReject(false);
    }
  };

  const uploader = item.uploader_username ? `@${item.uploader_username}` : item.uploader_name || 'Unknown uploader';
  return (
    <View style={[s.card, done && { opacity: 0.6 }]}>
      {url ? (
        <Video source={{ uri: url }} style={s.video} resizeMode={ResizeMode.CONTAIN} useNativeControls shouldPlay={false} isLooping={false}
          posterSource={item.thumbnail_url ? { uri: item.thumbnail_url } : undefined} usePoster={!!item.thumbnail_url} accessibilityLabel={`Video: ${item.title || 'untitled'}`} />
      ) : item.thumbnail_url ? <Image source={{ uri: item.thumbnail_url }} style={s.video} resizeMode="contain" accessibilityLabel="Cover image (video file missing)" />
        : <View style={[s.video, s.missing]}><Text style={s.note}>{item.storage_deleted_at ? 'Files deleted' : 'No video file'}</Text></View>}

      <Text style={s.cardTitle}>{item.title || 'Untitled video'}</Text>
      <Text style={s.meta}>{uploader}{item.uploader_email ? ` · ${item.uploader_email}` : ''}{item.uploader_type ? ` · ${item.uploader_type}` : ''}</Text>
      <Text style={s.meta}>Uploaded {when(item.uploaded_at)}{item.location_name || item.location_city ? ` · ${[item.location_name, item.location_city].filter(Boolean).join(', ')}` : ''}</Text>
      {!!item.description && <Text style={s.body} numberOfLines={4}>{item.description}</Text>}
      {!!item.hashtags?.length && <Text style={s.meta}>{item.hashtags.map(h => (h.startsWith('#') ? h : `#${h}`)).join(' ')}</Text>}

      {(item.categories?.length || item.reason) && list !== 'pending' ? (
        <View style={s.reasonBox}>
          <View style={s.tags}>{(item.categories || []).map(c => <Text key={c} style={s.tag}>{CATEGORY_LABELS[c] || c}</Text>)}</View>
          {!!item.reason && <Text style={s.body}>{item.reason}</Text>}
          {item.confidence !== null && item.confidence !== undefined && <Text style={s.meta}>Check confidence {Math.round(Number(item.confidence) * 100)}%</Text>}
        </View>
      ) : null}
      {list === 'pending' && !!item.moderation_error && <Text style={s.meta}>Last check error: {item.moderation_error}</Text>}
      {(list === 'approved' || list === 'rejected') && (
        <Text style={s.meta}>Decided {when(item.reviewed_at)} by {item.reviewed_by || '—'}{item.admin_note ? ` · “${item.admin_note}”` : ''}
          {list === 'rejected' ? (item.storage_deleted_at ? ' · files deleted' : item.storage_error ? ' · file deletion failed, retrying' : ' · files waiting to be deleted') : ''}</Text>
      )}

      {!done && (canApprove || canReject) && (
        <>
          <TextInput value={note} onChangeText={setNote} placeholder="Note for the record (optional)" placeholderTextColor="#777" style={s.input}
            accessibilityLabel="Note for the record" maxLength={500} editable={!busy} />
          <View style={s.actions}>
            {canApprove && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Approve and release to the feeds" disabled={!!busy} onPress={() => run('approve')} style={[s.approve, !!busy && s.dim]}>
                {busy === 'approve' ? <ActivityIndicator color="#fff" /> : <><Check size={18} color="#fff" /><Text style={s.actionText}>Approve</Text></>}
              </TouchableOpacity>
            )}
            {canReject && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={confirmReject ? 'Confirm: reject and delete the video' : 'Reject and delete'} disabled={!!busy} onPress={() => run('reject')} style={[s.reject, confirmReject && s.rejectConfirm, !!busy && s.dim]}>
                {busy === 'reject' ? <ActivityIndicator color="#fff" /> : <><Trash2 size={18} color="#fff" /><Text style={s.actionText}>{confirmReject ? 'Tap again to delete' : 'Reject'}</Text></>}
              </TouchableOpacity>
            )}
          </View>
          {list === 'approved' && <Text style={s.meta}>Rejecting an approved video takes it out of the feeds and deletes its files.</Text>}
        </>
      )}
      {message && <Text accessibilityLiveRegion="polite" style={[s.message, message.ok ? s.ok : s.bad]}>{message.text}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d0d12' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: Platform.OS === 'ios' ? 54 : 16, paddingBottom: 8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  content: { padding: 16, paddingBottom: 60, maxWidth: 760, width: '100%', alignSelf: 'center' },
  tabs: { gap: 6, paddingVertical: 4, marginBottom: 6 },
  tab: { paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: '#ed365b' },
  tabText: { color: '#a0a0b0', fontWeight: '700' },
  card: { backgroundColor: '#181820', borderRadius: 12, padding: 14, marginTop: 14, borderWidth: 1, borderColor: '#2a2a35' },
  video: { width: '100%', aspectRatio: 9 / 16, maxHeight: 520, backgroundColor: '#000', borderRadius: 10, marginBottom: 12, alignSelf: 'center' },
  missing: { alignItems: 'center', justifyContent: 'center', aspectRatio: 16 / 9 },
  cardTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  meta: { color: '#a0a0b0', fontSize: 13, marginTop: 4, lineHeight: 18 },
  body: { color: '#ddd', marginTop: 8, lineHeight: 20 },
  note: { color: '#a0a0b0', fontSize: 13, lineHeight: 18, marginTop: 6 },
  error: { color: '#ffb4a8', marginTop: 10 },
  reasonBox: { backgroundColor: '#24161b', borderRadius: 10, padding: 12, marginTop: 12 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { color: '#fff', backgroundColor: '#ed365b', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12, overflow: 'hidden', fontSize: 12, fontWeight: '700' },
  input: { marginTop: 12, backgroundColor: '#23232c', color: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  approve: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f7a45', borderRadius: 10, minHeight: 48 },
  reject: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3a2228', borderRadius: 10, minHeight: 48, borderWidth: 1, borderColor: '#ed365b' },
  rejectConfirm: { backgroundColor: '#c0182f' },
  dim: { opacity: 0.5 },
  actionText: { color: '#fff', fontWeight: '800' },
  message: { marginTop: 12, padding: 12, borderRadius: 10, overflow: 'hidden', lineHeight: 19 },
  ok: { backgroundColor: '#14361f', color: '#b9f0c8' },
  bad: { backgroundColor: '#3d1717', color: '#ffc4bb' },
  secondary: { padding: 14, borderRadius: 10, marginTop: 14, alignItems: 'center', borderWidth: 1, borderColor: '#2a2a35' },
  secondaryText: { color: '#fff', fontWeight: '700' },
});
