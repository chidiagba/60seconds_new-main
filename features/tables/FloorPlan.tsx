import React from 'react';
import { Animated, Image, PanResponder, Pressable, Text, View, type GestureResponderEvent } from 'react-native';
import { Users } from 'lucide-react-native';
import type { VenueArea, VenueTable } from './types';
import { FEATURE_KINDS, clamp, dragTo, tableSize, type FloorFeature, type TableShape, type TableState } from './floor';
import { money } from './format';
import { s } from './ui';

export type MapTable = Pick<VenueTable, 'id' | 'name' | 'map_x' | 'map_y' | 'map_color' | 'minimum_spend' | 'currency' | 'max_guests'> & { map_shape?: TableShape };
export type DraftTable = { name: string; x: number; y: number; shape: TableShape; seats: number };
type Mode = 'view' | 'arrange' | 'availability';

/** The landmarks every plan had before floors could be edited. */
export const DEFAULT_FEATURES: FloorFeature[] = [
  { id: 'bar', kind: 'bar', label: 'BAR', x: 86, y: 11, w: 20, h: 9 },
  { id: 'dj', kind: 'dj', label: 'DJ', x: 6, y: 48, w: 10, h: 20 },
  { id: 'dance', kind: 'dance_floor', label: 'DANCE FLOOR', x: 55, y: 52, w: 50, h: 24 },
  { id: 'entrance', kind: 'entrance', label: 'ENTRANCE', x: 50, y: 96, w: 30, h: 5 },
];

type Props = {
  tables: MapTable[];
  area?: Pick<VenueArea, 'features' | 'background_url' | 'background_opacity'> | null;
  mode?: Mode;
  selected?: string;
  /** View mode: tables guests cannot book at the chosen time. */
  unavailable?: string[];
  /** Availability mode: open, closed or booked for the chosen nights. */
  states?: Record<string, TableState>;
  drafts?: DraftTable[];
  onSelect?: (table: MapTable) => void;
  onPlace?: (x: number, y: number) => void;
  onMoveTable?: (id: string, x: number, y: number) => void;
  onMoveFeature?: (id: string, x: number, y: number) => void;
  onPressFeature?: (feature: FloorFeature) => void;
  /** Lets a parent ScrollView stop scrolling while something is dragged. */
  onDragStateChange?: (dragging: boolean) => void;
  /** In arrange mode, only these tables can be dragged (all when left out). */
  draggableIds?: string[];
  showLegend?: boolean;
};

