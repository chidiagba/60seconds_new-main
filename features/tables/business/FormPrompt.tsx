// A small dialog with one or more text fields (Android has no Alert.prompt).
import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { Button, colors, s } from '../ui';

export type PromptField = { key: string; label: string; value: string; placeholder?: string; maxLength?: number };
export type PromptRequest = { title: string; fields: PromptField[]; submit: string; onSubmit: (values: Record<string, string>) => void | Promise<void> };

export function FormPrompt({ request, onClose }: { request: PromptRequest | null; onClose: () => void }) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (request) setValues(Object.fromEntries(request.fields.map(f => [f.key, f.value])));
  }, [request]);
  if (!request) return null;
  const ready = request.fields.every(f => (values[f.key] ?? '').trim());
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 24 }}>
      <View accessibilityViewIsModal style={{ backgroundColor: colors.bg, borderRadius: 20, padding: 20, borderWidth: 1, borderColor: colors.border }}>
        <Text style={s.h2}>{request.title}</Text>
        {request.fields.map((f, i) => <View key={f.key}>
          <Text style={s.label}>{f.label}</Text>
          <TextInput style={s.input} value={values[f.key] ?? ''} autoFocus={i === 0} maxLength={f.maxLength ?? 60}
            placeholder={f.placeholder} placeholderTextColor={colors.muted} accessibilityLabel={f.label}
            onChangeText={v => setValues(current => ({ ...current, [f.key]: v }))} />
        </View>)}
        <Button title={request.submit} disabled={!ready} loading={saving} style={{ marginTop: 20 }} onPress={async () => {
          setSaving(true);
          try { await request.onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]))); onClose(); }
          finally { setSaving(false); }
        }} />
        <Pressable accessibilityRole="button" onPress={onClose} style={{ padding: 14, alignItems: 'center' }}><Text style={s.body}>Cancel</Text></Pressable>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
