import React, { useMemo, useRef, useState } from 'react';
import { View, Text, Image, PanResponder, StyleSheet, TouchableOpacity, Platform, LayoutChangeEvent } from 'react-native';

// Zero-dependency signature pad (works on iOS, Android and web).
// Output is an SVG data URL (data:image/svg+xml;...), which the KEW.PS-8 form and the
// web admin portal render through a normal <img>, so no extra packages are required.

type Pt = { x: number; y: number };

const STROKE = '#5138a1';
const MIN_DIST = 2.5;

function toSvgDataUrl(strokes: Pt[][], w: number, h: number): string {
  const d = strokes
    .filter((s) => s.length > 0)
    .map((s) => {
      if (s.length === 1) return `M${s[0].x.toFixed(1)} ${s[0].y.toFixed(1)}l0.1 0.1`;
      return 'M' + s.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L');
    })
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}" viewBox="0 0 ${Math.round(w)} ${Math.round(h)}">` +
    `<path d="${d}" fill="none" stroke="${STROKE}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export default function SignaturePad({
  value,
  onChange,
  onDrawingChange,
  height = 160,
}: {
  value: string;
  onChange: (dataUrl: string) => void;
  onDrawingChange?: (drawing: boolean) => void; // lets the parent lock scrolling while drawing
  height?: number;
}) {
  const [size, setSize] = useState({ w: 300, h: height });
  const [strokes, setStrokes] = useState<Pt[][]>([]);
  const strokesRef = useRef<Pt[][]>([]);
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const commit = (next: Pt[][]) => {
    strokesRef.current = next;
    setStrokes(next);
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          onDrawingChange?.(true);
          const { locationX, locationY } = e.nativeEvent;
          commit([...strokesRef.current, [{ x: locationX, y: locationY }]]);
        },
        onPanResponderMove: (e) => {
          const { locationX, locationY } = e.nativeEvent;
          const cur = strokesRef.current;
          if (cur.length === 0) return;
          const last = cur[cur.length - 1];
          const prev = last[last.length - 1];
          if (Math.hypot(locationX - prev.x, locationY - prev.y) < MIN_DIST) return;
          const updated = [...cur.slice(0, -1), [...last, { x: locationX, y: locationY }]];
          commit(updated);
        },
        onPanResponderRelease: () => {
          onDrawingChange?.(false);
          onChange(toSvgDataUrl(strokesRef.current, sizeRef.current.w, sizeRef.current.h));
        },
        onPanResponderTerminate: () => {
          onDrawingChange?.(false);
          onChange(toSvgDataUrl(strokesRef.current, sizeRef.current.w, sizeRef.current.h));
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const clear = () => {
    commit([]);
    onChange('');
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    setSize({ w: width, h });
  };

  // Segments for live preview while drawing
  const segments: { key: string; left: number; top: number; len: number; angle: number }[] = [];
  strokes.forEach((s, si) => {
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1];
      const b = s[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      segments.push({
        key: `${si}-${i}`,
        left: (a.x + b.x) / 2 - len / 2,
        top: (a.y + b.y) / 2 - 1.25,
        len,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
      });
    }
  });

  const hasStrokes = strokes.some((s) => s.length > 0);
  // A saved signature (loaded from profile) with no new strokes: show it as an image.
  const showSaved = !hasStrokes && !!value;

  return (
    <View>
      <View
        style={[styles.pad, { height }, Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none' } as any) : null]}
        onLayout={onLayout}
        {...responder.panHandlers}
      >
        {showSaved && <SavedImage uri={value} />}
        {segments.map((s) => (
          <View
            key={s.key}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: s.left,
              top: s.top,
              width: s.len,
              height: 2.5,
              borderRadius: 2,
              backgroundColor: STROKE,
              transform: [{ rotate: `${s.angle}rad` }],
            }}
          />
        ))}
        {!hasStrokes && !value && (
          <Text pointerEvents="none" style={styles.placeholder}>
            Lukis tandatangan anda di sini
          </Text>
        )}
      </View>
      <TouchableOpacity onPress={clear} style={styles.clearBtn}>
        <Text style={styles.clearText}>Padam Tandatangan</Text>
      </TouchableOpacity>
    </View>
  );
}

function SavedImage({ uri }: { uri: string }) {
  const src = uri.startsWith('data:image') ? uri : `data:image/png;base64,${uri}`;
  return <Image source={{ uri: src }} style={StyleSheet.absoluteFill} resizeMode="contain" pointerEvents="none" />;
}

const styles = StyleSheet.create({
  pad: {
    backgroundColor: '#ffffff',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#c4b5fd',
    borderRadius: 14,
    overflow: 'hidden',
  },
  placeholder: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    textAlign: 'center',
    textAlignVertical: 'center',
    lineHeight: 160,
    color: '#9ca3af',
    fontSize: 13,
  },
  clearBtn: { alignSelf: 'flex-end', marginTop: 8, paddingVertical: 4, paddingHorizontal: 10 },
  clearText: { color: '#dc2626', fontSize: 12, fontWeight: '700' },
});