export function FloorPlan({
  tables, area, mode = 'view', selected, unavailable = [], states, drafts = [], onSelect, onPlace,
  onMoveTable, onMoveFeature, onPressFeature, onDragStateChange, draggableIds, showLegend = mode === 'view',
}: Props) {
  const [size, setSize] = React.useState({ width: 1, height: 1 });
  const [aspect, setAspect] = React.useState(0.75);
  const features = area?.features ?? DEFAULT_FEATURES;
  const background = area?.background_url;

  // With a layout picture the plan takes the picture's proportions, so positions read from it line up.
  React.useEffect(() => {
    if (!background) { setAspect(0.75); return; }
    let active = true;
    Image.getSize(background, (w, h) => { if (active && w > 0 && h > 0) setAspect(clamp(w / h, 0.5, 1.6)); }, () => undefined);
    return () => { active = false; };
  }, [background]);

  const arranging = mode === 'arrange';
  const place = onPlace ? (e: GestureResponderEvent) => onPlace(
    clamp(Math.round(e.nativeEvent.locationX / size.width * 1000) / 10, 3, 97),
    clamp(Math.round(e.nativeEvent.locationY / size.height * 1000) / 10, 3, 97)) : undefined;

  return <View>
    <Pressable accessibilityLabel={onPlace ? 'Tap to position your table' : 'Venue floor plan'}
      onLayout={e => setSize(e.nativeEvent.layout)} onPress={place}
      style={{ width: '100%', aspectRatio: aspect, backgroundColor: '#08080c', borderRadius: 20, borderWidth: 1, borderColor: '#30303b', overflow: 'hidden' }}>
      {background ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>
        <Image source={{ uri: background }} resizeMode="stretch" style={{ width: '100%', height: '100%', opacity: area?.background_opacity ?? 0.45 }} />
      </View> : null}

      {features.map(f => <Draggable key={f.id} x={f.x} y={f.y} size={size} min={0} max={100}
        enabled={arranging && !!onMoveFeature} onDragStateChange={onDragStateChange}
        onTap={onPressFeature && arranging ? () => onPressFeature(f) : undefined}
        onDrop={(x, y) => onMoveFeature?.(f.id, x, y)}
        style={{ position: 'absolute', left: `${f.x - f.w / 2}%`, top: `${f.y - f.h / 2}%`, width: `${f.w}%`, height: `${f.h}%` }}>
        <Landmark feature={f} />
      </Draggable>)}

      {drafts.map((d, i) => {
        const dims = tableSize(d.shape);
        return <View key={`draft-${i}`} pointerEvents="none" style={{ position: 'absolute', left: `${d.x}%`, top: `${d.y}%`, width: dims.w, height: dims.h, marginLeft: -dims.w / 2, marginTop: -dims.h / 2, borderRadius: dims.radius, borderWidth: 2, borderStyle: 'dashed', borderColor: '#fff', backgroundColor: '#ffffff22', justifyContent: 'center', alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{d.name}</Text>
          <Text style={{ color: '#fff', fontSize: 10 }}>{d.seats}</Text>
        </View>;
      })}

      {tables.map(t => {
        const dims = tableSize(t.map_shape);
        const state = states?.[t.id];
        const disabled = mode === 'view' && unavailable.includes(t.id);
        const closed = state === 'closed';
        const booked = state === 'booked';
        const fill = disabled || closed ? '#3a3a46' : t.map_color;
        const ink = disabled || closed ? '#c4c4cf' : '#16131b';
        const caption = disabled ? 'Booked' : closed ? 'Closed' : booked ? 'Booked' : null;
        const isSelected = selected === t.id;
        const label = `${t.name}, up to ${t.max_guests} guests, ${money(t.minimum_spend, t.currency) ?? 'no minimum spend'}${caption ? `, ${caption.toLowerCase()}` : ''}`;
        return <Draggable key={t.id} x={t.map_x} y={t.map_y} size={size} enabled={arranging && !!onMoveTable && (!draggableIds || draggableIds.includes(t.id))}
          onDragStateChange={onDragStateChange} onDrop={(x, y) => onMoveTable?.(t.id, x, y)}
          onTap={disabled || (onPlace && !arranging) || !onSelect ? undefined : () => onSelect(t)} accessibilityLabel={label}
          accessibilityState={{ selected: isSelected, disabled }}
          style={{ position: 'absolute', left: `${t.map_x}%`, top: `${t.map_y}%`, width: dims.w, height: dims.h, marginLeft: -dims.w / 2, marginTop: -dims.h / 2 }}>
          <View style={{ flex: 1, borderRadius: dims.radius, backgroundColor: fill, opacity: booked ? 0.75 : 1,
            borderWidth: isSelected || booked ? 3 : t.map_shape === 'booth' ? 0 : 1, borderTopWidth: t.map_shape === 'booth' ? 6 : isSelected || booked ? 3 : 1,
            borderColor: isSelected ? '#fff' : booked ? '#ff5a5a' : closed ? '#6a6a78' : t.map_shape === 'booth' ? '#00000055' : '#ffffff44',
            borderStyle: closed ? 'dashed' : 'solid', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 3 }}>
            <Text numberOfLines={1} style={{ color: ink, fontWeight: '800', fontSize: 12 }}>{t.name}</Text>
            {caption ? <Text style={{ fontSize: 10, fontWeight: '700', color: booked ? '#16131b' : ink }}>{caption}</Text>
              : <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}><Users size={10} color={ink} /><Text style={{ fontSize: 10, color: ink }}>{t.max_guests}</Text></View>}
          </View>
        </Draggable>;
      })}
    </Pressable>
    {arranging && !onPlace && <Text style={[s.muted, { marginTop: 10 }]}>Drag tables and landmarks to move them · tap a table for options</Text>}
    {showLegend && <>
      <Text style={[s.muted, { marginTop: 10 }]}>Tap a table to select it · Grey = unavailable</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 10 }}>
        {Array.from(new Map(tables.map(t => [`${t.map_color}-${t.currency}-${t.minimum_spend}`, t])).values()).map(t =>
          <Text key={`${t.map_color}-${t.currency}-${t.minimum_spend}`} style={{ color: t.map_color }}>{'●'} {money(t.minimum_spend, t.currency) ? `${money(t.minimum_spend, t.currency)} minimum spend` : 'No minimum spend'}</Text>)}
      </View>
    </>}
  </View>;
}

