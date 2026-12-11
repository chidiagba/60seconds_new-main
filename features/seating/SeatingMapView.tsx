// A venue's seating plan picture with its sections drawn on top. Buyers tap a section;
// organisers editing a draft can drag sections into place.
import React from 'react';
import { Image, Text, View } from 'react-native';
import { Draggable } from '@/features/tables/FloorPlan';
import type { SeatSection } from './seats';

export type MapSection = SeatSection & { caption?: string; soldOut?: boolean; picked?: number; dimmed?: boolean };

export function SeatingMapView({ imageUrl, sections, onPressSection, onMoveSection, selectedKey }: {
  imageUrl: string;
  sections: MapSection[];
  onPressSection?: (section: MapSection, index: number) => void;
  /** Editing a draft: sections can be dragged. */
  onMoveSection?: (index: number, x: number, y: number) => void;
  selectedKey?: string;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const [size, setSize] = React.useState({ width: 1, height: 1 });
  const [aspect, setAspect] = React.useState(4 / 3);
  React.useEffect(() => {
    let active = true;
    Image.getSize(imageUrl, (w, h) => { if (active && w > 0 && h > 0) setAspect(Math.min(2.2, Math.max(0.45, w / h))); }, () => undefined);
    return () => { active = false; };
  }, [imageUrl]);
  return <View onLayout={e => setSize(e.nativeEvent.layout)}
    style={{ width: '100%', aspectRatio: aspect, borderRadius: 16, overflow: 'hidden', backgroundColor: '#0b0b10', borderWidth: 1, borderColor: '#2A2A36' }}>
    <Image source={{ uri: imageUrl }} resizeMode="stretch" style={{ position: 'absolute', width: '100%', height: '100%', opacity: 0.55 }} />
    {sections.map((s, i) => {
      const selected = selectedKey === s.key;
      const fill = s.soldOut ? '#3a3a46cc' : s.kind === 'standing' ? '#8c5cffaa' : '#22c3a6aa';
      return <Draggable key={s.id ?? `${s.key}-${i}`} x={s.x} y={s.y} size={size} min={0} max={100} enabled={!!onMoveSection}
        onDrop={(x, y) => onMoveSection?.(i, x, y)} onTap={onPressSection && !s.dimmed ? () => onPressSection(s, i) : undefined}
        accessibilityLabel={`${s.name}${s.caption ? `, ${s.caption}` : ''}${s.soldOut ? ', sold out' : ''}`}
        style={{ position: 'absolute', left: `${s.x - s.w / 2}%`, top: `${s.y - s.h / 2}%`, width: `${s.w}%`, height: `${s.h}%` }}>
        <View style={{ flex: 1, borderRadius: 6, backgroundColor: s.dimmed ? '#1a1a2280' : fill, borderWidth: selected ? 3 : 1,
          borderColor: selected ? '#fff' : '#ffffff55', justifyContent: 'center', alignItems: 'center', padding: 2 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: '#fff', fontWeight: '800', fontSize: 11 }}>{s.key}</Text>
          {!!s.caption && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: '#fff', fontSize: 9 }}>{s.caption}</Text>}
          {!!s.picked && <View style={{ position: 'absolute', top: -6, right: -6, backgroundColor: '#FF3B6B', borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800' }}>{s.picked}</Text>
          </View>}
        </View>
      </Draggable>;
    })}
  </View>;
}
