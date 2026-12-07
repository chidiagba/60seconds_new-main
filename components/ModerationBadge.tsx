import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

/** Tells an uploader that only they can see this video for now. */
export default function ModerationBadge({ status }: { status?: string | null }) {
  if (status !== 'pending' && status !== 'flagged') return null;
  const flagged = status === 'flagged';
  return (
    <View
      accessibilityLabel={flagged ? 'Under review. Only you can see this video.' : 'Being checked. Only you can see this video for now.'}
      style={[styles.badge, flagged ? styles.flagged : styles.pending]}
    >
      <Text style={styles.text}>{flagged ? 'Under review · only you' : 'Checking…'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: 6, left: 6, right: 6, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  pending: { backgroundColor: 'rgba(0,0,0,0.65)' },
  flagged: { backgroundColor: 'rgba(198,40,40,0.9)' },
  text: { color: '#fff', fontSize: 11, fontWeight: '600', textAlign: 'center' },
});
