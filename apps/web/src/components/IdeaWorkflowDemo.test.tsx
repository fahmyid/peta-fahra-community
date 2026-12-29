// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdeaWorkflowDemo } from './IdeaWorkflowDemo';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;
let frameId = 0;
let frames: Map<number, FrameRequestCallback>;
let fine: MediaQueryList;
let reduced: MediaQueryList;
let resizeCallbacks: Set<ResizeObserverCallback>;
const mediaListeners = new Map<string, Set<EventListener>>();

function media(query: string, matches: boolean): MediaQueryList {
  const listeners = new Set<EventListener>();
  mediaListeners.set(query, listeners);
  return { matches, media: query, onchange: null, addEventListener: vi.fn((_type, listener) => listeners.add(listener as EventListener)), removeEventListener: vi.fn((_type, listener) => listeners.delete(listener as EventListener)), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() } as unknown as MediaQueryList;
}

function move(scene: Element, clientX: number, clientY: number, pointerType = 'mouse') {
  const event = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  scene.dispatchEvent(event);
}

function flushFrames() {
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach((callback) => callback(0));
}

function stageButton(label: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.idea-workflow-stages button')].find((item) => item.textContent?.endsWith(label));
  if (!button) throw new Error(`Missing stage ${label}`);
  return button;
}

function sceneRect(): DOMRect {
  return { left: 10, top: 20, right: 410, bottom: 320, width: 400, height: 300, x: 10, y: 20, toJSON: () => ({}) } as DOMRect;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  frames = new Map();
  frameId = 0;
  resizeCallbacks = new Set();
  fine = media('(hover: hover) and (pointer: fine)', true);
  reduced = media('(prefers-reduced-motion: reduce)', false);
  vi.stubGlobal('matchMedia', vi.fn((query: string) => query === fine.media ? fine : reduced));
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.add(callback); }
    observe() {}
    disconnect() { resizeCallbacks.clear(); }
  });
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  mediaListeners.clear();
});

describe('IdeaWorkflowDemo local progression', () => {
  it('lets the user build an idea into steps and a share illustration without persistence or timers', () => {
    vi.useFakeTimers();
    const write = vi.spyOn(Storage.prototype, 'setItem');
    act(() => root.render(<IdeaWorkflowDemo />));
    expect(host.textContent).toContain('Contoh interaktif');
    expect(host.querySelector('figure')?.getAttribute('data-step')).toBe('idea');
    expect(host.querySelectorAll('[data-idea-node]')).toHaveLength(3);
    expect(host.querySelectorAll('[data-idea-edge]')).toHaveLength(2);
    expect(host.textContent).toContain('Siapa yang diajak?');
    act(() => vi.advanceTimersByTime(30_000));
    expect(host.querySelector('figure')?.getAttribute('data-step')).toBe('idea');
    act(() => stageButton('Langkah').click());
    expect(host.textContent).toContain('Tentukan peserta');
    expect(stageButton('Langkah').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('.idea-workflow-stages button[aria-pressed="true"]')).toHaveLength(1);
    act(() => stageButton('Siap dibagikan').click());
    expect(host.querySelectorAll('[data-idea-node]')).toHaveLength(4);
    expect(host.querySelectorAll('[data-idea-edge]')).toHaveLength(3);
    expect(host.textContent).toContain('tidak menyimpan perubahan atau membuat tautan');
    expect(host.querySelector('a')).toBeNull();
    expect(write).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>('.idea-workflow-replay')!.click());
    expect(host.querySelector('figure')?.getAttribute('data-step')).toBe('idea');
  });

  it('starts compact login fully built and keeps manual controls available while paused', () => {
    act(() => root.render(<IdeaWorkflowDemo compact paused />));
    expect(host.querySelector('figure')?.getAttribute('data-step')).toBe('share');
    expect(host.querySelector('[data-idea-node="share"]')).not.toBeNull();
    act(() => stageButton('Ide').click());
    expect(host.querySelector('figure')?.getAttribute('data-step')).toBe('idea');
    expect(stageButton('Ide').getAttribute('aria-pressed')).toBe('true');
  });

  it('measures actual HTML cards and updates connecting paths after a resize', () => {
    let width = 600;
    const boxes: Record<string, { left: number; top: number; width: number; height: number }> = {
      root: { left: 20, top: 100, width: 240, height: 140 },
      people: { left: 350, top: 20, width: 230, height: 140 },
      material: { left: 350, top: 180, width: 230, height: 140 },
      share: { left: 350, top: 350, width: 230, height: 70 },
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = this.classList.contains('idea-workflow-art') ? { left: 0, top: 0, width, height: 440 } : boxes[this.dataset.ideaNode ?? ''] ?? { left: 0, top: 0, width: 0, height: 0 };
      return { ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => ({}) } as DOMRect;
    });
    act(() => root.render(<IdeaWorkflowDemo compact />));
    expect(host.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 600 440');
    expect(host.querySelector('[data-idea-edge="root-people"]')?.getAttribute('d')).toBe('M 252 170 C 305 170 305 90 358 90');
    expect(host.querySelector('[data-idea-edge="material-share"]')?.getAttribute('d')).toBe('M 465 312 C 465 335 465 335 465 358');
    width = 720;
    boxes.people!.left = 400;
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(host.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 720 440');
    expect(host.querySelector('[data-idea-edge="root-people"]')?.getAttribute('d')).toContain('408 90');
  });
});

