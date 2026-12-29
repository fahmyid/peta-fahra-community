import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Drawing, MapDocument, MapNode, MapVisualTokens, Point } from '@peta/document-schema';
import {
  computeDocumentSceneBounds,
  computeNodeRenderDimensions,
  computeNodeTextLayout,
  resolveHierarchyConnectorGeometry,
  resolveHierarchyLineStyle,
  hierarchyLineDasharray,
  hierarchyLineHaloWidth,
  HIERARCHY_ARROW_MARKER,
  resolveEdgeColor,
  resolveFreeConnectorGeometry,
  resolveMapVisualTokens,
  resolveNodeEdgeColor,
  resolveNodeVisualStyle,
} from '@peta/document-schema';
import { ArrowLeft, Focus, Info, Maximize2, Minus, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  EDITOR_MAX_ZOOM,
  calculateFitZoom,
  resolveVisibleCanvasRect,
} from '../lib/editorViewport';
import { StoredDrawingMark, StoredNodeShape } from './StoredSvgRenderer';
import { useMapColorMode, type MapColorMode } from './useMapColorMode';
import { ReadonlyMapMinimap } from './ReadonlyMapMinimap';
import { ReadonlyNodeMedia } from './ReadonlyNodeMedia';
import { EditorCanvasMotif } from './EditorCanvasMotif';
import './readonly-canvas-motif.css';

export interface ReadonlyMapCanvasProps {
  doc: MapDocument;
  selectedNodeId?: string | null;
  onSelectNode?: (node: MapNode | null) => void;
  onOpenNodeDetails?: (node: MapNode) => void;
  onToggleNode?: (nodeId: string) => void;
  navigationRequest?: { nodeId: string; sequence: number } | undefined;
  detailsOpen?: boolean;
  attachmentUrls?: Readonly<Record<string, string>>;
  attachmentFailures?: readonly string[];
  onVisibleAttachmentIds?: (attachmentIds: string[]) => void;
  accessibleSummary?: readonly string[];
  className?: string;
  showOutline?: boolean;
  /** Collapsed branches temporarily opened by a viewer search or outline action. */
  expandedNodeIds?: ReadonlySet<string>;
  colorMode?: MapColorMode;
  showCanvasMotif?: boolean;
}

interface WorldBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ViewportSize {
  width: number;
  height: number;
}

interface RenderNode {
  source: MapNode;
  node: MapNode;
  dimensions: ReturnType<typeof computeNodeRenderDimensions>;
  textLayout: ReturnType<typeof computeNodeTextLayout>;
  visible: boolean;
}

interface PanGesture {
  mode: 'pan';
  pointerId: number;
  start: Point;
  startPan: Point;
  moved: boolean;
}

interface PinchGesture {
  mode: 'pinch';
  distance: number;
  zoom: number;
  anchor: Point;
}

type Gesture = PanGesture | PinchGesture | null;

const EMPTY_BOUNDS: WorldBounds = { x: -200, y: -140, width: 400, height: 280 };
const FALLBACK_VIEWPORT: ViewportSize = { width: 1000, height: 700 };
const MAP_PADDING = 72;
export const READONLY_MIN_ZOOM = 0.00001;
const CONTEXT_COLOR = '#5f6b7a';

interface CameraSnapshot { pan: Point; zoom: number; focusRootId: string | null }

export function clampReadonlyZoom(value: number): number {
  return Math.max(READONLY_MIN_ZOOM, Math.min(EDITOR_MAX_ZOOM, value));
}

function visibleNodeIds(doc: MapDocument, expandedNodeIds: ReadonlySet<string> = new Set()): Set<string> {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const result = new Set<string>();

  for (const node of doc.nodes) {
    let cursor: MapNode | undefined = node;
    const visited = new Set<string>();
    let visible = true;
    while (cursor?.parentId) {
      if (visited.has(cursor.id)) {
        visible = false;
        break;
      }
      visited.add(cursor.id);
      const parent = byId.get(cursor.parentId);
      if (!parent || (parent.collapsed && !expandedNodeIds.has(parent.id))) {
        visible = false;
        break;
      }
      cursor = parent;
    }
    if (visible) result.add(node.id);
  }
  return result;
}

export function getReadonlyVisibleNodeIds(doc: MapDocument, expandedNodeIds?: ReadonlySet<string>): string[] {
  return [...visibleNodeIds(doc, expandedNodeIds)];
}

function createRenderNodes(doc: MapDocument, expandedNodeIds?: ReadonlySet<string>): RenderNode[] {
  const visible = visibleNodeIds(doc, expandedNodeIds);
  return doc.nodes.map((source) => {
    const dimensions = computeNodeRenderDimensions(source);
    return {
      source,
      node: source,
      dimensions,
      textLayout: computeNodeTextLayout({ ...source, label: `${source.icon ? `${source.icon} ` : ''}${source.label || 'Tanpa judul'}` }, { width: dimensions.width, minHeight: dimensions.baseHeight }),
      visible: visible.has(source.id),
    };
  });
}

