// A business's QR code. Scanning it opens the public storefront page where anyone
// can buy from the menu, book a table or get event tickets without an account.
import React from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import QRImage from 'qrcode';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import NativeShare from '@/lib/native-share';
import { useAuth } from '@/lib/auth';
import { APP_SHARE_BASE_URL } from '@/constants/app-links';
import { storefrontUrl } from '@/utils/business-storefront';

type QrRef = { toDataURL: (callback: (base64: string) => void) => void };

export default function BusinessQrScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const qrRef = React.useRef<QrRef | null>(null);
  const [saving, setSaving] = React.useState(false);

  if (!user || !profile) return <View style={styles.center}><ActivityIndicator color="#fff" /></View>;
  if (profile.user_type !== 'business') {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'QR code' }} />
        <Text style={styles.text}>QR storefronts are available for business accounts.</Text>
      </View>
    );
  }

  const url = storefrontUrl(user.id, APP_SHARE_BASE_URL);
  const name = profile.business_name || profile.full_name || profile.username || 'My business';
  const fileName = `60seconds-qr-${(profile.username || 'business').replace(/[^a-zA-Z0-9_-]/g, '')}.png`;

  const pngBase64 = () => new Promise<string>((resolve, reject) => {
    if (!qrRef.current) { reject(new Error('QR code not ready')); return; }
    qrRef.current.toDataURL(data => resolve(data.replace(/^data:image\/png;base64,/, '')));
  });

  const saveImage = async () => {
    setSaving(true);
    try {
      if (Platform.OS === 'web') {
        // Browsers: render a print-quality PNG directly rather than from the on-screen SVG.
        const link = document.createElement('a');
        link.href = await QRImage.toDataURL(url, { width: 1024, margin: 2, errorCorrectionLevel: 'M' });
        link.download = fileName;
        link.click();
      } else {
        const base64 = await pngBase64();
        if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
        const path = `${FileSystem.cacheDirectory}${fileName}`;
        await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
        await Sharing.shareAsync(path, { mimeType: 'image/png', dialogTitle: 'Save or print your QR code', UTI: 'public.png' });
      }
    } catch (e) {
      Alert.alert('Could not save the QR code', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const shareLink = async () => {
    try {
      await NativeShare.open({ title: name, message: `Order drinks, book a table or get tickets at ${name}`, url });
    } catch { /* closed the share sheet */ }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#0d0d12' }} contentContainerStyle={{ padding: 24, alignItems: 'center', paddingBottom: 60 }}>
      <Stack.Screen options={{ title: 'Your QR code' }} />
      <Text style={styles.title}>{name}</Text>
      <Text style={[styles.text, { textAlign: 'center', marginTop: 8 }]}>
        Guests scan this code to see your menu, events and tables, and pay by card or bank transfer. They don’t need the app or an account.
      </Text>
      <View accessible accessibilityLabel={`QR code linking to ${url}`} style={styles.qrCard}>
        <QRCode value={url} size={240} quietZone={16} backgroundColor="#fff" color="#000" ecl="M" getRef={ref => { qrRef.current = ref as unknown as QrRef; }} />
        <Text style={styles.qrCaption}>Scan to order & pay</Text>
      </View>
      <Text selectable style={[styles.text, { marginTop: 12 }]}>{url}</Text>

      <TouchableOpacity accessibilityRole="button" style={styles.button} disabled={saving} onPress={saveImage}>
        <Text style={styles.buttonText}>{saving ? 'Preparing…' : Platform.OS === 'web' ? 'Download QR image' : 'Save, print or share QR image'}</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={shareLink}>
        <Text style={styles.secondaryText}>Share link</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => router.push({ pathname: '/b/[id]', params: { id: user.id } })}>
        <Text style={styles.secondaryText}>Preview my page</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => router.push('/business/menu' as any)}>
        <Text style={styles.secondaryText}>Edit my menu</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => router.push('/business/dine' as any)}>
        <Text style={styles.secondaryText}>Table QR codes & dine-in orders</Text>
      </TouchableOpacity>

      <View style={styles.tips}>
        <Text style={styles.tipTitle}>What guests will see</Text>
        <Text style={styles.text}>• Your permanent menu (add drinks and merchandise under Edit my menu)</Text>
        <Text style={styles.text}>• Your tables, bookable with a deposit</Text>
        <Text style={styles.text}>• Tickets and offers for your upcoming public events</Text>
        <Text style={[styles.text, { marginTop: 8 }]}>Every purchase is emailed to the guest with a QR receipt. To hand over drinks or merchandise, open Orders, tap the QR icon and scan the guest's receipt. Paid table bookings appear under your table reservations.</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0d0d12', alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { color: '#fff', fontSize: 24, fontWeight: '800', textAlign: 'center' },
  text: { color: '#c9c9d6', lineHeight: 20 },
  qrCard: { backgroundColor: '#fff', borderRadius: 20, padding: 16, marginTop: 24, alignItems: 'center' },
  qrCaption: { color: '#000', fontWeight: '700', marginTop: 4 },
  button: { backgroundColor: '#ed365b', padding: 16, borderRadius: 12, marginTop: 24, alignSelf: 'stretch', alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  secondary: { borderWidth: 1, borderColor: '#34343f', padding: 14, borderRadius: 12, marginTop: 10, alignSelf: 'stretch', alignItems: 'center' },
  secondaryText: { color: '#fff', fontWeight: '600' },
  tips: { marginTop: 28, alignSelf: 'stretch', backgroundColor: '#181820', borderRadius: 12, padding: 16 },
  tipTitle: { color: '#fff', fontWeight: '700', marginBottom: 8 },
});
