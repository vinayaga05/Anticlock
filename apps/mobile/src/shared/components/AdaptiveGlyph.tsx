import React, { useEffect, useRef, useState } from 'react';
import { AppState, NativeModules, Platform, View, findNodeHandle } from 'react-native';

type Region = { x: number; y: number; size: number; tag?: number };
type Probe = { measure: (done: (region: Region | null) => void) => void; update: (value: number) => void };
const bridge = NativeModules.KnockGlyphContrast as {
  sample(regions: Region[]): Promise<(number | null)[]>;
} | undefined;
const probes = new Set<Probe>();
let timer: ReturnType<typeof setInterval> | undefined;
let sampling = false;

function sample() {
  if (!bridge || sampling || AppState.currentState !== 'active') return;
  sampling = true;
  const measured: { probe: Probe; region: Region }[] = [];
  let remaining = probes.size;
  if (!remaining) {
    sampling = false;
    return;
  }
  // A removed native view may never call back from measureInWindow.
  let measuring = true;
  const timeout = setTimeout(finish, 100);
  function finish() {
    clearTimeout(timeout);
    measuring = false;
    if (!measured.length || AppState.currentState !== 'active') {
      sampling = false;
      return;
    }
    bridge!.sample(measured.map(item => item.region)).then(values => {
      if (AppState.currentState !== 'active') return;
      measured.forEach(({ probe }, index) => {
        const value = values[index];
        if (typeof value === 'number' && probes.has(probe)) probe.update(value);
      });
    }).catch(() => undefined).finally(() => { sampling = false; });
  }
  for (const probe of [...probes]) {
    probe.measure(region => {
      if (!measuring) return;
      if (region) measured.push({ probe, region });
      if (--remaining === 0) finish();
    });
  }
}

export function glyphInk(luminance: number): '#000' | '#fff' | null {
  if (luminance >= 0.56) return '#000';
  if (luminance <= 0.44) return '#fff';
  return null;
}

export function AdaptiveGlyph({ enabled = true, fallback, children }: {
  enabled?: boolean;
  fallback: string;
  children: (ink: string) => React.ReactNode;
}) {
  const nativeView = useRef<View>(null);
  const [ink, setInk] = useState<string>();
  useEffect(() => {
    if (!bridge || !enabled) return;
    let current: string | undefined;
    let candidate: string | null = null;
    setInk(undefined);
    const probe: Probe = {
      measure: done => {
        if (!nativeView.current) return done(null);
        if (Platform.OS === 'android') {
          const tag = findNodeHandle(nativeView.current);
          return done(tag == null ? null : { x: 0, y: 0, size: 0, tag });
        }
        nativeView.current.measureInWindow((x, y, width, height) =>
          done(width > 0 && height > 0
            ? { x: x + width / 2, y: y + height / 2, size: Math.max(width, height) }
            : null));
      },
      update: value => {
        const next = glyphInk(value);
        if (next === current) {
          candidate = null;
          return;
        }
        if (next && next === candidate) {
          current = next;
          setInk(next);
          candidate = null;
        } else candidate = next;
      },
    };
    probes.add(probe);
    timer ??= setInterval(sample, 300);
    return () => {
      probes.delete(probe);
      if (!probes.size && timer) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  }, [enabled]);
  if (!enabled || !bridge) return <>{children(fallback)}</>;
  return <View ref={nativeView} collapsable={false} pointerEvents="none">{children(ink ?? fallback)}</View>;
}
