import { describe, expect, it } from 'vitest';
import {
  calculateFitZoom,
  calculateCenteredPan,
  calculateSvgScale,
  clientPointToWorld,
  measuredNodeWorldCenter,
  readEditorViewportPreference,
  resolveResponsiveViewBox,
  resolveViewportWorldRect,
  resolveVisibleCanvasRect,
  writeEditorViewportPreference,
  type RectLike,
} from './editorViewport';

const rect = (left: number, top: number, width: number, height: number): RectLike => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

describe('editor viewport geometry', () => {
  it('keeps the same physical world scale across desktop and mobile aspect ratios', () => {
    const desktop = rect(0, 0, 1400, 700);
    const mobile = rect(0, 0, 350, 700);
    const desktopViewBox = resolveResponsiveViewBox(desktop.width, desktop.height, 0.9);
    const mobileViewBox = resolveResponsiveViewBox(mobile.width, mobile.height, 0.9);

    expect(desktopViewBox.width / desktopViewBox.height).toBeCloseTo(2);
    expect(mobileViewBox.width / mobileViewBox.height).toBeCloseTo(0.5);
    expect(calculateSvgScale(desktop, 0.9)).toBeCloseTo(calculateSvgScale(mobile, 0.9));
  });

  it('fits bounds using the real canvas aspect ratio', () => {
    expect(calculateFitZoom({ width: 900, height: 300 }, { width: 1400, height: 700 })).toBeCloseTo(1.4);
    expect(calculateFitZoom({ width: 900, height: 300 }, { width: 390, height: 780 })).toBeCloseTo(0.433333, 5);
  });

  it('describes the visible world rectangle around pan for the minimap', () => {
    expect(resolveViewportWorldRect({ width: 390, height: 780 }, { x: 120, y: -40 }, 1)).toEqual({
      x: -75,
      y: -430,
      width: 390,
      height: 780,
    });
  });

  it('centers a node in the visible desktop canvas while preserving 90% zoom', () => {
    const canvas = rect(0, 60, 1000, 700);
    const visible = resolveVisibleCanvasRect(canvas, [
      { edge: 'right', rect: rect(680, 60, 320, 700) },
      { edge: 'bottom', rect: rect(790, 580, 196, 166) },
    ]);
    const zoom = 0.9;
    const world = { x: 420, y: 180 };
    const pan = calculateCenteredPan(world, canvas, visible, zoom);
    const scale = calculateSvgScale(canvas, zoom);
    const projected = {
      x: canvas.left + canvas.width / 2 + (world.x - pan.x) * scale,
      y: canvas.top + canvas.height / 2 + (world.y - pan.y) * scale,
    };
    expect(zoom).toBe(0.9);
    expect(projected.x).toBeCloseTo(visible.left + visible.width / 2, 6);
    expect(projected.y).toBeCloseTo(visible.top + visible.height / 2, 6);
  });

  it('uses a bottom-sheet safe area on mobile but ignores a corner-only minimap', () => {
    const canvas = rect(0, 60, 390, 784);
    const visible = resolveVisibleCanvasRect(canvas, [
      { edge: 'bottom', rect: rect(0, 554, 390, 290) },
      { edge: 'bottom', rect: rect(186, 674, 196, 162) },
    ]);
    expect(visible.bottom).toBe(542);
    expect(visible.left).toBe(0);
    expect(visible.right).toBe(390);
    const pan = calculateCenteredPan({ x: 230, y: 90 }, canvas, visible, 0.9);
    const scale = calculateSvgScale(canvas, 0.9);
    const projectedY = canvas.top + canvas.height / 2 + (90 - pan.y) * scale;
    expect(projectedY).toBeCloseTo(visible.top + visible.height / 2, 6);
  });

  it('converts client points in a responsive viewBox without narrow-screen letterboxing', () => {
    const svg = rect(10, 20, 390, 700);
    const center = clientPointToWorld({ x: 205, y: 370 }, svg, { x: 45, y: -30 }, 0.9);
    expect(center).toEqual({ x: 45, y: -30 });
    const right = clientPointToWorld({ x: 400, y: 370 }, svg, { x: 45, y: -30 }, 0.9);
    expect(right.x).toBeGreaterThan(center.x);
    expect(right.y).toBe(center.y);
  });

  it('stores a valid viewport per map and rejects malformed preferences', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    writeEditorViewportPreference('map-a', { pan: { x: 120, y: -45 }, zoom: 1.25 }, storage);
    expect(readEditorViewportPreference('map-a', storage)).toEqual({ pan: { x: 120, y: -45 }, zoom: 1.25 });
    values.set('peta-editor-viewport:anonymous:map-b', '{"pan":{"x":null,"y":0},"zoom":9}');
    expect(readEditorViewportPreference('map-b', storage)).toBeNull();
  });

  it('isolates the same map viewport between users', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    writeEditorViewportPreference('map-shared', { pan: { x: 10, y: 20 }, zoom: 1 }, storage, 'user-a');
    writeEditorViewportPreference('map-shared', { pan: { x: -30, y: 5 }, zoom: 0.8 }, storage, 'user-b');

    expect(readEditorViewportPreference('map-shared', storage, 'user-a')?.pan).toEqual({ x: 10, y: 20 });
    expect(readEditorViewportPreference('map-shared', storage, 'user-b')?.pan).toEqual({ x: -30, y: 5 });
    expect(readEditorViewportPreference('map-shared', storage, 'anonymous')).toBeNull();
  });

  it('uses measured SVG bounds to derive the actual node center', () => {
    const center = measuredNodeWorldCenter(
      { x: 300, y: 200 },
      { width: 200, height: 80 },
      { x: 4, y: 2, width: 208, height: 84 },
    );
    expect(center).toEqual({ x: 308, y: 204 });
  });
});
