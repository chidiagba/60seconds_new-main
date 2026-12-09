// Loads the analytics report and builds the CSV and Excel exports for the signed-in business.
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { supabase } from '@/lib/supabase';
import { PERIOD_PRESETS, exportFileName, periodRange, toCsv, type AnalyticsReport, type PeriodPreset } from '@/utils/business-analytics';
import { buildAnalyticsWorkbook, workbookFileName } from '@/utils/analytics-workbook';
import { XLSX_MIME, toBase64 } from '@/utils/xlsx-writer';

export const deviceTimeZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

export async function fetchAnalytics(preset: PeriodPreset): Promise<AnalyticsReport> {
  const { start, end } = periodRange(preset);
  const { data, error } = await supabase.rpc('business_analytics', {
    period_start: start.toISOString(), period_end: end.toISOString(), tz: deviceTimeZone(),
  });
  if (error) throw new Error(error.message || 'Analytics could not be loaded.');
  return data as AnalyticsReport;
}

async function salesLines(start: Date, end: Date): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase.rpc('business_sales_export', {
    period_start: start.toISOString(), period_end: end.toISOString(), tz: deviceTimeZone(),
  });
  if (error) throw new Error(error.message || 'The export could not be created.');
  return (data || []) as Record<string, unknown>[];
}

/** Web: downloads the file. Phone: opens the share sheet (Mail, WhatsApp, Files, Drive…). */
async function deliverFile(name: string, mimeType: string, uti: string, content: { text?: string; base64?: string; bytes?: Uint8Array }) {
  if (Platform.OS === 'web') {
    const blob = new Blob([(content.bytes ?? content.text ?? '') as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  const path = `${FileSystem.cacheDirectory}${name}`;
  if (content.base64 !== undefined) await FileSystem.writeAsStringAsync(path, content.base64, { encoding: FileSystem.EncodingType.Base64 });
  else await FileSystem.writeAsStringAsync(path, content.text ?? '', { encoding: FileSystem.EncodingType.UTF8 });
  await Sharing.shareAsync(path, { mimeType, dialogTitle: 'Share report', UTI: uti });
}

/** Downloads (web) or shares (phone) every order line in the period as a CSV file. Returns the row count. */
export async function exportSales(preset: PeriodPreset): Promise<number> {
  const { start, end } = periodRange(preset);
  const rows = await salesLines(start, end);
  if (!rows.length) return 0;
  await deliverFile(exportFileName(preset), 'text/csv;charset=utf-8', 'public.comma-separated-values-text', { text: toCsv(rows) });
  return rows.length;
}

export const periodLabel = (preset: PeriodPreset) => `Last ${PERIOD_PRESETS.find(p => p.id === preset)?.label ?? preset}`;

/**
 * The whole report as an Excel workbook: summary, sales by day, products, customers,
 * busiest times, events and attendance, views, and every item sold.
 */
export async function exportWorkbook(preset: PeriodPreset, businessName?: string | null): Promise<void> {
  const now = new Date();
  const { start, end } = periodRange(preset, now);
  const [report, lines] = await Promise.all([
    supabase.rpc('business_analytics', { period_start: start.toISOString(), period_end: end.toISOString(), tz: deviceTimeZone() }),
    salesLines(start, end),
  ]);
  if (report.error) throw new Error(report.error.message || 'The report could not be created.');
  const bytes = buildAnalyticsWorkbook(report.data as AnalyticsReport, { businessName, periodLabel: periodLabel(preset) }, lines);
  await deliverFile(workbookFileName(preset, now), XLSX_MIME, 'org.openxmlformats.spreadsheetml.sheet',
    Platform.OS === 'web' ? { bytes } : { base64: toBase64(bytes) });
}

/** Asks the server to build the same workbook and email it. Returns how many addresses it went to. */
export async function emailWorkbook(preset: PeriodPreset, recipients: string[]): Promise<{ sent: number; linesIncluded: boolean }> {
  const { data, error } = await supabase.functions.invoke('email-analytics-report', {
    body: { preset, timeZone: deviceTimeZone(), recipients },
  });
  if (error) {
    let message = 'The report could not be emailed. Please try again.';
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) message = body.error;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return data as { sent: number; linesIncluded: boolean };
}

/** Splits what the person typed into addresses; the server checks them again. */
export function splitRecipients(text: string): string[] {
  return [...new Set(text.split(/[,;\s]+/).map(v => v.trim().toLowerCase()).filter(Boolean))];
}
export const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v);