function drawingBounds(drawing: Drawing): WorldBounds {
  if ((drawing.type === 'freehand' || drawing.type === 'highlighter') && drawing.points?.length) {
    const xs = drawing.points.map((point) => point.x);
    const ys = drawing.points.map((point) => point.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    return {
      x: minX,
      y: minY,
      width: Math.max(1, Math.max(...xs) - minX),
      height: Math.max(1, Math.max(...ys) - minY),
    };
  }
  return {
    x: Math.min(drawing.x, drawing.x + drawing.width),
    y: Math.min(drawing.y, drawing.y + drawing.height),
    width: Math.max(1, Math.abs(drawing.width)),
    height: Math.max(1, Math.abs(drawing.height)),
  };
}

function intersects(first: WorldBounds, second: WorldBounds): boolean {
  return first.x <= second.x + second.width
    && first.x + first.width >= second.x
    && first.y <= second.y + second.height
    && first.y + first.height >= second.y;
}

export function getReadonlyDocumentBounds(doc: MapDocument, expandedNodeIds?: ReadonlySet<string>): WorldBounds {
  const scene = computeDocumentSceneBounds(doc, {
    visibleOnly: true,
    ...(expandedNodeIds ? { expandedNodeIds } : {}),
    includeDrawings: true,
    includeConnectors: true,
    padding: MAP_PADDING,
  });
  if (scene.width <= 0 || scene.height <= 0) return EMPTY_BOUNDS;
  return {
    x: scene.minX,
    y: scene.minY,
    width: Math.max(1, scene.width),
    height: Math.max(1, scene.height),
  };
}

function boundsCenter(bounds: WorldBounds): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function distance(first: Point, second: Point): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function midpoint(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function readonlyViewport(size: ViewportSize, pan: Point, zoom: number): WorldBounds {
  const width = size.width / clampReadonlyZoom(zoom);
  const height = size.height / clampReadonlyZoom(zoom);
  return { x: pan.x - width / 2, y: pan.y - height / 2, width, height };
}

function readonlyClientPoint(client: Point, rect: DOMRect, size: ViewportSize, pan: Point, zoom: number): Point {
  const viewport = readonlyViewport(size, pan, zoom);
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height);
  if (scale <= 0) return pan;
  return { x: pan.x + (client.x - rect.left - rect.width / 2) / scale, y: pan.y + (client.y - rect.top - rect.height / 2) / scale };
}

export function ReadonlyNodeShape({ item, selected, tokens }: { item: RenderNode; selected: boolean; tokens?: MapVisualTokens }): ReactNode {
  const { node, dimensions } = item;
  const visual = resolveNodeVisualStyle(node, tokens);
  const left = node.x - dimensions.width / 2;
  const top = node.y - dimensions.height / 2;
  return (
    <g>
      <StoredNodeShape
      surface="viewer"
      shape={node.style.shape}
      x={left}
      y={top}
      width={dimensions.width}
      height={dimensions.baseHeight}
      fill={node.style.shape === 'underline' ? 'transparent' : visual.surfaceColor}
      stroke={visual.borderColor}
      strokeWidth={visual.strokeWidth}
      />
      {selected && <rect className="readonly-map-selection-ring" x={left - 5} y={top - 5} width={dimensions.width + 10} height={dimensions.baseHeight + 10} rx="10" fill="none" stroke="var(--readonly-map-selection-boundary)" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    </g>
  );
}

function safeAttachmentUrl(attachmentUrls: Readonly<Record<string, string>> | undefined, attachmentId: string | undefined): string | null {
  if (!attachmentId) return null;
  const value = attachmentUrls?.[attachmentId]?.trim();
  if (!value || !/^(?:https?:|blob:|data:image\/|\/)/i.test(value)) return null;
  return value;
}

export function ReadonlyDrawingLayer({
  drawing,
  arrowMarkerId,
  attachmentUrls,
}: {
  drawing: Drawing;
  arrowMarkerId: string;
  attachmentUrls: Readonly<Record<string, string>> | undefined;
}) {
  return (
    <StoredDrawingMark
      surface="viewer"
      drawing={drawing}
      arrowMarkerId={arrowMarkerId}
      imageHref={safeAttachmentUrl(attachmentUrls, drawing.attachmentId)}
    />
  );
}

function OutlineTree({
  doc,
  visible,
  selectedNodeId,
  onSelect,
}: {
  doc: MapDocument;
  visible: Set<string>;
  selectedNodeId: string | null;
  onSelect: (node: MapNode) => void;
}) {
  const children = useMemo(() => {
    const grouped = new Map<string | null, MapNode[]>();
    for (const node of doc.nodes) {
      const group = grouped.get(node.parentId) ?? [];
      group.push(node);
      grouped.set(node.parentId, group);
    }
    for (const group of grouped.values()) group.sort((first, second) => first.order - second.order);
    return grouped;
  }, [doc.nodes]);

  const renderBranch = (parentId: string | null, depth: number): ReactNode => (
    children.get(parentId)?.map((node) => {
      const childCount = children.get(node.id)?.length ?? 0;
      return (
        <li key={node.id} className="readonly-map-outline-item">
          <button
            type="button"
            className={`readonly-map-outline-button${selectedNodeId === node.id ? ' is-selected' : ''}`}
            style={{ '--readonly-outline-depth': depth } as CSSProperties}
            aria-current={selectedNodeId === node.id ? 'true' : undefined}
            onClick={() => onSelect(node)}
          >
            <span>{node.label || 'Tanpa judul'}</span>
            {node.collapsed && childCount > 0 && <span className="readonly-map-outline-state">{childCount} cabang dilipat</span>}
            {!visible.has(node.id) && <span className="readonly-map-outline-state">Tersembunyi</span>}
          </button>
          {!node.collapsed && childCount > 0 && <ul>{renderBranch(node.id, depth + 1)}</ul>}
        </li>
      );
    }) ?? null
  );

  return <ul className="readonly-map-outline-tree">{renderBranch(null, 0)}</ul>;
}

export function ReadonlyMapCanvas({
  doc,
  selectedNodeId = null,
  onSelectNode,
  onOpenNodeDetails,
  onToggleNode,
  navigationRequest,
  detailsOpen = false,
  attachmentUrls,
  attachmentFailures,
  onVisibleAttachmentIds,
  accessibleSummary = [],
  className = '',
  showOutline = true,
  expandedNodeIds,
  colorMode,
  showCanvasMotif = false,
}: ReadonlyMapCanvasProps) {
  const mapColorMode = useMapColorMode(colorMode);
  const mapVisualTokens = useMemo(() => resolveMapVisualTokens(doc.theme, mapColorMode), [doc.theme, mapColorMode]);
  const frameRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture>(null);
  const fittedDocument = useRef<string | null>(null);
  const hasMeasuredViewport = useRef(false);
  const handledNavigation = useRef<string | null>(null);
  const suppressNodeTapUntil = useRef(0);
  const spaceHeld = useRef(false);
  const wheelHandler = useRef<(event: WheelEvent) => void>(() => undefined);
  const id = useId().replaceAll(':', '');
  const arrowMarkerId = `readonly-map-arrow-${id}`;
  const hierarchyArrowMarkerId = `readonly-map-hierarchy-arrow-${id}`;
  const semanticSummaryId = `readonly-map-semantic-summary-${id}`;
  const expandedNodeSignature = expandedNodeIds ? [...expandedNodeIds].sort().join('|') : '';
  const renderedNodes = useMemo(() => createRenderNodes(doc, expandedNodeIds), [doc, expandedNodeIds, expandedNodeSignature]);
  const renderedById = useMemo(() => new Map(renderedNodes.map((item) => [item.node.id, item])), [renderedNodes]);
  const sourceById = useMemo(() => new Map(doc.nodes.map((node) => [node.id, node])), [doc.nodes]);
  const visible = useMemo(() => visibleNodeIds(doc, expandedNodeIds), [doc, expandedNodeIds, expandedNodeSignature]);
  const bounds = useMemo(() => getReadonlyDocumentBounds(doc, expandedNodeIds), [doc, expandedNodeIds, expandedNodeSignature]);
  const [size, setSize] = useState<ViewportSize>(FALLBACK_VIEWPORT);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>(() => boundsCenter(bounds));
  const [query, setQuery] = useState('');
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [focusRootId, setFocusRootId] = useState<string | null>(null);
  const [cameraHistory, setCameraHistory] = useState<CameraSnapshot[]>([]);
  const viewportState = useRef({ pan, zoom, selectedNodeId, renderedById });
  useLayoutEffect(() => {
    viewportState.current = { pan, zoom, selectedNodeId, renderedById };
  }, [pan, renderedById, selectedNodeId, zoom]);
  const selectedNode = selectedNodeId ? sourceById.get(selectedNodeId) : undefined;
  const childrenById = useMemo(() => {
    const children = new Map<string, string[]>();
    for (const node of doc.nodes) {
      if (!node.parentId) continue;
      const group = children.get(node.parentId) ?? [];
      group.push(node.id);
      children.set(node.parentId, group);
    }
    return children;
  }, [doc.nodes]);
  const focusIds = useMemo(() => {
    if (!focusRootId || !sourceById.has(focusRootId)) return null;
    const ids = new Set<string>();
    const pending = [focusRootId];
    while (pending.length) {
      const nodeId = pending.pop()!;
      if (ids.has(nodeId)) continue;
      ids.add(nodeId);
      pending.push(...(childrenById.get(nodeId) ?? []));
    }
    let parentId = sourceById.get(focusRootId)?.parentId;
    while (parentId && !ids.has(parentId)) {
      ids.add(parentId);
      parentId = sourceById.get(parentId)?.parentId;
    }
    return ids;
  }, [childrenById, focusRootId, sourceById]);
  const focusRoot = focusRootId ? sourceById.get(focusRootId) : undefined;
  const rememberCamera = useCallback(() => {
    setCameraHistory((history) => [...history.slice(-19), { pan, zoom, focusRootId }]);
  }, [focusRootId, pan, zoom]);
  const backCamera = () => {
    const previous = cameraHistory.at(-1);
    if (!previous) return;
    setPan(previous.pan);
    setZoom(previous.zoom);
    setFocusRootId(previous.focusRootId);
    setCameraHistory((history) => history.slice(0, -1));
  };

  const fitMap = useCallback(() => {
    rememberCamera();
    const nextZoom = calculateFitZoom(bounds, size, READONLY_MIN_ZOOM, 1.5);
    setZoom(clampReadonlyZoom(nextZoom));
    setPan(boundsCenter(bounds));
    setFocusRootId(null);
  }, [bounds, rememberCamera, size]);

  const fitWidth = useCallback(() => {
    rememberCamera();
    setZoom(clampReadonlyZoom(Math.min(1.5, (size.width - 48) / Math.max(1, bounds.width))));
    setPan(boundsCenter(bounds));
  }, [bounds, rememberCamera, size.width]);

  const setZoomAtCenter = useCallback((nextZoom: number) => {
    setZoom(clampReadonlyZoom(nextZoom));
  }, []);

  const focusNode = useCallback((node: MapNode) => {
    rememberCamera();
    const item = renderedById.get(node.id);
    if (item?.visible) {
      setPan({ x: item.node.x, y: item.node.y });
    } else {
      let cursor = node;
      while (cursor.parentId) {
        const parent = sourceById.get(cursor.parentId);
        if (!parent) break;
        cursor = parent;
        const parentItem = renderedById.get(cursor.id);
        if (parentItem?.visible) {
          setPan({ x: parentItem.node.x, y: parentItem.node.y });
          break;
        }
      }
    }
    setZoom((current) => clampReadonlyZoom(Math.max(current, 12 / Math.max(1, item?.textLayout.fontSize ?? node.style.fontSize))));
    onSelectNode?.(node);
  }, [onSelectNode, rememberCamera, renderedById, sourceById]);

  useEffect(() => {
    const target = frameRef.current;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const width = Math.max(1, entry.contentRect.width);
      const height = Math.max(1, entry.contentRect.height);
      hasMeasuredViewport.current = true;
      setSize({ width, height });
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const signature = `${doc.mapId}:${hasMeasuredViewport.current ? 'measured' : 'fallback'}`;
    if (fittedDocument.current === signature) return;
    fittedDocument.current = signature;
    const fitZoom = calculateFitZoom(bounds, size, READONLY_MIN_ZOOM, 1.5);
    const root = renderedNodes.find((item) => !item.source.parentId && item.visible) ?? renderedNodes.find((item) => item.visible);
    const introduction = root ? renderedNodes.filter((item) => item.visible && (item.node.id === root.node.id || item.node.parentId === root.node.id)) : [];
    const readingFont = introduction.length ? Math.min(...introduction.map((item) => item.textLayout.fontSize)) : 12;
    const readingZoom = root ? Math.min(1.5, 12 / Math.max(1, readingFont)) : fitZoom;
    const wholeMapReadable = fitZoom >= readingZoom;
    setZoom(clampReadonlyZoom(wholeMapReadable ? fitZoom : readingZoom));
    setPan(wholeMapReadable || !root ? boundsCenter(bounds) : { x: root.node.x, y: root.node.y + root.dimensions.labelCenterOffsetY });
    setCameraHistory([]);
    setFocusRootId(null);
  }, [bounds, doc.mapId, renderedNodes, size]);

  useEffect(() => {
    if (!navigationRequest || !hasMeasuredViewport.current) return;
    const signature = `${doc.mapId}:${navigationRequest.sequence}:${navigationRequest.nodeId}`;
    if (handledNavigation.current === signature) return;
    const item = renderedById.get(navigationRequest.nodeId);
    if (!item?.visible) return;
    handledNavigation.current = signature;
    focusNode(item.source);
  }, [doc.mapId, focusNode, navigationRequest, renderedById, size]);

  useEffect(() => {
    if (focusRootId && !sourceById.has(focusRootId)) setFocusRootId(null);
  }, [focusRootId, sourceById]);

  useEffect(() => {
    if (!detailsOpen || !hasMeasuredViewport.current) return;
    const current = viewportState.current;
    const item = current.selectedNodeId ? current.renderedById.get(current.selectedNodeId) : undefined;
    if (!item?.visible) return;
    const frame = frameRef.current;
    const frameRect = frame?.getBoundingClientRect();
    let scale = current.zoom;
    let measuredLabel = false;
    let label = {
      left: item.node.x - item.dimensions.width / 2 + item.textLayout.contentBox.x,
      top: item.node.y - item.dimensions.height / 2 + item.textLayout.firstBaseline - item.textLayout.fontSize / 2,
      width: item.textLayout.contentBox.width,
      height: item.textLayout.fontSize + (item.textLayout.lines.length - 1) * item.textLayout.lineHeight,
    };
    const world = readonlyViewport({ width: size.width, height: size.height }, current.pan, current.zoom);
    let available = { left: world.x + 12 / scale, top: world.y + 12 / scale, right: world.x + world.width - 12 / scale, bottom: world.y + world.height - 12 / scale };
    if (frame && frameRect && frameRect.width > 0 && frameRect.height > 0) {
      const section = frame.closest('.readonly-map');
      const occluders = [
        ['.readonly-map-reading-actions', 'top'], ['.readonly-map-focus-status', 'top'],
        ['.readonly-map-node-actions', 'bottom'], ['.readonly-map-toolbar', 'bottom'],
        ['.readonly-map-minimap', 'right'],
      ] as const;
      const safeRect = resolveVisibleCanvasRect(frameRect, occluders.flatMap(([selector, edge]) => {
        const element = section?.querySelector<HTMLElement>(selector);
        if (!element || getComputedStyle(element).visibility === 'hidden' || getComputedStyle(element).display === 'none') return [];
        return [{ edge, rect: element.getBoundingClientRect() }];
      }), 6);
      const nodeGroup = [...frame.querySelectorAll('[data-node-id]')].find((element) => element.getAttribute('data-node-id') === item.node.id);
      const labelRect = nodeGroup?.querySelector('.readonly-map-node-label')?.getBoundingClientRect();
      if (labelRect && labelRect.width > 0 && labelRect.height > 0) {
        label = { left: labelRect.left, top: labelRect.top, width: labelRect.width, height: labelRect.height };
        available = safeRect;
        scale = Math.min(frameRect.width / world.width, frameRect.height / world.height);
        measuredLabel = true;
      }
    }
    const correction = (start: number, length: number, visibleStart: number, visibleEnd: number) => {
      if (start >= visibleStart && start + length <= visibleEnd) return 0;
      if (length > visibleEnd - visibleStart) return start + length / 2 - (visibleStart + visibleEnd) / 2;
      return start < visibleStart ? start - visibleStart : start + length - visibleEnd;
    };
    const x = correction(label.left, label.width, available.left, available.right);
    const y = correction(label.top, label.height, available.top, available.bottom);
    // Canonical fallback coordinates are already in world units.
    const divisor = measuredLabel ? scale : 1;
    if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) setPan({ x: current.pan.x + x / divisor, y: current.pan.y + y / divisor });
  }, [detailsOpen, size.height, size.width]);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!viewMenuRef.current?.contains(event.target as Node)) setViewMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [viewMenuOpen]);

  useEffect(() => {
    const releaseSpace = (event: KeyboardEvent) => {
      if (event.code === 'Space' || event.key === ' ') spaceHeld.current = false;
    };
    const releaseOnBlur = () => {
      spaceHeld.current = false;
    };
    window.addEventListener('keyup', releaseSpace);
    window.addEventListener('blur', releaseOnBlur);
    return () => {
      window.removeEventListener('keyup', releaseSpace);
      window.removeEventListener('blur', releaseOnBlur);
    };
  }, []);

  const zoomAtClientPoint = useCallback((client: Point, nextValue: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const nextZoom = clampReadonlyZoom(nextValue);
    const anchor = readonlyClientPoint(client, rect, size, pan, zoom);
    setZoom(nextZoom);
    setPan({
      x: anchor.x - (client.x - (rect.left + rect.width / 2)) / nextZoom,
      y: anchor.y - (client.y - (rect.top + rect.height / 2)) / nextZoom,
    });
  }, [pan, size, zoom]);

  const onWheel = useCallback((event: WheelEvent) => {
    event.preventDefault();
    const deltaUnit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? Math.max(size.width, size.height)
        : 1;
    if (event.ctrlKey) {
      zoomAtClientPoint(
        { x: event.clientX, y: event.clientY },
        zoom * Math.exp(-event.deltaY * deltaUnit * 0.0015),
      );
      return;
    }
    setPan((current) => ({
      x: current.x + event.deltaX * deltaUnit / zoom,
      y: current.y + event.deltaY * deltaUnit / zoom,
    }));
  }, [size.height, size.width, zoom, zoomAtClientPoint]);
  wheelHandler.current = onWheel;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (event: WheelEvent) => wheelHandler.current(event);
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [doc.drawings?.length, doc.nodes.length]);

  const beginPinch = (points: Point[]) => {
    const svg = svgRef.current;
    if (!svg || points.length < 2) return;
    const middle = midpoint(points[0]!, points[1]!);
    gesture.current = {
      mode: 'pinch',
      distance: Math.max(1, distance(points[0]!, points[1]!)),
      zoom,
      anchor: readonlyClientPoint(middle, svg.getBoundingClientRect(), size, pan, zoom),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') {
      const isMiddleMouse = event.button === 1;
      const isSpaceDrag = event.button === 0 && spaceHeld.current;
      if (!isMiddleMouse && !isSpaceDrag) return;
      event.preventDefault();
    }
    if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    const points = [...pointers.current.values()];
    if (points.length >= 2) {
      for (const pointerId of pointers.current.keys()) event.currentTarget.setPointerCapture(pointerId);
      beginPinch(points);
    } else {
      gesture.current = { mode: 'pan', pointerId: event.pointerId, start: point, startPan: pan, moved: false };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = gesture.current;
    if (!current) return;
    if (current.mode === 'pan' && current.pointerId === event.pointerId) {
      const moved = distance(current.start, { x: event.clientX, y: event.clientY }) >= 6;
      if (!moved && !current.moved) return;
      current.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setPan({
        x: current.startPan.x - (event.clientX - current.start.x) / zoom,
        y: current.startPan.y - (event.clientY - current.start.y) / zoom,
      });
      return;
    }
    const points = [...pointers.current.values()];
    if (current.mode !== 'pinch' || points.length < 2 || !svgRef.current) return;
    suppressNodeTapUntil.current = Date.now() + 450;
    const middle = midpoint(points[0]!, points[1]!);
    const nextZoom = clampReadonlyZoom(current.zoom * distance(points[0]!, points[1]!) / current.distance);
    const rect = svgRef.current.getBoundingClientRect();
    setZoom(nextZoom);
    setPan({
      x: current.anchor.x - (middle.x - (rect.left + rect.width / 2)) / nextZoom,
      y: current.anchor.y - (middle.y - (rect.top + rect.height / 2)) / nextZoom,
    });
  };

  const endPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (gesture.current?.mode === 'pan' && gesture.current.moved) {
      suppressNodeTapUntil.current = Date.now() + 450;
    }
    pointers.current.delete(event.pointerId);
    const points = [...pointers.current.values()];
    if (points.length === 1) {
      const remaining = [...pointers.current.entries()][0]!;
      gesture.current = { mode: 'pan', pointerId: remaining[0], start: remaining[1], startPan: pan, moved: false };
    } else if (points.length === 0) {
      gesture.current = null;
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) {
      if (event.target instanceof HTMLInputElement && event.key === 'Escape') {
        setQuery('');
        event.currentTarget.focus();
      }
      return;
    }
    if (event.key === ' ' && event.target === event.currentTarget) {
      spaceHeld.current = true;
      event.preventDefault();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === '+' || key === '=') setZoomAtCenter(zoom * 1.2);
    else if (key === '-') setZoomAtCenter(zoom / 1.2);
    else if (key === '0') setZoomAtCenter(1);
    else if (key === 'f') fitMap();
    else if (key === 'w') fitWidth();
    else if (key === '/' && showOutline) searchRef.current?.focus();
    else if (key === 'arrowleft') setPan((current) => ({ ...current, x: current.x - 64 / zoom }));
    else if (key === 'arrowright') setPan((current) => ({ ...current, x: current.x + 64 / zoom }));
    else if (key === 'arrowup') setPan((current) => ({ ...current, y: current.y - 64 / zoom }));
    else if (key === 'arrowdown') setPan((current) => ({ ...current, y: current.y + 64 / zoom }));
    else return;
    event.preventDefault();
  };

  const viewBox = readonlyViewport(size, pan, zoom);
  const visibleAttachmentIds = useMemo(() => {
    const margin = 160 / Math.max(0.25, zoom);
    const viewport: WorldBounds = {
      x: viewBox.x - margin,
      y: viewBox.y - margin,
      width: viewBox.width + margin * 2,
      height: viewBox.height + margin * 2,
    };
    const drawingIds = (doc.drawings ?? [])
      .filter((drawing) => drawing.type === 'image' && drawing.attachmentId && intersects(drawingBounds(drawing), viewport))
      .map((drawing) => drawing.attachmentId!);
    const nodeIds = renderedNodes.filter((item) => item.visible && intersects({ x: item.node.x - item.dimensions.width / 2, y: item.node.y - item.dimensions.height / 2, width: item.dimensions.width, height: item.dimensions.height }, viewport))
      .flatMap((item) => [...(item.source.attachments ?? [])].sort((a, b) => a.order - b.order).slice(0, 1).filter((attachment) => attachment.kind === 'image').map((attachment) => attachment.attachmentId));
    return [...new Set([...drawingIds, ...nodeIds])].sort();
  }, [doc.drawings, renderedNodes, viewBox.height, viewBox.width, viewBox.x, viewBox.y, zoom]);
  const visibleAttachmentSignature = visibleAttachmentIds.join('|');
  useEffect(() => {
    onVisibleAttachmentIds?.(visibleAttachmentIds);
  }, [onVisibleAttachmentIds, visibleAttachmentIds, visibleAttachmentSignature]);
  const normalizedQuery = query.trim().toLocaleLowerCase('id-ID');
  const searchResults = normalizedQuery
    ? doc.nodes.filter((node) => `${node.label} ${node.notes ?? ''}`.toLocaleLowerCase('id-ID').includes(normalizedQuery))
    : [];
  const shouldCullRender = renderedNodes.length > 240 || (doc.drawings ?? []).length > 240;
  const renderWindow = useMemo(() => {
    const margin = (Math.max(size.width, size.height) * 0.25 + 180) / Math.max(0.25, zoom);
    return {
      x: viewBox.x - margin,
      y: viewBox.y - margin,
      width: viewBox.width + margin * 2,
      height: viewBox.height + margin * 2,
    } satisfies WorldBounds;
  }, [size.height, size.width, viewBox.height, viewBox.width, viewBox.x, viewBox.y, zoom]);
  const visibleRenderNodes = useMemo(() => renderedNodes.filter((item) => {
    if (!item.visible) return false;
    if (!shouldCullRender || item.node.id === selectedNodeId || item.node.id === focusedNodeId) return true;
    return intersects({
      x: item.node.x - item.dimensions.width / 2,
      y: item.node.y - item.dimensions.height / 2,
      width: item.dimensions.width,
      height: item.dimensions.height,
    }, renderWindow);
  }), [focusedNodeId, renderedNodes, renderWindow, selectedNodeId, shouldCullRender]);
  const visibleRenderNodeIds = useMemo(() => new Set(visibleRenderNodes.map((item) => item.node.id)), [visibleRenderNodes]);
  const visibleDrawings = useMemo(
    () => (doc.drawings ?? []).filter((drawing) => !shouldCullRender || intersects(drawingBounds(drawing), renderWindow)),
    [doc.drawings, renderWindow, shouldCullRender],
  );
  const contextNode = (node: MapNode) => focusIds && !focusIds.has(node.id) && node.id !== selectedNodeId
    ? { ...node, style: { ...node.style, color: CONTEXT_COLOR, textColor: '#f8fafc' } }
    : node;
  const startBranchFocus = () => {
    if (!selectedNode) return;
    focusNode(selectedNode);
    setFocusRootId(selectedNode.id);
  };

  return (
    <section
      className={`readonly-map ${detailsOpen ? 'is-detail-open' : ''} ${className}`.trim()}
      aria-label={`Peta ${doc.title}`}
      aria-describedby={accessibleSummary.length > 0 ? semanticSummaryId : undefined}
    >
      <div className="readonly-map-reading-actions" role="group" aria-label="Navigasi pembaca">
        <button type="button" onClick={fitMap}><Maximize2 size={17} aria-hidden="true" />Lihat semua</button>
        <button type="button" onClick={backCamera} disabled={cameraHistory.length === 0}><ArrowLeft size={17} aria-hidden="true" />Kembali</button>
      </div>
      {selectedNode && <div className="readonly-map-node-actions" role="group" aria-label={`Pilihan node ${selectedNode.label || 'Tanpa judul'}`}>
        <span className="readonly-map-selected-label">{selectedNode.label || 'Tanpa judul'}</span>
        <button type="button" onClick={startBranchFocus}><Focus size={17} aria-hidden="true" />Fokus cabang</button>
        {onOpenNodeDetails && <button type="button" onClick={() => onOpenNodeDetails(selectedNode)}><Info size={17} aria-hidden="true" />Detail node</button>}
      </div>}
      {focusRoot && <div className="readonly-map-focus-status" role="status"><span>Fokus cabang: <strong>{focusRoot.label || 'Tanpa judul'}</strong></span><button type="button" onClick={() => { rememberCamera(); setFocusRootId(null); }}><X size={17} aria-hidden="true" />Keluar fokus cabang</button></div>}
      <div className="readonly-map-toolbar" role="toolbar" aria-label="Kontrol tampilan peta">
        <div className="readonly-map-toolbar-scroll">
          <button type="button" onClick={() => setZoomAtCenter(zoom / 1.2)} disabled={zoom <= READONLY_MIN_ZOOM} aria-label="Perkecil peta" title="Perkecil (−)"><Minus size={18} aria-hidden="true" /></button>
          <output className="readonly-map-zoom" aria-live="polite" aria-label={`Zoom ${zoom < 0.01 ? (zoom * 100).toFixed(2) : Math.round(zoom * 100)} persen`}>{zoom < 0.01 ? (zoom * 100).toFixed(2) : Math.round(zoom * 100)}%</output>
          <button type="button" onClick={() => setZoomAtCenter(zoom * 1.2)} disabled={zoom >= EDITOR_MAX_ZOOM} aria-label="Perbesar peta" title="Perbesar (+)"><Plus size={18} aria-hidden="true" /></button>
        </div>
        <div
          ref={viewMenuRef}
          className="readonly-map-view-menu"
          style={{ position: 'relative' }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setViewMenuOpen(false);
              viewMenuRef.current?.querySelector<HTMLButtonElement>('.readonly-map-view-menu-trigger')?.focus();
            }
          }}
        >
          <button
            type="button"
            className="readonly-map-view-menu-trigger"
            aria-label="Pilihan tampilan"
            aria-haspopup="true"
            aria-expanded={viewMenuOpen}
            onClick={() => setViewMenuOpen((current) => !current)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            <span className="sr-only">Tampilan</span>
          </button>
          {viewMenuOpen && (
            <div
              className="readonly-map-view-menu-popover"
              role="group"
              aria-label="Pilihan tampilan"
              style={{ position: 'absolute', right: 0, bottom: 'calc(100% + 8px)', display: 'grid', minWidth: 132, padding: 4, background: 'var(--bg-surface-elevated)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-md)' }}
            >
              <button type="button" onClick={() => { fitMap(); setViewMenuOpen(false); }}>Fit peta</button>
              <button type="button" onClick={() => { fitWidth(); setViewMenuOpen(false); }}>Fit lebar</button>
              <button type="button" onClick={() => { setZoomAtCenter(1); setViewMenuOpen(false); }}>100%</button>
            </div>
          )}
        </div>
      </div>

      <div
        ref={frameRef}
        className={`readonly-map-frame${showCanvasMotif ? ` has-canvas-motif map-theme-${doc.theme || 'minimal'}` : ''}`}
        style={showCanvasMotif ? { '--map-canvas-bg': mapVisualTokens.canvas } as CSSProperties : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-label="Kanvas peta. Geser dengan trackpad, tombol panah, tombol tengah mouse, atau tahan Spasi lalu drag. Zoom dengan cubit, Ctrl dan roda mouse, tambah, atau kurang."
      >
        {showCanvasMotif && <>
          <svg className="readonly-map-motif-background" width="100%" height="100%" viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`} aria-hidden="true" focusable="false">
            <defs>
              <pattern id={`readonly-motif-grid-${id}`} width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1.2" fill="color-mix(in srgb, var(--map-grid-color) var(--map-dot-opacity), transparent)" /></pattern>
            </defs>
            <rect x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={mapVisualTokens.canvas} />
            <rect x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={`url(#readonly-motif-grid-${id})`} />
          </svg>
          <EditorCanvasMotif />
        </>}
        {visibleRenderNodes.length === 0 && visibleDrawings.length === 0 ? (
          <div className="readonly-map-empty" role="status">Peta ini belum memiliki isi untuk ditampilkan.</div>
        ) : (
          <svg
            ref={svgRef}
            className={`readonly-map-svg map-theme-${doc.theme || 'minimal'}`}
            viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
            role="group"
            aria-roledescription="kanvas peta interaktif"
            aria-label={`Kanvas ${doc.title}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
            style={{
              touchAction: 'none',
              '--readonly-map-label': 'var(--text-primary)',
              '--readonly-map-selection-boundary': 'var(--border-focus)',
            } as CSSProperties}
          >
            <title>{doc.title}</title>
            <defs>
              <pattern id={`readonly-grid-${id}`} width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1.2" fill="color-mix(in srgb, var(--map-grid-color) var(--map-dot-opacity), transparent)" /></pattern>
              <marker id={arrowMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
                <path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke" />
              </marker>
              <marker id={hierarchyArrowMarkerId} data-hierarchy-marker="" markerWidth={HIERARCHY_ARROW_MARKER.width} markerHeight={HIERARCHY_ARROW_MARKER.height} refX={HIERARCHY_ARROW_MARKER.refX} refY={HIERARCHY_ARROW_MARKER.refY} orient="auto" markerUnits="strokeWidth">
                <path d={HIERARCHY_ARROW_MARKER.path} fill="context-stroke" />
              </marker>
            </defs>
            <rect data-readonly-canvas-background="" x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={showCanvasMotif ? 'transparent' : mapVisualTokens.canvas} />
            {!showCanvasMotif && <rect x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={`url(#readonly-grid-${id})`} pointerEvents="none" />}

            <g className="readonly-map-hierarchy" aria-hidden="true">
              {visibleRenderNodes.map((item) => {
                if (!item.node.parentId) return null;
                const parent = renderedById.get(item.node.parentId);
                if (!parent?.visible) return null;
                const line = resolveHierarchyLineStyle(doc, item.node);
                const geometry = resolveHierarchyConnectorGeometry(parent.node, item.node, doc.layout, line);
                const contextEdge = Boolean(focusIds && !focusIds.has(item.node.id) && item.node.id !== selectedNodeId);
                const color = contextEdge ? resolveEdgeColor(CONTEXT_COLOR, mapVisualTokens) : resolveNodeEdgeColor(contextNode(parent.node), mapVisualTokens);
                return (
                  <g key={`tree-${item.node.id}`} data-viewer-edge={item.node.id} data-line-path={line.path} data-line-pattern={line.pattern}>
                    <path d={geometry.path} fill="none" stroke={mapVisualTokens.edgeHalo} strokeWidth={hierarchyLineHaloWidth(line)} strokeLinecap="round" opacity="0.8" />
                    <path data-hierarchy-line="" data-hierarchy-node-id={item.node.id} d={geometry.path} fill="none" stroke={color} strokeWidth={line.width} strokeDasharray={hierarchyLineDasharray(line)} strokeLinecap="round" strokeLinejoin="round" markerEnd={line.arrow ? `url(#${hierarchyArrowMarkerId})` : undefined} opacity={contextEdge ? 1 : 0.9} />
                  </g>
                );
              })}
            </g>

            <g className="readonly-map-connectors" aria-hidden="true">
              {(doc.connectors ?? []).map((connector) => {
                const source = renderedById.get(connector.sourceId);
                const target = renderedById.get(connector.targetId);
                if (!source?.visible || !target?.visible) return null;
                if (shouldCullRender && (!visibleRenderNodeIds.has(connector.sourceId) || !visibleRenderNodeIds.has(connector.targetId))) return null;
                const geometry = resolveFreeConnectorGeometry(source.node, target.node);
                return (
                  <g key={connector.id}>
                    <path d={geometry.path} fill="none" stroke={resolveEdgeColor(focusIds && ((!focusIds.has(source.node.id) && source.node.id !== selectedNodeId) || (!focusIds.has(target.node.id) && target.node.id !== selectedNodeId)) ? CONTEXT_COLOR : connector.color, mapVisualTokens)} strokeWidth="2.4" strokeDasharray={connector.dashed ? '7 6' : undefined} markerEnd={connector.arrow ? `url(#${arrowMarkerId})` : undefined} />
                    {connector.label && <text x={geometry.label.x} y={geometry.label.y} textAnchor="middle" fill={mapVisualTokens.connectorLabel} fontSize="12">{connector.label}</text>}
                  </g>
                );
              })}
            </g>

            <g className="readonly-map-drawings" aria-hidden="true">
              {visibleDrawings.map((drawing) => (
                <g key={drawing.id} data-drawing-id={drawing.id}>
                  <ReadonlyDrawingLayer drawing={drawing} arrowMarkerId={arrowMarkerId} attachmentUrls={attachmentUrls} />
                </g>
              ))}
            </g>

            <g className="readonly-map-nodes">
              {visibleRenderNodes.map((item) => {
                const { source: node, dimensions, textLayout } = item;
                const displayNode = contextNode(item.node);
                const visual = resolveNodeVisualStyle(displayNode, mapVisualTokens);
                const selected = selectedNodeId === node.id;
                const textX = item.node.x - dimensions.width / 2 + textLayout.centerX;
                const startY = item.node.y - dimensions.height / 2 + textLayout.firstBaseline;
                const mediaTop = item.node.y - dimensions.height / 2 + dimensions.baseHeight + 6;
                const attachments = [...(node.attachments ?? [])].sort((first, second) => first.order - second.order);
                const metadata = [
                  node.notes ? 'Catatan' : '',
                  node.link || node.links?.length ? 'Tautan' : '',
                  attachments.length > 0 ? `${attachments.length} lampiran` : '',
                ].filter(Boolean).join(' · ');
                return (
                  <g
                    key={node.id}
                    className={`readonly-map-node${selected ? ' is-selected' : ''}`}
                    role="group"
                    aria-label={`${node.label || 'Tanpa judul'}${node.collapsed ? ', cabang dilipat' : ''}${metadata ? `, ${metadata}` : ''}`}
                    data-node-id={node.id}
                    data-node-shape={node.style.shape}
                    data-node-width={dimensions.width}
                    data-node-height={dimensions.height}
                    data-focus-context={focusIds && !focusIds.has(node.id) && node.id !== selectedNodeId ? 'true' : 'false'}
                    data-node-shadow={visual.shadow}
                    onClick={() => {
                      if (Date.now() < suppressNodeTapUntil.current) return;
                      onSelectNode?.(node);
                    }}
                    onFocus={() => setFocusedNodeId(node.id)}
                    onBlur={() => setFocusedNodeId((current) => current === node.id ? null : current)}
                    onKeyDown={(event) => {
                      if (event.ctrlKey || event.metaKey || event.altKey) return;
                      if (event.target instanceof Element && event.target.closest('foreignObject, .readonly-map-disclosure')) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        onSelectNode?.(node);
                      }
                    }}
                  >
                    <rect
                      className="readonly-map-node-hit"
                      role="button"
                      tabIndex={0}
                      aria-label={`Pilih node ${node.label || 'Tanpa judul'}${metadata ? `, ${metadata}` : ''}`}
                      aria-pressed={selected}
                      x={item.node.x - Math.max(dimensions.width, 44 / zoom) / 2}
                      y={item.node.y - Math.max(dimensions.height, 44 / zoom) / 2}
                      width={Math.max(dimensions.width, 44 / zoom)}
                      height={Math.max(dimensions.height, 44 / zoom)}
                      fill="transparent"
                      pointerEvents="all"
                    />
                    <ReadonlyNodeShape item={{ ...item, node: displayNode }} selected={selected || focusedNodeId === node.id} tokens={mapVisualTokens} />
                    <text
                      className="readonly-map-node-label"
                      x={textX}
                      y={startY}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontFamily="Plus Jakarta Sans, Inter, Arial, sans-serif"
                      fontSize={textLayout.fontSize}
                      fontWeight={visual.fontWeight}
                      fill={visual.textColor}
                      pointerEvents="none"
                    >
                      {textLayout.lines.map((line, index) => <tspan key={`${node.id}-line-${index}`} x={textX} y={startY + index * textLayout.lineHeight}>{line || ' '}</tspan>)}
                    </text>
                    {dimensions.mediaHeight > 0 && <foreignObject x={item.node.x - dimensions.width / 2} y={mediaTop} width={dimensions.width} height="124"><ReadonlyNodeMedia node={node} width={dimensions.width} {...(attachmentUrls ? { urls: attachmentUrls } : {})} {...(attachmentFailures ? { failures: attachmentFailures } : {})} {...(onOpenNodeDetails ? { onDetails: onOpenNodeDetails } : {})} /></foreignObject>}
                    {node.notes && <g className="readonly-map-note-indicator" aria-hidden="true" pointerEvents="none"><circle cx={item.node.x + dimensions.width / 2} cy={item.node.y - dimensions.height / 2} r="9" fill={mapVisualTokens.canvas} stroke={mapVisualTokens.text} /><text x={item.node.x + dimensions.width / 2} y={item.node.y - dimensions.height / 2 + 4} textAnchor="middle" fontSize="12" fontWeight="700" fill={mapVisualTokens.text}>i</text></g>}
                    {onToggleNode && (childrenById.get(node.id)?.length ?? 0) > 0 && <g className="readonly-map-disclosure" role="button" tabIndex={0} aria-label={`${node.collapsed && !expandedNodeIds?.has(node.id) ? 'Buka' : 'Lipat'} cabang ${node.label || 'Tanpa judul'}`} aria-expanded={!node.collapsed || Boolean(expandedNodeIds?.has(node.id))} onClick={(event) => { event.stopPropagation(); if (Date.now() >= suppressNodeTapUntil.current) onToggleNode(node.id); }} onKeyDown={(event) => { if (event.ctrlKey || event.metaKey || event.altKey) return; if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onToggleNode(node.id); } }}>
                      <rect x={item.node.x + dimensions.width / 2 + 2} y={item.node.y + dimensions.labelCenterOffsetY - 22 / zoom} width={44 / zoom} height={44 / zoom} fill="transparent" />
                      <circle cx={item.node.x + dimensions.width / 2 + 2 + 22 / zoom} cy={item.node.y + dimensions.labelCenterOffsetY} r={12 / zoom} fill={mapVisualTokens.portBackground} stroke={mapVisualTokens.text} strokeWidth={1.5 / zoom} />
                      <text x={item.node.x + dimensions.width / 2 + 2 + 22 / zoom} y={item.node.y + dimensions.labelCenterOffsetY + 4 / zoom} textAnchor="middle" fontSize={16 / zoom} fontWeight="700" fill={mapVisualTokens.text}>{node.collapsed && !expandedNodeIds?.has(node.id) ? '+' : '−'}</text>
                    </g>}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        {doc.nodes.length > 0 && <ReadonlyMapMinimap doc={doc} bounds={bounds} visibleIds={visible} viewport={viewBox} pan={pan} onNavigate={(point) => { rememberCamera(); setPan(point); }} />}
      </div>

      {accessibleSummary.length > 0 && (
        <div id={semanticSummaryId} className="readonly-map-semantic-summary sr-only">
          <p>Ringkasan relasi, anotasi, dan lampiran pada peta:</p>
          <ul>
            {accessibleSummary.map((summary, index) => <li key={`${index}-${summary}`}>{summary}</li>)}
          </ul>
        </div>
      )}

      {showOutline && (
        <aside className="readonly-map-outline" aria-label="Daftar isi peta">
          <label className="readonly-map-search">
            <Search size={17} aria-hidden="true" />
            <span className="sr-only">Cari node</span>
            <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari isi peta" />
          </label>
          {normalizedQuery ? (
            searchResults.length > 0 ? (
              <ul className="readonly-map-search-results">
                {searchResults.map((node) => (
                  <li key={node.id}>
                    <button type="button" onClick={() => focusNode(node)} aria-current={selectedNodeId === node.id ? 'true' : undefined}>
                      <span>{node.label || 'Tanpa judul'}</span>
                      {!visible.has(node.id) && <span className="readonly-map-outline-state">Di dalam cabang yang dilipat</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="readonly-map-search-empty" role="status">Tidak ada node yang cocok.</p>
          ) : (
            <OutlineTree doc={doc} visible={visible} selectedNodeId={selectedNodeId} onSelect={focusNode} />
          )}
        </aside>
      )}
    </section>
  );
}
