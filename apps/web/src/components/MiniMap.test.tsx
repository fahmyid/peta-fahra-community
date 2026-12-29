// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { createRoot as createMapRoot } from '@peta/document-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniMap } from './MiniMap';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('MiniMap responsive navigation', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('moves by a fraction of the responsive world viewport', async () => {
    const onNavigate = vi.fn();
    const document = createMapRoot('map_minimap', 'Peta Mini');
    await act(async () => {
      root.render(
        <MiniMap
          doc={document}
          pan={{ x: 120, y: -40 }}
          zoom={1}
          containerWidth={390}
          containerHeight={780}
          onNavigate={onNavigate}
        />,
      );
    });

    const moveRight = host.querySelector<HTMLButtonElement>('button[aria-label="Geser tampilan ke kanan"]')!;
    await act(async () => moveRight.click());
    expect(onNavigate).toHaveBeenCalledWith({ x: 217.5, y: -40 });
  });

  it('maps a pointer target directly to the new world center', async () => {
    const onNavigate = vi.fn();
    const document = createMapRoot('map_minimap_click', 'Peta Mini');
    await act(async () => {
      root.render(
        <MiniMap
          doc={document}
          pan={{ x: 0, y: 0 }}
          zoom={1}
          containerWidth={1000}
          containerHeight={700}
          onNavigate={onNavigate}
        />,
      );
    });

    const svg = host.querySelector<SVGSVGElement>('.minimap-svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 180,
      bottom: 110,
      width: 180,
      height: 110,
      toJSON: () => ({}),
    });
    await act(async () => svg.dispatchEvent(new MouseEvent('click', {
      clientX: 90,
      clientY: 55,
      bubbles: true,
    })));

    expect(onNavigate).toHaveBeenCalledWith({ x: 0, y: 0 });
  });
});
