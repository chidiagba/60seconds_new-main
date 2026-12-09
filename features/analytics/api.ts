// Loads the analytics report and builds the CSV export for the signed-in business.
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { supabase } from '@/lib/supabase';
import { exportFileName, periodRange, toCsv, type AnalyticsReport, type PeriodPreset } from '@/utils/business-analytics';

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

/** Downloads (web) or shares (phone) every order line in the period as a CSV file. Returns the row count. */
export async function exportSales(preset: PeriodPreset): Promise<number> {
  const { start, end } = periodRange(preset);
  const { data, error } = await supabase.rpc('business_sales_export', {
    period_start: start.toISOString(), period_end: end.toISOString(), tz: deviceTimeZone(),
  });
  if (error) throw new Error(error.message || 'The export could not be created.');
  const rows = (data || []) as Record<string, unknown>[];
  if (!rows.length) return 0;
  const csv = toCsv(rows);
  const name = exportFileName(preset);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return rows.length;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  const path = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.writeAsStringAsync(path, csv, { encoding: FileSystem.EncodingType.UTF8 });
  await Sharing.shareAsync(path, { mimeType: 'text/csv', dialogTitle: 'Export sales', UTI: 'public.comma-separated-values-text' });
  return rows.length;
}