describe('IdeaWorkflowDemo bounded motion', () => {
  it('batches pointer work into one frame, clamps both axes to 8px, and never rerenders React per pointer', () => {
    const render = vi.fn();
    act(() => root.render(<Profiler id="demo" onRender={render}><IdeaWorkflowDemo /></Profiler>));
    const count = render.mock.calls.length;
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    act(() => {
      for (let index = 0; index < 100; index += 1) move(scene, 9999, -9999);
      expect(frames.size).toBe(1);
      flushFrames();
    });
    const x = Number.parseFloat(scene.style.getPropertyValue('--idea-pointer-x'));
    const y = Number.parseFloat(scene.style.getPropertyValue('--idea-pointer-y'));
    expect(x).toBeGreaterThan(0);
    expect(y).toBeLessThan(0);
    expect(Math.hypot(x, y)).toBeLessThanOrEqual(8.01);
    expect(render).toHaveBeenCalledTimes(count);
    expect(host.querySelector('.idea-workflow-art')?.contains(host.querySelector('.idea-workflow-stages'))).toBe(false);
  });

  it.each(['reduced', 'coarse', 'touch', 'missing media'])('keeps manual stages usable with parallax disabled for %s', (condition) => {
    if (condition === 'reduced') Object.defineProperty(reduced, 'matches', { value: true });
    if (condition === 'coarse') Object.defineProperty(fine, 'matches', { value: false });
    if (condition === 'missing media') vi.stubGlobal('matchMedia', undefined);
    act(() => root.render(<IdeaWorkflowDemo />));
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    act(() => move(scene, 410, 320, condition === 'touch' ? 'touch' : 'mouse'));
    expect(frames.size).toBe(0);
    expect(scene.style.getPropertyValue('--idea-pointer-x')).toBe('0px');
    act(() => stageButton('Langkah').click());
    expect(stageButton('Langkah').getAttribute('aria-pressed')).toBe('true');
  });

  it('resets pending movement on leave, blur, hidden, pause, and motion preference changes', () => {
    act(() => root.render(<IdeaWorkflowDemo />));
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    const enqueue = () => act(() => move(scene, 410, 320));
    enqueue();
    act(() => scene.dispatchEvent(new Event('pointerleave')));
    expect(frames.size).toBe(0);
    expect(scene.style.getPropertyValue('--idea-pointer-x')).toBe('0px');
    enqueue();
    act(() => { flushFrames(); window.dispatchEvent(new Event('blur')); });
    expect(scene.style.getPropertyValue('--idea-pointer-y')).toBe('0px');
    enqueue();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(frames.size).toBe(0);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    enqueue();
    act(() => mediaListeners.get(reduced.media)!.forEach((listener) => listener(new Event('change'))));
    expect(frames.size).toBe(0);
    enqueue();
    act(() => root.render(<IdeaWorkflowDemo paused />));
    expect(frames.size).toBe(0);
    act(() => move(scene, 410, 320));
    expect(frames.size).toBe(0);
    expect(scene.style.getPropertyValue('--idea-pointer-y')).toBe('0px');
  });

  it('cancels queued work and removes scene/media listeners on unmount', () => {
    act(() => root.render(<IdeaWorkflowDemo />));
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    act(() => move(scene, 410, 320));
    expect(frames.size).toBe(1);
    act(() => root.render(null));
    expect(frames.size).toBe(0);
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect([...mediaListeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
    act(() => move(scene, 410, 320));
    expect(frames.size).toBe(0);
  });

  it('pauses movement while demo controls have focus and still accepts manual stages', () => {
    act(() => root.render(<IdeaWorkflowDemo />));
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    act(() => move(scene, 410, 320));
    expect(frames.size).toBe(1);
    act(() => stageButton('Langkah').focus());
    expect(frames.size).toBe(0);
    expect(scene.style.getPropertyValue('--idea-pointer-x')).toBe('0px');
    act(() => { stageButton('Langkah').click(); move(scene, 410, 320); });
    expect(stageButton('Langkah').getAttribute('aria-pressed')).toBe('true');
    expect(frames.size).toBe(0);
    act(() => { stageButton('Langkah').blur(); move(scene, 410, 320); });
    expect(frames.size).toBe(1);
  });

  it('keeps mouse-focused stages responsive and resets on keyboard handoff without swallowing native keys', () => {
    act(() => root.render(<IdeaWorkflowDemo />));
    const scene = host.querySelector<HTMLDivElement>('.idea-workflow-scene')!;
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue(sceneRect());
    const control = stageButton('Langkah');
    const focusVisible = vi.spyOn(control, 'matches').mockReturnValue(false);
    act(() => { control.focus(); control.click(); move(scene, 410, 320); });
    expect(frames.size).toBe(1);
    act(() => flushFrames());
    expect(Number.parseFloat(scene.style.getPropertyValue('--idea-pointer-x'))).toBeGreaterThan(0);
    focusVisible.mockReturnValue(true);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => control.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(false);
    expect(scene.style.getPropertyValue('--idea-pointer-x')).toBe('0px');
    act(() => move(scene, 410, 320));
    expect(frames.size).toBe(0);
    expect(stageButton('Langkah').getAttribute('aria-pressed')).toBe('true');
  });
});
