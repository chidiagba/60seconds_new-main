// "Share report": download or share the analytics as Excel or CSV, or email the Excel file.
import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { FileSpreadsheet, FileText, Mail, X } from 'lucide-react-native';
import type { PeriodPreset } from '@/utils/business-analytics';
import { C } from './charts';
import { emailWorkbook, exportSales, exportWorkbook, looksLikeEmail, periodLabel, splitRecipients } from './api';

type Busy = null | 'xlsx' | 'csv' | 'email';
const MAX_RECIPIENTS = 5;

export function ShareReportSheet({ visible, onClose, preset, businessName, accountEmail }: {
  visible: boolean; onClose: () => void; preset: PeriodPreset; businessName?: string | null; accountEmail?: string | null;
}) {
  const [busy, setBusy] = React.useState<Busy>(null);
  const [recipients, setRecipients] = React.useState(accountEmail || '');
  const [message, setMessage] = React.useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  React.useEffect(() => { if (visible) { setMessage(null); setRecipients(r => r || accountEmail || ''); } }, [visible, accountEmail]);

  const run = async (kind: Exclude<Busy, null>, task: () => Promise<string | null>) => {
    setBusy(kind); setMessage(null);
    try {
      const done = await task();
      if (done) setMessage({ kind: 'ok', text: done });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Please try again.' });
    } finally {
      setBusy(null);
    }
  };
  const web = Platform.OS === 'web';
  const list = splitRecipients(recipients);
  const invalid = list.find(v => !looksLikeEmail(v));
  const emailProblem = !list.length ? 'Add an email address.' : list.length > MAX_RECIPIENTS ? `Up to ${MAX_RECIPIENTS} addresses at a time.` : invalid ? `Check “${invalid}”.` : '';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={s.sheet} accessibilityViewIsModal>
          <View style={s.top}>
            <View style={{ flex: 1 }}>
              <Text style={s.title} accessibilityRole="header">Share report</Text>
              <Text style={s.note}>{periodLabel(preset)} · all currencies</Text>
            </View>
            <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={s.close}><X size={22} color="#fff" /></TouchableOpacity>
          </View>

          <Option icon={<FileSpreadsheet size={22} color="#fff" />} busy={busy === 'xlsx'} disabled={!!busy}
            title={web ? 'Download Excel report' : 'Share Excel report'}
            detail={web ? 'One .xlsx file with a sheet for each part of your analytics and every item sold.' : 'Save to Files or send with Mail, WhatsApp, Drive and more.'}
            onPress={() => run('xlsx', async () => { await exportWorkbook(preset, businessName); return web ? 'Excel report downloaded.' : null; })} />
          <Option icon={<FileText size={22} color="#fff" />} busy={busy === 'csv'} disabled={!!busy}
            title={web ? 'Download sales as CSV' : 'Share sales as CSV'} detail="Every item sold, one per row, for accounting software."
            onPress={() => run('csv', async () => {
              const rows = await exportSales(preset);
              return rows ? (web ? `${rows} order lines downloaded.` : null) : 'There are no sales in this period.';
            })} />

          <View style={s.emailBox}>
            <View style={s.row}><Mail size={20} color="#fff" /><Text style={s.optionTitle}>Email the Excel report</Text></View>
            <TextInput value={recipients} onChangeText={text => { setRecipients(text); setMessage(null); }} placeholder="name@example.com, accountant@example.com"
              placeholderTextColor="#777" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" inputMode="email"
              style={s.input} accessibilityLabel="Email addresses" editable={!busy} />
            <Text style={s.note}>Up to {MAX_RECIPIENTS} addresses, separated by commas. Replies come to your account email.</Text>
            <TouchableOpacity accessibilityRole="button" disabled={!!busy || !!emailProblem} style={[s.button, (busy || emailProblem) && { opacity: 0.45 }]}
              onPress={() => run('email', async () => {
                const result = await emailWorkbook(preset, list);
                return `Report sent to ${result.sent === 1 ? list[0] : `${result.sent} addresses`}.${result.linesIncluded ? '' : ' The list of every item sold was too large to attach; download it instead.'}`;
              })}>
              {busy === 'email' ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Send email</Text>}
            </TouchableOpacity>
            {!!emailProblem && list.length > 0 && <Text style={[s.note, { color: '#ffb4a8' }]}>{emailProblem}</Text>}
          </View>

          {message && (
            <Text accessibilityLiveRegion="polite" style={[s.message, message.kind === 'error' ? s.error : s.ok]}>{message.text}</Text>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Option({ icon, title, detail, onPress, busy, disabled }: { icon: React.ReactNode; title: string; detail: string; onPress: () => void; busy: boolean; disabled: boolean }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={title} accessibilityHint={detail} disabled={disabled} onPress={onPress}
      style={[s.option, disabled && !busy && { opacity: 0.5 }]}>
      {icon}
      <View style={{ flex: 1 }}>
        <Text style={s.optionTitle}>{title}</Text>
        <Text style={s.note}>{detail}</Text>
      </View>
      {busy ? <ActivityIndicator color="#fff" /> : null}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { backgroundColor: '#14141b', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: Platform.OS === 'ios' ? 34 : 20, width: '100%', maxWidth: 560, alignSelf: 'center', borderWidth: 1, borderColor: C.line },
  top: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 },
  title: { color: '#fff', fontSize: 19, fontWeight: '800' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 12, backgroundColor: C.surface, marginTop: 10, borderWidth: 1, borderColor: C.line, minHeight: 64 },
  optionTitle: { color: '#fff', fontWeight: '700', fontSize: 15 },
  note: { color: C.muted, fontSize: 13, lineHeight: 18, marginTop: 3 },
  emailBox: { padding: 14, borderRadius: 12, backgroundColor: C.surface, marginTop: 10, borderWidth: 1, borderColor: C.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  input: { marginTop: 12, backgroundColor: C.inset, color: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 15 },
  button: { backgroundColor: '#ed365b', padding: 14, borderRadius: 10, marginTop: 12, alignItems: 'center', minHeight: 48, justifyContent: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
  message: { marginTop: 12, padding: 12, borderRadius: 10, overflow: 'hidden', lineHeight: 19 },
  ok: { backgroundColor: '#14361f', color: '#b9f0c8' },
  error: { backgroundColor: '#3d1717', color: '#ffc4bb' },
});
