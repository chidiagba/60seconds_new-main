// Lightweight charts for the analytics screen, drawn with plain views.
// Colours follow the validated dark-surface palette: one hue for single measures,
// two checked hues for a two-part split, and a one-hue ramp for the heatmap.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WEEKDAYS, hourLabel } from '@/utils/business-analytics';

export const C = {
  surface: '#181820', inset: '#23232c', line: '#2c2c38', text: '#ffffff', muted: '#a9a9b8',
  series1: '#338ced', series2: '#e76624',
  // Sequential ramp, darkest = fewest; lightness rises with the value.
  ramp: ['#23232c', '#0f4a96', '#1b64be', '#338ced', '#84b9f3'],
};

export function StatTile({ label, value, change, hint }: { label: string; value: string; change?: number | null; hint?: string }) {
  const arrow = change == null ? '' : change > 0 ? '▲' : change < 0 ? '▼' : '■';
  return (
    <View style={s.tile} accessible accessibilityLabel={`${label}: ${value}${change != null ? `, ${change > 0 ? 'up' : change < 0 ? 'down' : 'no change'} ${Math.abs(change)}% on the previous period` : ''}`}>
      <Text style={s.tileLabel}>{label}</Text>
      <Text style={[s.tileValue, value.length > 9 && { fontSize: value.length > 14 ? 15 : 18 }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {change != null ? <Text style={s.tileChange}>{arrow} {Math.abs(change)}% vs previous</Text>
        : hint ? <Text style={s.tileChange}>{hint}</Text> : null}
    </View>
  );
}

/** Columns over time with tap-to-read values and an optional table view. */
export function ColumnChart({ data, format, unit, emptyText }: {
  data: { label: string; value: number; detail?: string }[]; format: (v: number) => string; unit: string; emptyText: string;
}) {
  const [selected, setSelected] = React.useState<number | null>(null);
  const [asTable, setAsTable] = React.useState(false);
  const max = Math.max(0, ...data.map(d => d.value));
  React.useEffect(() => setSelected(null), [data]);
  if (!data.length || max <= 0) return <Text style={s.empty}>{emptyText}</Text>;
  const pick = selected != null ? data[selected] : null;
  const gap = data.length > 60 ? 1 : 2;
  return (
    <View>
      <View style={s.chartHead}>
        <Text style={s.caption} accessibilityLiveRegion="polite">
          {pick ? `${pick.label} · ${format(pick.value)}${pick.detail ? ` · ${pick.detail}` : ''}` : `Highest ${format(max)} · tap a bar for details`}
        </Text>
        <Text accessibilityRole="button" style={s.link} onPress={() => setAsTable(t => !t)}>{asTable ? 'Chart' : 'Table'}</Text>
      </View>
      {asTable ? (
        <View accessibilityRole="list">
          {data.filter(d => d.value > 0).map(d => (
            <View key={d.label} style={s.tableRow}><Text style={s.tableCell}>{d.label}</Text><Text style={s.tableCell}>{format(d.value)}{d.detail ? ` · ${d.detail}` : ''}</Text></View>
          ))}
        </View>
      ) : (
        <>
          <View style={s.plot} accessibilityLabel={`${unit} over time, highest ${format(max)}`}>
            <View style={[s.gridLine, { bottom: '50%' }]} />
            <View style={s.columns}>
              {data.map((d, i) => (
                <Pressable key={`${d.label}-${i}`} onPress={() => setSelected(i === selected ? null : i)} hitSlop={{ top: 40, bottom: 8 }}
                  accessibilityRole="button" accessibilityLabel={`${d.label}: ${format(d.value)}`} style={[s.columnSlot, { marginHorizontal: gap / 2 }]}>
                  <View style={[s.column, { height: `${Math.max(d.value > 0 ? 2 : 0, (d.value / max) * 100)}%`,
                    backgroundColor: selected == null || selected === i ? C.series1 : '#1d4f86' }]} />
                </Pressable>
              ))}
            </View>
          </View>
          <View style={s.axis}>
            <Text style={s.axisText}>{data[0].label}</Text>
            <Text style={s.axisText}>{data[data.length - 1].label}</Text>
          </View>
        </>
      )}
    </View>
  );
}

/** Ranked horizontal bars in one hue, with the label and value written out. */
export function BarList({ rows, emptyText }: { rows: { key: string; label: string; value: number; valueText: string; sub?: string }[]; emptyText: string }) {
  const max = Math.max(0, ...rows.map(r => r.value));
  if (!rows.length || max <= 0) return <Text style={s.empty}>{emptyText}</Text>;
  return (
    <View accessibilityRole="list">
      {rows.map(r => (
        <View key={r.key} style={{ marginTop: 12 }} accessible accessibilityLabel={`${r.label}: ${r.valueText}${r.sub ? `, ${r.sub}` : ''}`}>
          <View style={s.barHead}>
            <Text style={s.barLabel} numberOfLines={1}>{r.label}</Text>
            <Text style={s.barValue}>{r.valueText}</Text>
          </View>
          <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.max(1.5, (r.value / max) * 100)}%` }]} /></View>
          {!!r.sub && <Text style={s.barSub}>{r.sub}</Text>}
        </View>
      ))}
    </View>
  );
}

/** A two-part split (e.g. new vs returning) with a 2px gap, a legend and the numbers. */
export function SplitBar({ parts }: { parts: { label: string; value: number }[] }) {
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const colors = [C.series1, C.series2];
  if (total <= 0) return <Text style={s.empty}>No customers in this period.</Text>;
  return (
    <View>
      <View style={s.split} accessible accessibilityLabel={parts.map(p => `${p.label} ${p.value}`).join(', ')}>
        {parts.filter(p => p.value > 0).map((p, i, shown) => (
          <View key={p.label} style={{ flex: p.value, backgroundColor: colors[parts.indexOf(p)], marginRight: i < shown.length - 1 ? 2 : 0,
            borderTopLeftRadius: i === 0 ? 4 : 0, borderBottomLeftRadius: i === 0 ? 4 : 0,
            borderTopRightRadius: i === shown.length - 1 ? 4 : 0, borderBottomRightRadius: i === shown.length - 1 ? 4 : 0 }} />
        ))}
      </View>
      <View style={s.legend}>
        {parts.map((p, i) => (
          <View key={p.label} style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: colors[i] }]} />
            <Text style={s.legendText}>{p.label} <Text style={{ color: C.text, fontWeight: '700' }}>{p.value}</Text> ({Math.round((p.value / total) * 100)}%)</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Orders by weekday and hour. Tap a cell to read it. */
export function Heatmap({ grid }: { grid: { orders: number; level: number }[][] }) {
  const [cell, setCell] = React.useState<{ day: number; hour: number } | null>(null);
  const picked = cell ? grid[cell.day][cell.hour] : null;
  return (
    <View>
      <Text style={s.caption} accessibilityLiveRegion="polite">
        {picked && cell ? `${WEEKDAYS[cell.day]} ${hourLabel(cell.hour)} · ${picked.orders} order${picked.orders === 1 ? '' : 's'}` : 'Tap a square to see orders in that hour'}
      </Text>
      {grid.map((row, day) => (
        <View key={WEEKDAYS[day]} style={s.heatRow}>
          <Text style={s.heatDay}>{WEEKDAYS[day]}</Text>
          <View style={s.heatCells}>
            {row.map((c, hour) => (
              <Pressable key={hour} onPress={() => setCell({ day, hour })} accessibilityLabel={`${WEEKDAYS[day]} ${hourLabel(hour)}: ${c.orders} orders`}
                style={[s.heatCell, { backgroundColor: C.ramp[c.level] }, cell?.day === day && cell?.hour === hour && s.heatPicked]} />
            ))}
          </View>
        </View>
      ))}
      <View style={[s.heatRow, { marginTop: 2 }]}>
        <Text style={s.heatDay} />
        <View style={[s.heatCells, { justifyContent: 'space-between' }]}>
          {['00', '06', '12', '18', '23'].map(h => <Text key={h} style={s.axisText}>{h}</Text>)}
        </View>
      </View>
      <View style={[s.legend, { alignItems: 'center' }]}>
        <Text style={s.legendText}>Fewer</Text>
        {C.ramp.map(color => <View key={color} style={[s.swatch, { backgroundColor: color, marginHorizontal: 2 }]} />)}
        <Text style={s.legendText}>More orders</Text>
      </View>
    </View>
  );
}

/** Share of something that happened (e.g. tickets scanned of tickets sold). */
export function Meter({ label, part, whole, partLabel, wholeLabel }: { label: string; part: number; whole: number; partLabel: string; wholeLabel: string }) {
  const pct = whole > 0 ? Math.round((part / whole) * 100) : null;
  return (
    <View style={{ marginTop: 14 }} accessible accessibilityLabel={`${label}: ${part} ${partLabel} of ${whole} ${wholeLabel}${pct != null ? `, ${pct}%` : ''}`}>
      <View style={s.barHead}>
        <Text style={s.barLabel}>{label}</Text>
        <Text style={s.barValue}>{pct != null ? `${pct}%` : '—'}</Text>
      </View>
      <View style={s.barTrack}><View style={[s.barFill, { width: `${pct ?? 0}%` }]} /></View>
      <Text style={s.barSub}>{part} {partLabel} of {whole} {wholeLabel}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  tile: { flexBasis: '47%', flexGrow: 1, backgroundColor: C.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: C.line },
  tileLabel: { color: C.muted, fontSize: 13 },
  tileValue: { color: C.text, fontSize: 22, fontWeight: '800', marginTop: 4 },
  tileChange: { color: C.muted, fontSize: 12, marginTop: 4 },
  chartHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 },
  caption: { color: C.muted, fontSize: 13, flexShrink: 1 },
  link: { color: '#aaa3ff', fontWeight: '600' },
  plot: { height: 150, borderBottomWidth: 1, borderBottomColor: C.line, justifyContent: 'flex-end' },
  gridLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: C.line, opacity: 0.6 },
  columns: { flexDirection: 'row', alignItems: 'flex-end', height: '100%' },
  columnSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  column: { borderTopLeftRadius: 4, borderTopRightRadius: 4, minWidth: 1 },
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  axisText: { color: C.muted, fontSize: 11 },
  tableRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.line },
  tableCell: { color: C.text, fontSize: 13 },
  empty: { color: C.muted, marginTop: 8 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  barLabel: { color: C.text, flex: 1 },
  barValue: { color: C.text, fontWeight: '700' },
  barTrack: { height: 8, backgroundColor: C.inset, borderRadius: 4, marginTop: 6, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: C.series1, borderRadius: 4 },
  barSub: { color: C.muted, fontSize: 12, marginTop: 4 },
  split: { flexDirection: 'row', height: 14, marginTop: 8 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  legendText: { color: C.muted, fontSize: 13 },
  heatRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  heatDay: { color: C.muted, fontSize: 11, width: 30 },
  heatCells: { flex: 1, flexDirection: 'row', gap: 2 },
  heatCell: { flex: 1, aspectRatio: 1, borderRadius: 2, maxHeight: 22 },
  heatPicked: { borderWidth: 1.5, borderColor: '#ffffff' },
});
