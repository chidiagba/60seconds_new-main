import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { colors, s } from './ui';

export default function BookingClosedDialog({ visible, onDismiss, onExplore }: {
  visible: boolean; onDismiss: () => void; onExplore: () => void;
}) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
    <View style={{ flex: 1, backgroundColor: '#000b', justifyContent: 'center', padding: 24 }}>
      <View accessibilityViewIsModal style={{ backgroundColor: '#20202c', padding: 28, borderRadius: 24, maxWidth: 420, width: '100%', alignSelf: 'center' }}>
        <Text style={{ fontSize: 40, textAlign: 'center' }}>📅</Text>
        <Text accessibilityRole="header" style={[s.h1, { textAlign: 'center', marginTop: 16 }]}>Bookings have closed</Text>
        <Text style={[s.muted, { fontSize: 16, lineHeight: 24, textAlign: 'center', marginTop: 12 }]}>
          This event has ended or is no longer accepting reservations. Explore upcoming events to find your next table.
        </Text>
        <Pressable accessibilityRole="button" style={{ padding: 16, backgroundColor: colors.accent, borderRadius: 12, marginTop: 24 }} onPress={onExplore}>
          <Text style={[s.body, { textAlign: 'center' }]}>Explore events</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={{ padding: 16 }} onPress={onDismiss}>
          <Text style={[s.muted, { textAlign: 'center' }]}>View event details</Text>
        </Pressable>
      </View>
    </View>
  </Modal>;
}