function Landmark({ feature: f }: { feature: FloorFeature }) {
  const base = { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, borderRadius: 14 };
  const text = (color: string, spacing = 0) => <Text numberOfLines={2} style={{ color, textAlign: 'center', letterSpacing: spacing, fontSize: 12, fontWeight: '600' }}>{f.label}</Text>;
  switch (f.kind) {
    case 'bar': return <View style={[base, { borderWidth: 2, borderColor: '#dd5adb' }]}>{text('#f390eb')}</View>;
    case 'dj': return <View style={[base, { backgroundColor: '#24242e' }]}>{text('#aaa')}</View>;
    case 'dance_floor': return <View style={[base, { borderWidth: 1, borderColor: '#ffffff14', borderStyle: 'dashed' }]}>{text('#656575', 3)}</View>;
    case 'entrance': return <View style={base}>{text('#888')}</View>;
    case 'stage': return <View style={[base, { backgroundColor: '#251c3a', borderWidth: 1, borderColor: '#7c5cff' }]}>{text('#b9a6ff', 2)}</View>;
    default: return <View style={[base, { borderWidth: 1, borderColor: '#3a3a46', backgroundColor: '#14141b' }]}>{text('#9a9aab')}</View>;
  }
}

/** A marker that can be dragged in arrange mode and tapped otherwise. */
export function Draggable(props: {
  x: number; y: number; size: { width: number; height: number }; enabled: boolean; min?: number; max?: number;
  onDrop: (x: number, y: number) => void; onTap?: () => void; onDragStateChange?: (dragging: boolean) => void;
  style: object; children: React.ReactNode; accessibilityLabel?: string; accessibilityState?: object;
}) {
  const pan = React.useRef(new Animated.ValueXY()).current;
  const latest = React.useRef(props);
  latest.current = props;
  const responder = React.useMemo(() => {
    const finish = (dx: number, dy: number, drop: boolean) => {
      const p = latest.current;
      p.onDragStateChange?.(false);
      if (Math.abs(dx) + Math.abs(dy) < 6) { pan.setValue({ x: 0, y: 0 }); if (drop) p.onTap?.(); return; }
      if (drop) {
        const next = dragTo({ x: p.x, y: p.y }, dx, dy, p.size, p.min ?? 3, p.max ?? 97);
        p.onDrop(next.x, next.y);
      }
      requestAnimationFrame(() => pan.setValue({ x: 0, y: 0 }));
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enabled,
      onMoveShouldSetPanResponder: (_, g) => latest.current.enabled && Math.abs(g.dx) + Math.abs(g.dy) > 2,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: () => latest.current.onDragStateChange?.(true),
      onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
      onPanResponderRelease: (_, g) => finish(g.dx, g.dy, true),
      onPanResponderTerminate: (_, g) => finish(g.dx, g.dy, false),
    });
  }, [pan]);

  if (!props.enabled) {
    return <Pressable accessibilityRole={props.onTap ? 'button' : undefined} accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState} disabled={!props.onTap} onPress={props.onTap}
      pointerEvents={props.onTap ? 'auto' : 'none'} style={props.style}>{props.children}</Pressable>;
  }
  return <Animated.View {...responder.panHandlers} accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ? `${props.accessibilityLabel}. Drag to move` : 'Drag to move'}
    style={[props.style, { transform: pan.getTranslateTransform(), zIndex: 2 }]}>{props.children}</Animated.View>;
}

export { FEATURE_KINDS };
