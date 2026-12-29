export const EDITOR_VIEWBOX_WIDTH = 1000;
export const EDITOR_VIEWBOX_HEIGHT = 700;
export const EDITOR_MIN_ZOOM = 0.2;
export const EDITOR_MAX_ZOOM = 3;

export interface EditorViewportPreference {
  pan: PointLike;
  zoom: number;
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface CanvasOccluder {
  edge: 'top' | 'right' | 'bottom' | 'left';
  rect: RectLike;
}

export interface PointLike {
  x: number;
  y: number;
}

const VIEWPORT_STORAGE_PREFIX = 'peta-editor-viewport:';

function viewportStorageKey(mapId: string, ownerId: string): string {
  return `${VIEWPORT_STORAGE_PREFIX}${encodeURIComponent(ownerId)}:${encodeURIComponent(mapId)}`;
}

export function resolveResponsiveViewBox(
  canvasWidth: number,
  canvasHeight: number,
  zoom: number,
): { width: number; height: number } {
  const safeZoom = Math.max(0.001, zoom);
  const fallbackAspect = EDITOR_VIEWBOX_WIDTH / EDITOR_VIEWBOX_HEIGHT;
  const width = canvasWidth > 0 ? canvasWidth : EDITOR_VIEWBOX_WIDTH;
  const height = canvasHeight > 0 ? canvasHeight : width / fallbackAspect;
  return { width: width / safeZoom, height: height / safeZoom };
}

export function calculateFitZoom(
  bounds: { width: number; height: number },
  canvas: { width: number; height: number },
  minZoom = 0.4,
  maxZoom = 1.4,
): number {
  const viewBox = resolveResponsiveViewBox(canvas.width, canvas.height, 1);
  const safeWidth = Math.max(1, bounds.width);
  const safeHeight = Math.max(1, bounds.height);
  return Math.max(minZoom, Math.min(maxZoom, viewBox.width / safeWidth, viewBox.height / safeHeight));
}

export function readEditorViewportPreference(
  mapId: string,
  storage?: Pick<Storage, 'getItem'> | null,
  ownerId = 'anonymous',
): EditorViewportPreference | null {
  if (!mapId || !ownerId) return null;
  try {
    const target = storage === undefined
      ? (typeof window === 'undefined' ? null : window.localStorage)
      : storage;
    if (!target) return null;
    const raw = target.getItem(viewportStorageKey(mapId, ownerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EditorViewportPreference>;
    const x = parsed.pan?.x;
    const y = parsed.pan?.y;
    const zoom = parsed.zoom;
    if (
      typeof x !== 'number' || !Number.isFinite(x)
      || typeof y !== 'number' || !Number.isFinite(y)
      || typeof zoom !== 'number' || !Number.isFinite(zoom)
      || zoom < EDITOR_MIN_ZOOM || zoom > EDITOR_MAX_ZOOM
    ) {
      return null;
    }
    return { pan: { x, y }, zoom };
  } catch {
    return null;
  }
}

export function writeEditorViewportPreference(
  mapId: string,
  viewport: EditorViewportPreference,
  storage?: Pick<Storage, 'setItem'> | null,
  ownerId = 'anonymous',
): void {
  if (!mapId || !ownerId) return;
  if (
    !Number.isFinite(viewport.pan.x)
    || !Number.isFinite(viewport.pan.y)
    || !Number.isFinite(viewport.zoom)
    || viewport.zoom < EDITOR_MIN_ZOOM
    || viewport.zoom > EDITOR_MAX_ZOOM
  ) {
    return;
  }
  try {
    const target = storage === undefined
      ? (typeof window === 'undefined' ? null : window.localStorage)
      : storage;
    if (!target) return;
    target.setItem(viewportStorageKey(mapId, ownerId), JSON.stringify(viewport));
  } catch {
    // Viewport persistence is a convenience; editing remains available.
  }
}

const intersects = (a: RectLike, b: RectLike) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Return the largest central rectangle that is not covered by an edge panel.
 * Corner controls (for example the minimap) are inspected but do not shrink
 * the center unless they actually cross its horizontal/vertical center band.
 */
export function resolveVisibleCanvasRect(
  canvas: RectLike,
  occluders: readonly CanvasOccluder[],
  margin = 12,
): RectLike {
  let left = canvas.left;
  let top = canvas.top;
  let right = canvas.right;
  let bottom = canvas.bottom;
  const centerX = canvas.left + canvas.width / 2;
  const centerY = canvas.top + canvas.height / 2;

  for (const occluder of occluders) {
    const rect = occluder.rect;
    if (!intersects(canvas, rect)) continue;
    if (occluder.edge === 'top' && rect.left <= centerX && rect.right >= centerX) {
      top = Math.max(top, Math.min(canvas.bottom, rect.bottom + margin));
    } else if (occluder.edge === 'bottom' && rect.left <= centerX && rect.right >= centerX) {
      bottom = Math.min(bottom, Math.max(canvas.top, rect.top - margin));
    } else if (occluder.edge === 'left' && rect.top <= centerY && rect.bottom >= centerY) {
      left = Math.max(left, Math.min(canvas.right, rect.right + margin));
    } else if (occluder.edge === 'right' && rect.top <= centerY && rect.bottom >= centerY) {
      right = Math.min(right, Math.max(canvas.left, rect.left - margin));
    }
  }

  if (right <= left) {
    const midpoint = Math.max(canvas.left, Math.min(canvas.right - 1, (left + right) / 2));
    left = midpoint;
    right = midpoint + 1;
  }
  if (bottom <= top) {
    const midpoint = Math.max(canvas.top, Math.min(canvas.bottom - 1, (top + bottom) / 2));
    top = midpoint;
    bottom = midpoint + 1;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function calculateSvgScale(svgRect: RectLike, zoom: number): number {
  const viewBox = resolveResponsiveViewBox(svgRect.width, svgRect.height, zoom);
  return Math.min(svgRect.width / viewBox.width, svgRect.height / viewBox.height);
}

export function resolveViewportWorldRect(
  canvas: { width: number; height: number },
  pan: PointLike,
  zoom: number,
): { x: number; y: number; width: number; height: number } {
  const viewBox = resolveResponsiveViewBox(canvas.width, canvas.height, zoom);
  return {
    x: pan.x - viewBox.width / 2,
    y: pan.y - viewBox.height / 2,
    width: viewBox.width,
    height: viewBox.height,
  };
}

/** Preserve zoom and place one world point at the center of the visible canvas. */
export function calculateCenteredPan(
  worldCenter: PointLike,
  svgRect: RectLike,
  visibleRect: RectLike,
  zoom: number,
): PointLike {
  const scale = calculateSvgScale(svgRect, zoom);
  const svgCenterX = svgRect.left + svgRect.width / 2;
  const svgCenterY = svgRect.top + svgRect.height / 2;
  const visibleCenterX = visibleRect.left + visibleRect.width / 2;
  const visibleCenterY = visibleRect.top + visibleRect.height / 2;
  return {
    x: worldCenter.x - (visibleCenterX - svgCenterX) / scale,
    y: worldCenter.y - (visibleCenterY - svgCenterY) / scale,
  };
}

/** Convert client coordinates using SVG's default xMidYMid meet behavior. */
export function clientPointToWorld(
  clientPoint: PointLike,
  svgRect: RectLike,
  pan: PointLike,
  zoom: number,
): PointLike {
  const scale = calculateSvgScale(svgRect, zoom);
  const svgCenterX = svgRect.left + svgRect.width / 2;
  const svgCenterY = svgRect.top + svgRect.height / 2;
  return {
    x: pan.x + (clientPoint.x - svgCenterX) / scale,
    y: pan.y + (clientPoint.y - svgCenterY) / scale,
  };
}

export function measuredNodeWorldCenter(
  storedCenter: PointLike,
  expectedSize: { width: number; height: number },
  measuredBounds: { x: number; y: number; width: number; height: number },
): PointLike {
  return {
    x: storedCenter.x - expectedSize.width / 2 + measuredBounds.x + measuredBounds.width / 2,
    y: storedCenter.y - expectedSize.height / 2 + measuredBounds.y + measuredBounds.height / 2,
  };
}
