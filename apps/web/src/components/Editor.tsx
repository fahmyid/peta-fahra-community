import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ClipboardEvent as ReactClipboardEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react';
import {
  ArrowLeft,
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  History,
  Download,
  CircleHelp,
  Eraser,
  FileText,
  Highlighter,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  ListTree,
  MoreHorizontal,
  Minus,
  MousePointer2,
  Pencil,
  Paperclip,
  Palette,
  Plus,
  RefreshCw,
  Redo2,
  Search,
  RotateCcw,
  Share2,
  Trash2,
  PanelRightClose,
  PanelRightOpen,
  Undo2,
  WifiOff,
} from 'lucide-react';
import type { Connector, Drawing, HierarchyLinePath, HierarchyLinePattern, HierarchyLineStyle, MapDocument, NodeAttachmentRef, NodeShape, NodeStyle, Point, ThemeName, VisualRecipeId } from '@peta/document-schema';
import {
  NODE_CONNECTOR_PORT_OFFSET,
  MANUAL_NODE_SIZE_LIMITS,
  DOCUMENT_LIMITS,
  computeDocumentSceneBounds,
  computeNodeSizing,
  computeNodeRenderDimensions,
  computeNodeTextLayout,
  NODE_STYLE_PRESETS,
  NODE_COLOR_SWATCHES,
  isThemeName,
  createId,
  resolveHierarchyConnectorGeometry,
  resolveHierarchyLineStyle,
  hierarchyLineDasharray,
  hierarchyLineHaloWidth,
  HIERARCHY_ARROW_MARKER,
  VISUAL_RECIPES,
  resolveFreeConnectorGeometry,
  resolveMapVisualTokens,
  resolveEdgeColor,
  resolveNodeEdgeColor,
  resolveNodeVisualStyle,
} from '@peta/document-schema';
import { addChild, addConnector, addNodeLink, addSibling, appendDrawing, appendStroke, applyHierarchyLineStyle, applyMapTheme, applyNodeStyle, applyVisualRecipe, canMoveNodeInOutline, canReparent, copySubtrees, deleteConnector, deleteDrawing, deleteSubtree, deleteSubtrees, descendantIds, duplicateSubtrees, moveNode, moveSubtrees, resizeNode, resetNodeSize, moveNodeInOutline, navigateSpatially, pasteSubtrees, renameNode, reparent, resetNodeColors, resetNodeStylesToTheme, removeNodeLink, setChildColorInheritance, suggestNumberedSibling, toggleCollapse, updateConnector, type OutlineMoveKind } from '@peta/editor-core';
import { layoutAfterNodeGeometryChange, layoutAfterNodeGeometryChanges, layoutAfterNodesCreate, layoutBranch, layoutDocument } from '@peta/layout-engine';
import { documentToSvg, documentToText, documentToMarkdown } from '@peta/drawing-engine';
import { getStorageUsage } from '../lib/storage';
import { MiniMap } from './MiniMap';
import { EditorCanvasMotif } from './EditorCanvasMotif';
import { getReadonlyVisibleNodeIds } from './ReadonlyMapCanvas';
import { nodeAncestorIds } from '../lib/mapSearch';
import { LocalPersistenceNotice, type LocalPersistenceProps } from './LocalPersistenceNotice';
import './workflow-reliability.css';
import './node-resize.css';
import { readNodeClipboard, writeNodeClipboard, sameNodeClipboardPayload, type NodeClipboardPayload } from '../lib/nodeClipboard';
import { ShareModal } from './ShareModal';
import { ShortcutsModal } from './ShortcutsModal';
import { CommandPalette } from './CommandPalette';
import { ConfirmDialog } from './ConfirmDialog';
import { MoveNodeDialog } from './MoveNodeDialog';
import { VersionHistoryModal } from './VersionHistoryModal';
import { StoredDrawingMark, StoredNodeShape } from './StoredSvgRenderer';
import { ThemePicker } from './ThemePicker';
import { VisualRecipePicker } from './VisualRecipePicker';
import { useMapColorMode } from './useMapColorMode';
import type { ToastTone } from './Toast';
import {
  calculateFitZoom,
  calculateCenteredPan,
  calculateSvgScale,
  clientPointToWorld,
  measuredNodeWorldCenter,
  readEditorViewportPreference,
  resolveResponsiveViewBox,
  resolveVisibleCanvasRect,
  writeEditorViewportPreference,
  type CanvasOccluder,
  type RectLike,
} from '../lib/editorViewport';
import {
  attachmentContentUrl,
  createNodeLink,
  deleteNodeAttachment,
  deleteNodeLink,
  fetchNodeAttachments,
  updateNodeAttachment as updateNodeAttachmentApi,
  uploadNodeAttachment,
  type AttachmentPayload,
} from '../lib/api';
import { resolveDrawingImageDataUrls } from '../lib/drawingAssets';

const DRAW_COLORS = ['#00b8a9', '#ffd166', '#57b8f4', '#f97316', '#ef4444', '#ffffff'];
type DrawTool = 'select' | 'freehand' | 'highlighter' | 'rectangle' | 'diamond' | 'ellipse' | 'line' | 'arrow' | 'eraser';
const DRAW_TOOL_LABELS: Record<DrawTool, string> = {
  select: 'Pilih',
  freehand: 'Pena',
  highlighter: 'Stabilo',
  rectangle: 'Kotak',
  diamond: 'Belah ketupat',
  ellipse: 'Elips',
  line: 'Garis',
  arrow: 'Panah',
  eraser: 'Hapus',
};
const DRAW_TOOL_SHORTCUTS: Partial<Record<DrawTool, string>> = {
  freehand: '1',
  highlighter: '2',
  rectangle: '3',
  diamond: '4',
  ellipse: '5',
  line: '6',
  arrow: '7',
};
const MIN_DRAG_DISTANCE_PX = 6;
const PROPERTY_PANEL_MODE_KEY = 'peta-property-panel-mode';
const SHORT_LANDSCAPE_QUERY = '(max-height: 500px) and (orientation: landscape)';
type PropertyPanelMode = 'right' | 'bottom' | 'top';
type TouchGesture = { center: { x: number; y: number }; distance: number; zoom: number; pan: { x: number; y: number } };
const MOBILE_PANEL_SNAP_LABELS = {
  compact: 'ringkas',
  medium: 'sedang',
  full: 'penuh',
} as const;

export function calculateTouchGesture(
  gesture: TouchGesture,
  center: { x: number; y: number },
  distance: number,
  rect: { left: number; top: number; width: number; height: number },
) {
  const nextZoom = Math.max(0.2, Math.min(3, gesture.zoom * (Math.max(1, distance) / Math.max(1, gesture.distance))));
  const previousViewBox = resolveResponsiveViewBox(rect.width, rect.height, gesture.zoom);
  const nextViewBox = resolveResponsiveViewBox(rect.width, rect.height, nextZoom);
  const startNX = (gesture.center.x - rect.left) / Math.max(1, rect.width) - 0.5;
  const startNY = (gesture.center.y - rect.top) / Math.max(1, rect.height) - 0.5;
  const currentNX = (center.x - rect.left) / Math.max(1, rect.width) - 0.5;
  const currentNY = (center.y - rect.top) / Math.max(1, rect.height) - 0.5;
  const anchorX = gesture.pan.x + startNX * previousViewBox.width;
  const anchorY = gesture.pan.y + startNY * previousViewBox.height;
  return {
    zoom: Number(nextZoom.toFixed(3)),
    pan: {
      x: anchorX - currentNX * nextViewBox.width,
      y: anchorY - currentNY * nextViewBox.height,
    },
  };
}

class ResourceMutationConflictError extends Error {
  constructor() {
    super('Versi peta berubah saat lampiran atau tautan diproses. Perubahan mungkin sudah tersimpan di server. Muat ulang peta sebelum mencoba lagi.');
    this.name = 'ResourceMutationConflictError';
  }
}

function assertResourceMutationBase(current: MapDocument, response: MapDocument) {
  const currentRevision = current.documentRevision;
  const responseRevision = response.documentRevision;
  if (current.mapId !== response.mapId || (
    typeof currentRevision === 'number' && Number.isSafeInteger(currentRevision)
    && typeof responseRevision === 'number' && Number.isSafeInteger(responseRevision)
    && responseRevision !== currentRevision && responseRevision !== currentRevision + 1
  )) throw new ResourceMutationConflictError();
}

function isPropertyPanelMode(value: string | null): value is PropertyPanelMode {
  return value === 'right' || value === 'bottom' || value === 'top';
}

function readPropertyPanelMode(): PropertyPanelMode {
  try {
    const raw = window.localStorage.getItem(PROPERTY_PANEL_MODE_KEY);
    if (isPropertyPanelMode(raw)) {
      return raw;
    }
  } catch {
    // If localStorage is unavailable, keep default.
  }
  return 'right';
}

function writePropertyPanelMode(mode: PropertyPanelMode) {
  try {
    window.localStorage.setItem(PROPERTY_PANEL_MODE_KEY, mode);
  } catch {
    // Ignore localStorage write issues and keep functionality available.
  }
}

function resolveDocumentSelection(document: MapDocument, preferredId: string): string {
  if (document.nodes.some((node) => node.id === preferredId)) {
    return preferredId;
  }

  return document.nodes.find((node) => !node.parentId)?.id ?? document.nodes[0]?.id ?? '';
}

function findCommonAncestorId(document: MapDocument, firstId: string, secondId: string): string | null {
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]));
  const firstAncestors = new Set<string>();
  const visited = new Set<string>();
  let currentId: string | null = firstId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    firstAncestors.add(currentId);
    currentId = nodeById.get(currentId)?.parentId ?? null;
  }

  visited.clear();
  currentId = secondId;
  while (currentId && !visited.has(currentId)) {
    if (firstAncestors.has(currentId)) return currentId;
    visited.add(currentId);
    currentId = nodeById.get(currentId)?.parentId ?? null;
  }
  return null;
}

function downloadBlob(filename: string, content: string | Blob, mimeType: string) {
  let url: string;
  if (content instanceof Blob) {
    url = URL.createObjectURL(content);
  } else {
    const blob = new Blob([content], { type: mimeType });
    url = URL.createObjectURL(blob);
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const NODE_SHAPES: Array<{ id: NodeShape; label: string }> = [
  { id: 'rounded', label: 'Sudut bulat' }, { id: 'rectangle', label: 'Kotak' },
  { id: 'pill', label: 'Kapsul' }, { id: 'diamond', label: 'Belah ketupat' },
  { id: 'circle', label: 'Elips' }, { id: 'hexagon', label: 'Segi enam' },
  { id: 'underline', label: 'Garis bawah' }, { id: 'cloud', label: 'Awan' },
];
type StyleScope = 'selection' | 'branch' | 'map';
const BRANCH_CONTEXT_COLOR = '#5f6b7a';

function rectLike(rect: DOMRect): RectLike {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
}

function visibleCanvasGeometry(canvas: HTMLElement, panelMode: PropertyPanelMode, propertiesOpen: boolean, dockAtTop: boolean, mobile: boolean) {
  const occluders: CanvasOccluder[] = [];
  const selectors: Array<[string, CanvasOccluder['edge']]> = [
    ['.editor-canvas-dock', dockAtTop ? 'top' : 'bottom'],
    ['.canvas-floating-right', mobile && !propertiesOpen ? 'bottom' : 'top'],
    ['.minimap-hud', 'bottom'],
    ['.floating-panel-hint', panelMode === 'top' ? 'top' : 'bottom'],
  ];
  if (propertiesOpen) selectors.push(['.property-panel.open', panelMode]);
  for (const [selector, edge] of selectors) {
    const element = canvas.closest('.editor-body')?.querySelector<HTMLElement>(selector);
    if (!element) continue;
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    occluders.push({ edge, rect: rectLike(element.getBoundingClientRect()) });
  }
  return { occluders, visibleRect: resolveVisibleCanvasRect(rectLike(canvas.getBoundingClientRect()), occluders) };
}

function scopeNodeIds(doc: MapDocument, selectedIds: readonly string[], scope: StyleScope): string[] {
  if (scope === 'map') return doc.nodes.map((node) => node.id);
  if (scope === 'branch') return [...new Set(selectedIds.flatMap((id) => [id, ...descendantIds(doc, id)]))];
  return [...selectedIds];
}

function reflowStyledNodes(previous: MapDocument, next: MapDocument): MapDocument {
  const previousById = new Map(previous.nodes.map((node) => [node.id, node]));
  const changed = next.nodes.filter((node) => {
    const before = previousById.get(node.id);
    if (!before) return false;
    const previousSize = computeNodeRenderDimensions(before);
    const nextSize = computeNodeRenderDimensions(node);
    return previousSize.width !== nextSize.width || previousSize.height !== nextSize.height;
  });
  return changed.length ? layoutAfterNodeGeometryChanges(next, changed.map((node) => node.id)) : next;
}

function isStrokeTool(tool: DrawTool): tool is 'freehand' | 'highlighter' {
  return tool === 'freehand' || tool === 'highlighter';
}

function isShapeTool(tool: DrawTool): tool is 'rectangle' | 'diamond' | 'ellipse' | 'line' | 'arrow' {
  return tool === 'rectangle' || tool === 'diamond' || tool === 'ellipse' || tool === 'line' || tool === 'arrow';
}

function createShapeDrawing(
  type: Exclude<DrawTool, 'select' | 'freehand' | 'highlighter' | 'eraser'>,
  start: Point,
  end: Point,
  color: string,
  id = createId('drawing'),
): Drawing {
  const isLine = type === 'line' || type === 'arrow';
  const minX = isLine ? start.x : Math.min(start.x, end.x);
  const minY = isLine ? start.y : Math.min(start.y, end.y);
  const width = isLine ? end.x - start.x : Math.max(1, Math.abs(end.x - start.x));
  const height = isLine ? end.y - start.y : Math.max(1, Math.abs(end.y - start.y));
  return {
    id,
    type,
    x: minX,
    y: minY,
    width,
    height,
    rotation: 0,
    color,
    ...(type === 'diamond' || type === 'ellipse' || type === 'rectangle' ? { fill: 'transparent' } : {}),
    opacity: type === 'arrow' || type === 'line' ? 0.95 : 0.9,
  };
}

function drawingContainsPoint(drawing: Drawing, point: Point, tolerance = 18): boolean {
  const points = drawing.points ?? [];
  if (points.length > 0) {
    const bounds = points.reduce((result, item) => ({
      minX: Math.min(result.minX, item.x),
      minY: Math.min(result.minY, item.y),
      maxX: Math.max(result.maxX, item.x),
      maxY: Math.max(result.maxY, item.y),
    }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    return point.x >= bounds.minX - tolerance && point.x <= bounds.maxX + tolerance && point.y >= bounds.minY - tolerance && point.y <= bounds.maxY + tolerance;
  }
  const minX = Math.min(drawing.x, drawing.x + drawing.width) - tolerance;
  const maxX = Math.max(drawing.x, drawing.x + drawing.width) + tolerance;
  const minY = Math.min(drawing.y, drawing.y + drawing.height) - tolerance;
  const maxY = Math.max(drawing.y, drawing.y + drawing.height) + tolerance;
  return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
}

function drawingIntersectsViewport(drawing: Drawing, minX: number, minY: number, maxX: number, maxY: number): boolean {
  const points = drawing.points ?? [];
  const bounds = points.length > 0
    ? points.reduce((result, point) => ({
      minX: Math.min(result.minX, point.x),
      minY: Math.min(result.minY, point.y),
      maxX: Math.max(result.maxX, point.x),
      maxY: Math.max(result.maxY, point.y),
    }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })
    : {
      minX: Math.min(drawing.x, drawing.x + drawing.width),
      minY: Math.min(drawing.y, drawing.y + drawing.height),
      maxX: Math.max(drawing.x, drawing.x + drawing.width),
      maxY: Math.max(drawing.y, drawing.y + drawing.height),
    };
  return bounds.maxX >= minX && bounds.minX <= maxX && bounds.maxY >= minY && bounds.minY <= maxY;
}

export function getClipboardAttachmentFile(clipboardData: Pick<DataTransfer, 'files' | 'items'> | null): File | null {
  if (!clipboardData) return null;
  const itemFiles = Array.from(clipboardData.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const files = itemFiles.length > 0 ? itemFiles : Array.from(clipboardData.files ?? []);
  return files.find((file) => file.type.startsWith('image/')) ?? files[0] ?? null;
}

function NodeMediaItem({ attachment, onOpenImage }: { attachment: NodeAttachmentRef; onOpenImage?: (attachment: NodeAttachmentRef) => void }) {
  const [imageFailed, setImageFailed] = useState(false);
  const name = attachment.originalName || (attachment.kind === 'image' ? 'Gambar' : 'Dokumen');
  const typeLabel = attachment.mimeType?.split('/').at(-1)?.toUpperCase() || (attachment.kind === 'image' ? 'GAMBAR' : 'FILE');

  return (
    <a
      className={`node-media-item ${attachment.kind}`}
      href={attachmentContentUrl(attachment.attachmentId)}
      target="_blank"
      rel="noreferrer"
      title={`Buka ${name} (${formatFileSize(attachment.sizeBytes ?? 0)})`}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (attachment.kind === 'image' && onOpenImage) {
          event.preventDefault();
          onOpenImage(attachment);
        }
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {attachment.kind === 'image' && !imageFailed ? (
        <img src={attachmentContentUrl(attachment.attachmentId)} alt="" onError={() => setImageFailed(true)} />
      ) : (
        <span className="node-media-icon" aria-hidden="true">
          {attachment.kind === 'image' ? <ImageIcon size={15} /> : <FileText size={15} />}
        </span>
      )}
      <span className="node-media-copy">
        <strong>{name}</strong>
        <small>{typeLabel} · {formatFileSize(attachment.sizeBytes ?? 0)}</small>
      </span>
    </a>
  );
}

function NodeLinkItem({ url, title }: { url: string; title?: string }) {
  return (
    <a
      className="node-media-item node-link-media-item"
      href={url}
      target="_blank"
      rel="noreferrer"
      title={`Buka ${title || url}`}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <span className="node-media-icon" aria-hidden="true"><Link2 size={15} /></span>
      <span className="node-media-copy">
        <strong>{title || 'Tautan web'}</strong>
        <small>{new URL(url).hostname}</small>
      </span>
    </a>
  );
}

interface EditorProps extends LocalPersistenceProps {
  doc: MapDocument;
  onBack?: () => void;
  localPreview?: boolean;
  onShareLinksChanged?: () => void;
  onChange: (d: MapDocument) => void;
  onShowToast: (msg: string, tone?: ToastTone) => void;
  serverConnected: boolean | null;
  syncState?: 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'error';
  syncError?: string | null;
  syncConflict?: boolean;
  onRetrySync?: () => void;
  onLoadServerVersion?: () => boolean | Promise<boolean>;
  onSaveConflictCopy?: () => void;
  onDocumentRestored?: (document: MapDocument) => void;
  readOnly?: boolean;
  viewportOwnerId?: string;
  nodeNavigation?: { mapId: string; nodeId: string; requestId: number };
}

export function Editor({ doc, onBack, localPreview = false, onShareLinksChanged, onChange, onShowToast, serverConnected, syncState = 'idle', syncError, syncConflict = false, onRetrySync, onLoadServerVersion, onSaveConflictCopy, onDocumentRestored, readOnly = false, viewportOwnerId = 'anonymous', nodeNavigation, localPersistenceError, onRetryLocalPersistence, onDownloadDraft }: EditorProps) {
  // Navigation & Selection state
  const fallbackNodeId = doc.nodes[0]?.id ?? '';
  const rootNode = doc.nodes.find((n) => !n.parentId) ?? doc.nodes[0];
  const rootNodeId = rootNode?.id ?? fallbackNodeId;
  const isReadOnly = readOnly === true;

  const mutateAllowed = !isReadOnly;
  const mapColorMode = useMapColorMode();
  const [themeDraft, setThemeDraft] = useState<ThemeName | null>(null);
  const [recipeDraft, setRecipeDraft] = useState<VisualRecipeId | null>(null);
  const [resetThemeStyles, setResetThemeStyles] = useState(false);
  const [styleScope, setStyleScope] = useState<StyleScope>('selection');
  const [recipeScope, setRecipeScope] = useState<StyleScope>('map');
  const [selectedConnectorId, setSelectedConnectorId] = useState<string | null>(null);
  const [connectorLabelDraft, setConnectorLabelDraft] = useState('');
  const connectorTouchRef = useRef<{ id: string; pointerId: number; x: number; y: number; moved: boolean } | null>(null);

  const [selectedId, setSelectedId] = useState<string>(rootNodeId);
  const selectedIdRef = useRef(selectedId);
  useLayoutEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  const [selectedIds, setSelectedIds] = useState<string[]>([rootNodeId]);
  const [branchFocusRootId, setBranchFocusRootId] = useState<string | null>(null);
  const [expandedNodeIds, setExpandedNodeIds] = useState<ReadonlySet<string>>(() => new Set());
  const consumedNavigationRef = useRef<number | null>(null);
  const selectionKey = [...selectedIds].sort().join('\u0000');
  useLayoutEffect(() => { setStyleScope('selection'); }, [selectionKey]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabelValue, setEditLabelValue] = useState<string>('');
  const [isQuickCreateMode, setIsQuickCreateMode] = useState(false);
  const [quickCreateAnchorId, setQuickCreateAnchorId] = useState<string | null>(null);
  const [isCanvasShortcutMode, setIsCanvasShortcutMode] = useState(true);

  // Canvas Viewport (Pan & Zoom)
  const [initialViewport] = useState(() => readEditorViewportPreference(doc.mapId, undefined, viewportOwnerId) ?? { pan: { x: 0, y: 0 }, zoom: 0.9 });
  const [pan, setPan] = useState<{ x: number; y: number }>(initialViewport.pan);
  const [zoom, setZoom] = useState<number>(initialViewport.zoom);
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const spaceHeldRef = useRef(false);
  const [pendingCenterRequest, setPendingCenterRequest] = useState<{ nodeId: string; generation: number; immediate?: boolean } | null>(null);
  const [dockHeight, setDockHeight] = useState(54);

  // Refs for smooth animated pan-to-node
  const panRef = useRef(initialViewport.pan);
  const zoomRef = useRef(initialViewport.zoom);
  const animRef = useRef<number | null>(null);
  const centerGenerationRef = useRef(0);
  const viewportIdentity = `${viewportOwnerId}:${doc.mapId}`;
  const viewportMapRef = useRef(viewportIdentity);
  const skipViewportWriteRef = useRef(false);

  // Keep refs in sync with state for use inside wheel handler (avoids stale closures)
  useEffect(() => { panRef.current = pan; }, [pan]);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);

  useEffect(() => {
    if (viewportMapRef.current === viewportIdentity) return;
    viewportMapRef.current = viewportIdentity;
    skipViewportWriteRef.current = true;
    const restored = readEditorViewportPreference(doc.mapId, undefined, viewportOwnerId) ?? { pan: { x: 0, y: 0 }, zoom: 0.9 };
    panRef.current = restored.pan;
    zoomRef.current = restored.zoom;
    setPan(restored.pan);
    setZoom(restored.zoom);
  }, [doc.mapId, viewportIdentity, viewportOwnerId]);

  useEffect(() => {
    if (skipViewportWriteRef.current) {
      skipViewportWriteRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      writeEditorViewportPreference(doc.mapId, { pan, zoom }, undefined, viewportOwnerId);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [doc.mapId, pan, viewportOwnerId, zoom]);

  useEffect(() => {
    const mapId = doc.mapId;
    const ownerId = viewportOwnerId;
    return () => {
      writeEditorViewportPreference(mapId, { pan: panRef.current, zoom: zoomRef.current }, undefined, ownerId);
    };
  }, [doc.mapId, viewportOwnerId]);

  // Mode & Drawing state
  const [mode, setMode] = useState<'peta' | 'coret'>('peta');
  const [drawTool, setDrawTool] = useState<DrawTool>('freehand');
  const [drawColor, setDrawColor] = useState<string>('#00b8a9');
  const [currentStroke, setCurrentStroke] = useState<Point[]>([]);
  const [drawingStart, setDrawingStart] = useState<Point | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [connectorMode, setConnectorMode] = useState(false);
  const [connectorSourceId, setConnectorSourceId] = useState<string | null>(null);

  // Dragging Nodes
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragPointerStart, setDragPointerStart] = useState<{ x: number; y: number } | null>(null);
  const [dragStartPos, setDragStartPos] = useState<{ x: number; y: number } | null>(null);
  const [dragPreview, setDragPreview] = useState<{ id: string; x: number; y: number } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // Undo / Redo history
  const [history, setHistory] = useState<MapDocument[]>([]);
  const [redoStack, setRedoStack] = useState<MapDocument[]>([]);

  // Modals & Popovers
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isMoveNodeOpen, setIsMoveNodeOpen] = useState(false);
  const [isVersionHistoryOpen, setIsVersionHistoryOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [pendingBulkDeleteIds, setPendingBulkDeleteIds] = useState<string[]>([]);
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(false);
  const [propertyPanelMode, setPropertyPanelMode] = useState<PropertyPanelMode>('right');
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [isMobileLayout, setIsMobileLayout] = useState(false);
  const [mobilePanelSnap, setMobilePanelSnap] = useState<'compact' | 'medium' | 'full'>('medium');
  const [propertyTab, setPropertyTab] = useState<'node' | 'templates' | 'style' | 'map' | 'notes' | 'attachments'>('node');
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [nodeAttachments, setNodeAttachments] = useState<AttachmentPayload[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentMutationConflict, setAttachmentMutationConflict] = useState(false);
  const [attachmentReloadKey, setAttachmentReloadKey] = useState(0);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [lastUploadFile, setLastUploadFile] = useState<File | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [isOutlineOpen, setIsOutlineOpen] = useState(false);
  const [outlineQuery, setOutlineQuery] = useState('');
  const [titleDraft, setTitleDraft] = useState(doc.title);
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesEditingId, setNotesEditingId] = useState<string | null>(null);
  const [notesConflictDrafts, setNotesConflictDrafts] = useState<Record<string, string>>({});
  const notesConflictDraft = Object.hasOwn(notesConflictDrafts, selectedId)
    ? { nodeId: selectedId, value: notesConflictDrafts[selectedId]! }
    : null;
  const [lightboxAttachment, setLightboxAttachment] = useState<NodeAttachmentRef | null>(null);
  const [showEditorGuide, setShowEditorGuide] = useState(() => {
    if (typeof window === 'undefined') return false;
    try { return window.localStorage.getItem('peta-editor-guide-seen') !== '1'; }
    catch { return false; }
  });

  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const clipboardReceiverRef = useRef<HTMLTextAreaElement>(null);
  const clipboardReceiverIntentRef = useRef<'copy' | 'cut' | 'paste' | null>(null);
  const clipboardReceiverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editSelectionRef = useRef<'all' | 'end'>('all');
  const panelCloseRef = useRef<HTMLButtonElement>(null);
  const propertyPanelRef = useRef<HTMLElement>(null);
  const moreWrapRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const touchGestureRef = useRef<TouchGesture | null>(null);
  const [pendingCut, setPendingCut] = useState<NodeClipboardPayload | null>(null);
  const pendingCutRef = useRef<NodeClipboardPayload | null>(null);
  const consumedCutTokensRef = useRef(new Set<string>());
  const [resizePreview, setResizePreview] = useState<{ id: string; width: number; minHeight: number } | null>(null);
  const resizeRef = useRef<{ id: string; pointerId: number; start: { x: number; y: number }; width: number; minHeight: number; nextWidth: number; nextHeight: number; source: MapDocument } | null>(null);
  const cancelResize = useCallback(() => { resizeRef.current = null; setResizePreview(null); }, []);
  const cancelCut = useCallback(() => { pendingCutRef.current = null; setPendingCut(null); }, []);
  const panelCenterCleanupRef = useRef<(() => void) | null>(null);
  const freshNodeIdsRef = useRef(new Set<string>());
  const outlineSearchRef = useRef<HTMLInputElement>(null);
  const guideDialogRef = useRef<HTMLElement>(null);
  const lightboxDialogRef = useRef<HTMLElement>(null);
  const dialogRestoreRef = useRef<HTMLElement | null>(null);
  const latestDocumentRef = useRef(doc);
  const activeEditIdRef = useRef<string | null>(null);
  const notesEditBaseRef = useRef<{ nodeId: string; value: string } | null>(null);
  const editorMapRef = useRef(doc.mapId);
  const isGuideVisible = showEditorGuide && !isReadOnly && !lightboxAttachment;
  const hasCanvasDialog = isGuideVisible || Boolean(lightboxAttachment);
  const canvasDialogOpenRef = useRef(hasCanvasDialog);

  useLayoutEffect(() => {
    canvasDialogOpenRef.current = hasCanvasDialog;
  }, [hasCanvasDialog]);

  const focusCanvas = useCallback(() => {
    if (canvasDialogOpenRef.current) return;
    setIsCanvasShortcutMode(true);
    window.getSelection()?.removeAllRanges();
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  const finishNativeClipboard = useCallback((restoreFocus = true) => {
    if (clipboardReceiverTimerRef.current) clearTimeout(clipboardReceiverTimerRef.current);
    clipboardReceiverTimerRef.current = null;
    clipboardReceiverIntentRef.current = null;
    const receiver = clipboardReceiverRef.current;
    if (receiver) receiver.value = '';
    if (restoreFocus && document.activeElement === receiver) focusCanvas();
  }, [focusCanvas]);

  const startNativeClipboard = useCallback((operation: 'copy' | 'cut' | 'paste') => {
    const receiver = clipboardReceiverRef.current;
    if (!receiver) return;
    finishNativeClipboard(false);
    clipboardReceiverIntentRef.current = operation;
    window.getSelection()?.removeAllRanges();
    // A selected placeholder also lets WebKit dispatch native Copy/Cut with no DOM text selection.
    receiver.value = operation === 'paste' ? '' : ' ';
    receiver.focus({ preventScroll: true });
    receiver.select();
    // Keep focus through a browser Paste confirmation; Escape or clicking elsewhere cancels immediately.
    clipboardReceiverTimerRef.current = setTimeout(() => finishNativeClipboard(), 30_000);
  }, [finishNativeClipboard]);

  useEffect(() => () => {
    if (clipboardReceiverTimerRef.current) clearTimeout(clipboardReceiverTimerRef.current);
  }, []);

  useEffect(() => {
    latestDocumentRef.current = doc;
  }, [doc]);

  const closeDeleteConfirmation = useCallback(() => {
    setPendingDeleteId(null);
    setPendingBulkDeleteIds([]);
    requestAnimationFrame(() => focusCanvas());
  }, [focusCanvas]);

  useEffect(() => {
    if (!pendingDeleteId && pendingBulkDeleteIds.length === 0) return;
    const isDeletable = (id: string) => doc.nodes.some((node) => node.id === id && node.parentId !== null);
    if (!mutateAllowed || (pendingDeleteId && !isDeletable(pendingDeleteId)) || pendingBulkDeleteIds.some((id) => !isDeletable(id))) {
      closeDeleteConfirmation();
    }
  }, [doc.nodes, mutateAllowed, pendingDeleteId, pendingBulkDeleteIds, closeDeleteConfirmation]);

  useLayoutEffect(() => {
    const dialog = lightboxAttachment ? lightboxDialogRef.current : isGuideVisible ? guideDialogRef.current : null;
    if (!dialog) return;
    dialogRestoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
    )];
    const firstFocusable = focusable()[0] ?? dialog;
    firstFocusable.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (lightboxAttachment) setLightboxAttachment(null);
        else {
          setShowEditorGuide(false);
          requestAnimationFrame(() => focusCanvas());
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      if (dialogRestoreRef.current?.isConnected) dialogRestoreRef.current.focus({ preventScroll: true });
      dialogRestoreRef.current = null;
    };
  }, [focusCanvas, isGuideVisible, lightboxAttachment]);

  const selectedNode = doc.nodes.find((n) => n.id === selectedId);
  const scopedNodeIds = useMemo(() => scopeNodeIds(doc, selectedIds, styleScope), [doc, selectedIds, styleScope]);
  const recipeNodeIds = useMemo(() => scopeNodeIds(doc, selectedIds, recipeScope), [doc, selectedIds, recipeScope]);
  const matchingRecipe = useMemo(() => {
    const nodeById = new Map(doc.nodes.map((node) => [node.id, node]));
    const nodes = doc.nodes.filter((node) => recipeNodeIds.includes(node.id));
    const matches = VISUAL_RECIPES.filter((recipe) => nodes.length > 0 && nodes.every((node) => {
      const hierarchy = node.parentId === null ? 'root' : nodeById.get(node.parentId)?.parentId === null ? 'branch' : 'leaf';
      const expected = recipe.styles[hierarchy];
      if (node.style.shape !== expected.shape || node.style.preset !== expected.preset || node.style.fontSize !== expected.fontSize) return false;
      if (hierarchy === 'root') return true;
      const line = resolveHierarchyLineStyle(doc, node);
      const expectedLine = recipe.lines[hierarchy];
      return line.path === expectedLine.path && line.pattern === expectedLine.pattern && line.width === expectedLine.width && Boolean(line.arrow) === Boolean(expectedLine.arrow);
    }));
    const provenance = new Set(nodes.map((node) => node.visualRecipe));
    const exactAppliedMatch = provenance.size === 1 ? matches.find((recipe) => recipe.id === nodes[0]?.visualRecipe) : undefined;
    return exactAppliedMatch ?? (matches.length === 1 ? matches[0]! : null);
  }, [doc, recipeNodeIds]);
  const scopedNodes = doc.nodes.filter((node) => scopedNodeIds.includes(node.id));
  const hierarchyNodes = scopedNodes.filter((node) => node.parentId !== null);
  const commonLineStyle = (key: keyof HierarchyLineStyle) => {
    const values = new Set(hierarchyNodes.map((node) => resolveHierarchyLineStyle(doc, node)[key]));
    return values.size === 1 ? resolveHierarchyLineStyle(doc, hierarchyNodes[0]!)[key] : undefined;
  };
  const isMixedLineStyle = (key: keyof HierarchyLineStyle) => new Set(hierarchyNodes.map((node) => resolveHierarchyLineStyle(doc, node)[key])).size > 1;
  const hierarchyLineWidths = [...new Set([1, 1.5, 2, 2.5, 2.8, 3, 4, 6, Number(commonLineStyle('width') ?? 2.8)])].sort((first, second) => first - second);
  const commonStyle = (key: 'color' | 'shape' | 'fontSize' | 'preset') => {
    const values = new Set(scopedNodes.map((node) => key === 'color' ? node.style.color.toLowerCase() : node.style[key]));
    return values.size === 1 ? values.values().next().value : undefined;
  };
  const isMixedStyle = (key: 'color' | 'shape' | 'fontSize' | 'preset') => new Set(scopedNodes.map((node) => key === 'color' ? node.style.color.toLowerCase() : node.style[key])).size > 1;
  const currentColor = commonStyle('color') as string | undefined;
  const currentSwatch = NODE_COLOR_SWATCHES.find((swatch) => swatch.color === currentColor);
  const childColorValues = new Set(scopedNodes.map((node) => node.inheritChildColor === true));
  const mixedChildColorInheritance = childColorValues.size > 1;
  const childColorInheritanceEnabled = childColorValues.size === 1 && childColorValues.has(true);
  const childColorCheckboxRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (childColorCheckboxRef.current) childColorCheckboxRef.current.indeterminate = mixedChildColorInheritance;
  }, [mixedChildColorInheritance]);
  const resolvedTheme = isThemeName(doc.theme) ? doc.theme : 'minimal';
  const hasVisualPreview = Boolean(themeDraft || recipeDraft);
  const visualDoc = useMemo(() => {
    if (resizePreview && resizeRef.current?.source === doc && mutateAllowed && !hasVisualPreview && !hasCanvasDialog && mode === 'peta') return { ...doc, nodes: doc.nodes.map((node) => node.id === resizePreview.id ? { ...node, style: { ...node.style, width: resizePreview.width, minHeight: resizePreview.minHeight, sizeMode: 'manual' as const } } : node) };
    if (recipeDraft) return reflowStyledNodes(doc, applyVisualRecipe(doc, recipeDraft, recipeNodeIds, { setAsDefault: recipeScope === 'map' }));
    return themeDraft ? reflowStyledNodes(doc, applyMapTheme(doc, themeDraft, { resetStyles: resetThemeStyles, nodeIds: scopedNodeIds })) : doc;
  }, [doc, recipeDraft, recipeNodeIds, recipeScope, themeDraft, resetThemeStyles, scopedNodeIds, resizePreview, mutateAllowed, hasVisualPreview, hasCanvasDialog, mode]);
  const mapVisualTokens = useMemo(() => resolveMapVisualTokens(visualDoc.theme, mapColorMode), [visualDoc.theme, mapColorMode]);
  useEffect(() => {
    if (resizeRef.current && (resizeRef.current.source !== doc || !mutateAllowed || hasVisualPreview || hasCanvasDialog || mode !== 'peta')) cancelResize();
    const pending = pendingCutRef.current;
    if (pending && (!mutateAllowed || pending.sourceMapId !== doc.mapId || JSON.stringify(copySubtrees(doc, pending.subtree.rootIds)) !== JSON.stringify(pending.subtree))) cancelCut();
  }, [doc, mutateAllowed, hasVisualPreview, hasCanvasDialog, mode, cancelResize, cancelCut]);
  useEffect(() => {
    const blur = () => cancelResize();
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [cancelResize]);
  const branchFocusRoot = doc.nodes.find((node) => node.id === branchFocusRootId);
  const branchFocusIds = useMemo(() => {
    if (!branchFocusRootId || !doc.nodes.some((node) => node.id === branchFocusRootId)) return null;
    const byId = new Map(doc.nodes.map((node) => [node.id, node]));
    const childrenByParent = new Map<string, string[]>();
    for (const node of doc.nodes) {
      if (!node.parentId) continue;
      const children = childrenByParent.get(node.parentId) ?? [];
      children.push(node.id);
      childrenByParent.set(node.parentId, children);
    }
    const ids = new Set<string>();
    const pending = [branchFocusRootId];
    while (pending.length) {
      const id = pending.pop()!;
      if (ids.has(id)) continue;
      ids.add(id);
      pending.push(...childrenByParent.get(id) ?? []);
    }
    let parentId = byId.get(branchFocusRootId)?.parentId;
    while (parentId && !ids.has(parentId)) {
      ids.add(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
    return ids;
  }, [doc, branchFocusRootId]);
  useEffect(() => {
    if (branchFocusRootId && !branchFocusRoot) setBranchFocusRootId(null);
  }, [branchFocusRootId, branchFocusRoot]);
  const selectedConnector = doc.connectors.find((connector) => connector.id === selectedConnectorId);
  useEffect(() => { setConnectorLabelDraft(selectedConnector?.label ?? ''); }, [selectedConnector?.id, selectedConnector?.label]);
  useEffect(() => {
    setThemeDraft(null);
    setRecipeDraft(null);
    setResetThemeStyles(false);
    setStyleScope('selection');
    setRecipeScope('map');
    setSelectedConnectorId(null);
    setBranchFocusRootId(null);
    setExpandedNodeIds(new Set());
  }, [doc.mapId]);
  useEffect(() => {
    if (selectedConnectorId && !selectedConnector) setSelectedConnectorId(null);
  }, [selectedConnector, selectedConnectorId]);
  const selectedIdSet = new Set(selectedIds);
  const effectivePanelMode: PropertyPanelMode = isMobileLayout ? 'bottom' : propertyPanelMode;
  const dockAtTop = isMobileLayout || (isPropertiesOpen && effectivePanelMode === 'bottom');
  const isFullMobileProperties = isMobileLayout && isPropertiesOpen && mobilePanelSnap === 'full';
  const shouldAutoLayoutOnCreate = doc.editorPreferences?.autoLayoutOnCreate !== false;

  useEffect(() => {
    if (!isTitleEditing) setTitleDraft(doc.title);
  }, [doc.mapId, doc.title, isTitleEditing]);

  useEffect(() => {
    if (selectedNode?.id !== notesEditingId) {
      setNotesDraft(selectedNode?.notes ?? '');
      setNotesEditingId(null);
    }
  }, [notesEditingId, selectedNode?.id, selectedNode?.notes]);

  useEffect(() => {
    if (!isOutlineOpen) return;
    requestAnimationFrame(() => outlineSearchRef.current?.focus({ preventScroll: true }));
  }, [isOutlineOpen]);

  useEffect(() => {
    if (localPreview || propertyTab !== 'attachments' || !selectedId) return;
    let cancelled = false;
    setAttachmentsLoading(true);
    setAttachmentError(null);
    setAttachmentMutationConflict(false);
    fetchNodeAttachments(doc.mapId, selectedId)
      .then((response) => {
        if (!cancelled) setNodeAttachments(response.attachments);
      })
      .catch((error) => {
        if (!cancelled) {
          setNodeAttachments([]);
          setAttachmentError(error instanceof Error ? error.message : 'Lampiran gagal dimuat');
        }
      })
      .finally(() => {
        if (!cancelled) setAttachmentsLoading(false);
      });
    return () => { cancelled = true; };
  }, [doc.mapId, selectedId, propertyTab, attachmentReloadKey, localPreview]);

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 860px)');
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobileLayout(event.matches);
    };

    setIsMobileLayout(mql.matches);
    setPropertyPanelMode(readPropertyPanelMode());
    mql.addEventListener('change', handleChange);

    return () => {
      mql.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    setIsPropertiesOpen(false);
  }, [doc.mapId]);

  useEffect(() => {
    if (!isMobileLayout) return;
    const query = window.matchMedia(SHORT_LANDSCAPE_QUERY);
    const expandOpenPanel = () => {
      if (isPropertiesOpen && query.matches) setMobilePanelSnap('full');
    };
    expandOpenPanel();
    query.addEventListener('change', expandOpenPanel);
    return () => query.removeEventListener('change', expandOpenPanel);
  }, [isMobileLayout, isPropertiesOpen]);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const update = () => setCanvasSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isMobileLayout) {
      writePropertyPanelMode(propertyPanelMode);
    }
  }, [propertyPanelMode, isMobileLayout]);

  useEffect(() => {
    if (isFocusMode) {
      setIsPropertiesOpen(false);
    }
  }, [isFocusMode]);

  useEffect(() => {
    if (!isMoreOpen) return;
    const closeMenu = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        setIsMoreOpen(false);
        return;
      }
      if (event instanceof PointerEvent && !moreWrapRef.current?.contains(event.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('keydown', closeMenu);
    document.addEventListener('pointerdown', closeMenu);
    return () => {
      document.removeEventListener('keydown', closeMenu);
      document.removeEventListener('pointerdown', closeMenu);
    };
  }, [isMoreOpen]);

  // Commit mutation helper with history tracking
  const commit = (nextDoc: MapDocument, nextSelected = selectedId, nextSelectedIds = [nextSelected]) => {
    if (!mutateAllowed) {
      return;
    }
    setHistory((h) => [...h.slice(-29), doc]);
    setRedoStack([]);
    setThemeDraft(null);
    setRecipeDraft(null);
    setResetThemeStyles(false);
    latestDocumentRef.current = nextDoc;
    onChange(nextDoc);
    setSelectedId(nextSelected);
    setSelectedIds(nextSelectedIds.filter((id) => nextDoc.nodes.some((node) => node.id === id)));
  };

  const queueCreatedNodeCenter = useCallback((nodeId: string, immediate = false) => {
    const generation = centerGenerationRef.current + 1;
    centerGenerationRef.current = generation;
    setPendingCenterRequest({ nodeId, generation, immediate });
  }, []);

  const changeNodeCollapse = (nodeId: string, collapsed: boolean) => {
    if (!mutateAllowed) return;
    setExpandedNodeIds((previous) => {
      const next = new Set(previous);
      next.delete(nodeId);
      return next;
    });
    const node = doc.nodes.find((candidate) => candidate.id === nodeId);
    if (node && Boolean(node.collapsed) !== collapsed) commit(toggleCollapse(doc, nodeId), nodeId);
  };

  const queuePanelAwareCenter = useCallback((nodeId: string) => {
    panelCenterCleanupRef.current?.();
    const frame = requestAnimationFrame(() => {
      const panel = propertyPanelRef.current;
      if (!panel || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        queueCreatedNodeCenter(nodeId);
        panelCenterCleanupRef.current = null;
        return;
      }

      let settled = false;
      let timer = 0;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        panel.removeEventListener('transitionend', finish);
        panelCenterCleanupRef.current = null;
        queueCreatedNodeCenter(nodeId);
      };
      panel.addEventListener('transitionend', finish, { once: true });
      timer = window.setTimeout(finish, 280);
      panelCenterCleanupRef.current = () => {
        settled = true;
        window.clearTimeout(timer);
        panel.removeEventListener('transitionend', finish);
      };
    });
    panelCenterCleanupRef.current = () => cancelAnimationFrame(frame);
  }, [queueCreatedNodeCenter]);

  const cancelPendingNodeCenter = useCallback(() => {
    panelCenterCleanupRef.current?.();
    panelCenterCleanupRef.current = null;
    centerGenerationRef.current += 1;
    setPendingCenterRequest(null);
    if (animRef.current !== null) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
  }, []);

  useEffect(() => () => panelCenterCleanupRef.current?.(), []);

  const layoutCreatedDocument = useCallback((
    previousDocument: MapDocument,
    nextDocument: MapDocument,
    createdRootIds: readonly string[],
    changedExistingNodeIds: readonly string[] = [],
  ) => {
    if (!shouldAutoLayoutOnCreate) return nextDocument;
    const previousIds = new Set(previousDocument.nodes.map((node) => node.id));
    const insertedIds = new Set(nextDocument.nodes.filter((node) => !previousIds.has(node.id)).map((node) => node.id));
    const affectedIds = [...new Set([...createdRootIds, ...changedExistingNodeIds])];
    return layoutAfterNodesCreate(nextDocument, affectedIds, insertedIds);
  }, [shouldAutoLayoutOnCreate]);

  const applyPersistedDocument = (nextDocument: MapDocument) => {
    const previousDocument = latestDocumentRef.current;
    latestDocumentRef.current = nextDocument;
    setHistory((current) => [...current.slice(-29), previousDocument]);
    setRedoStack([]);
    onChange(nextDocument);
  };

  const reflowAttachmentDocument = (nextDocument: MapDocument, nodeId: string) =>
    layoutAfterNodeGeometryChange(nextDocument, nodeId);

  const reportResourceMutationError = (error: unknown, fallback: string) => {
    const conflict = error instanceof ResourceMutationConflictError;
    setAttachmentError(error instanceof Error ? error.message : fallback);
    setAttachmentMutationConflict(conflict);
    if (conflict) setLastUploadFile(null);
    return conflict;
  };

  const mergeAttachmentMutation = (
    serverDocument: MapDocument,
    nodeId: string,
    mutation: 'upload' | 'patch' | 'delete',
    refId?: string,
    serverAttachment?: AttachmentPayload,
  ): MapDocument => {
    const currentDocument = latestDocumentRef.current;
    assertResourceMutationBase(currentDocument, serverDocument);
    const currentNode = currentDocument.nodes.find((node) => node.id === nodeId);
    const serverNode = serverDocument.nodes.find((node) => node.id === nodeId);
    if (!currentNode || !serverNode) throw new ResourceMutationConflictError();

    const currentAttachments = currentNode.attachments ?? [];
    const serverAttachments = serverNode.attachments ?? [];
    let attachments: NodeAttachmentRef[];
    if (mutation === 'delete' && refId) {
      const byId = new Map([...serverAttachments, ...currentAttachments].map((item) => [item.id, item]));
      byId.delete(refId);
      attachments = [...byId.values()].sort((a, b) => a.order - b.order);
    } else if (mutation === 'patch' && refId && serverAttachment) {
      const byId = new Map([...currentAttachments, ...serverAttachments].map((item) => [item.id, item]));
      byId.set(refId, {
        id: serverAttachment.refId,
        attachmentId: serverAttachment.id,
        kind: serverAttachment.kind,
        order: currentAttachments.find((item) => item.id === refId)?.order ?? serverAttachments.find((item) => item.id === refId)?.order ?? currentAttachments.length,
        originalName: serverAttachment.originalName,
        mimeType: serverAttachment.mimeType,
        ...(serverAttachment.sizeBytes !== undefined ? { sizeBytes: serverAttachment.sizeBytes } : {}),
        ...(serverAttachment.caption !== undefined ? { caption: serverAttachment.caption } : {}),
        ...(serverAttachment.altText !== undefined ? { altText: serverAttachment.altText } : {}),
        ...(serverAttachment.decorative !== undefined ? { decorative: serverAttachment.decorative } : {}),
        ...(serverAttachment.displayMode !== undefined ? { displayMode: serverAttachment.displayMode } : {}),
      });
      attachments = [...byId.values()].sort((a, b) => a.order - b.order);
    } else {
      const byId = new Map([...serverAttachments, ...currentAttachments].map((item) => [item.id, item]));
      attachments = [...byId.values()].sort((a, b) => a.order - b.order);
    }

    const nextDocument = structuredClone(currentDocument);
    nextDocument.nodes = nextDocument.nodes.map((node) => node.id === nodeId ? { ...node, attachments } : node);
    const serverRevision = serverDocument.documentRevision;
    if (serverRevision !== undefined && Number.isSafeInteger(serverRevision)) nextDocument.documentRevision = serverRevision;
    nextDocument.updatedAt = serverDocument.updatedAt;
    return reflowAttachmentDocument(nextDocument, nodeId);
  };

  const mergeLinkMutation = (serverDocument: MapDocument, nodeId: string, removedLinkId?: string): MapDocument => {
    const currentDocument = latestDocumentRef.current;
    assertResourceMutationBase(currentDocument, serverDocument);
    const currentNode = currentDocument.nodes.find((node) => node.id === nodeId);
    const serverNode = serverDocument.nodes.find((node) => node.id === nodeId);
    if (!currentNode || !serverNode) throw new ResourceMutationConflictError();
    const linksById = new Map((serverNode.links ?? []).map((link) => [link.id, link]));
    for (const link of currentNode.links ?? []) {
      if (link.id !== removedLinkId && !linksById.has(link.id)) linksById.set(link.id, link);
    }
    const nextDocument = structuredClone(currentDocument);
    nextDocument.nodes = nextDocument.nodes.map((node) => node.id === nodeId
      ? { ...node, links: [...linksById.values()], ...(serverNode.link ? { link: serverNode.link } : {}) }
      : node);
    const serverRevision = serverDocument.documentRevision;
    if (serverRevision !== undefined && Number.isSafeInteger(serverRevision)) nextDocument.documentRevision = serverRevision;
    nextDocument.updatedAt = serverDocument.updatedAt;
    return nextDocument;
  };

  const handleAttachmentUpload = async (file: File) => {
    if (!selectedNode || !mutateAllowed || uploadProgress !== null) return;
    if (localPreview) {
      onShowToast('Unggah file tersedia di aplikasi dengan PostgreSQL.', 'info');
      return;
    }
    setAttachmentError(null);
    setLastUploadFile(file);
    setUploadProgress(0);
    try {
      const result = await uploadNodeAttachment(doc.mapId, selectedNode.id, file, setUploadProgress);
      applyPersistedDocument(mergeAttachmentMutation(result.map, selectedNode.id, 'upload'));
      setNodeAttachments((current) => {
        const withoutDuplicate = current.filter((item) => item.refId !== result.attachment.refId);
        return [...withoutDuplicate, result.attachment];
      });
      setLastUploadFile(null);
      onShowToast(`${result.attachment.originalName} berhasil dilampirkan`);
    } catch (error) {
      reportResourceMutationError(error, 'Upload lampiran gagal');
    } finally {
      setUploadProgress(null);
      if (photoInputRef.current) photoInputRef.current.value = '';
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAttachmentPatch = async (
    refId: string,
    patch: { caption?: string; altText?: string; decorative?: boolean; displayMode?: 'list' | 'thumbnail' },
  ) => {
    if (!selectedNode || !mutateAllowed) return;
    setAttachmentError(null);
    try {
      const result = await updateNodeAttachmentApi(doc.mapId, selectedNode.id, refId, patch);
      applyPersistedDocument(mergeAttachmentMutation(result.map, selectedNode.id, 'patch', refId, result.attachment));
      if (result.attachment) {
        setNodeAttachments((current) => current.map((item) => item.refId === refId ? result.attachment! : item));
      }
    } catch (error) {
      const conflict = reportResourceMutationError(error, 'Perubahan lampiran gagal disimpan');
      if (!conflict) setAttachmentReloadKey((value) => value + 1);
    }
  };

  const handleAttachmentDelete = async (refId: string) => {
    if (!selectedNode || !mutateAllowed) return;
    setAttachmentError(null);
    try {
      const result = await deleteNodeAttachment(doc.mapId, selectedNode.id, refId);
      applyPersistedDocument(mergeAttachmentMutation(result.map, selectedNode.id, 'delete', refId));
      setNodeAttachments((current) => current.filter((item) => item.refId !== refId));
      onShowToast('Lampiran dilepas dari node');
    } catch (error) {
      reportResourceMutationError(error, 'Lampiran gagal dilepas');
    }
  };

  const handleLinkCreate = async (urlOverride?: string) => {
    const nextUrl = (urlOverride ?? linkUrl).trim();
    if (!selectedNode || !mutateAllowed || !nextUrl) return;
    setAttachmentError(null);
    try {
      const title = linkTitle.trim();
      if (localPreview) {
        if ((selectedNode.links?.length ?? 0) >= DOCUMENT_LIMITS.linksPerNode) throw new Error('Batas tautan untuk node ini tercapai.');
        const address = new URL(nextUrl);
        if (!['https:', 'http:'].includes(address.protocol)) throw new Error('Gunakan alamat http atau https.');
        address.username = '';
        address.password = '';
        commit(addNodeLink(doc, selectedNode.id, { id: createId('link'), url: address.href, ...(title ? { title } : {}) }));
      } else {
        const result = await createNodeLink(doc.mapId, selectedNode.id, { url: nextUrl, ...(title ? { title } : {}) });
        applyPersistedDocument(mergeLinkMutation(result.map, selectedNode.id));
      }
      setLinkUrl('');
      setLinkTitle('');
      onShowToast('Tautan ditambahkan ke node');
    } catch (error) {
      reportResourceMutationError(error, 'Tautan gagal ditambahkan');
    }
  };

  const handleLinkDelete = async (linkId: string) => {
    if (!selectedNode || !mutateAllowed) return;
    setAttachmentError(null);
    try {
      if (localPreview) {
        commit(removeNodeLink(doc, selectedNode.id, linkId));
      } else {
        const result = await deleteNodeLink(doc.mapId, selectedNode.id, linkId);
        applyPersistedDocument(mergeLinkMutation(result.map, selectedNode.id, linkId));
      }
      onShowToast('Tautan dihapus dari node');
    } catch (error) {
      reportResourceMutationError(error, 'Tautan gagal dihapus');
    }
  };

  const handleUndo = () => {
    cancelCut(); cancelResize();
    if (!mutateAllowed) {
      return;
    }
    clearQuickCreateMode();
    setThemeDraft(null);
    setRecipeDraft(null);
    setResetThemeStyles(false);
    const prev = history.at(-1);
    if (prev) {
      setRedoStack((r) => [...r, doc]);
      setHistory((h) => h.slice(0, -1));
      latestDocumentRef.current = prev;
      onChange(prev);
      const nextSelection = resolveDocumentSelection(prev, selectedId);
      setSelectedId(nextSelection);
      setSelectedIds([nextSelection]);
      onShowToast('Tindakan dibatalkan (Undo)');
      focusCanvas();
    }
  };

  const handleRedo = () => {
    cancelCut(); cancelResize();
    if (!mutateAllowed) {
      return;
    }
    clearQuickCreateMode();
    setThemeDraft(null);
    setRecipeDraft(null);
    setResetThemeStyles(false);
    const next = redoStack.at(-1);
    if (next) {
      setHistory((h) => [...h, doc]);
      setRedoStack((r) => r.slice(0, -1));
      latestDocumentRef.current = next;
      onChange(next);
      const nextSelection = resolveDocumentSelection(next, selectedId);
      setSelectedId(nextSelection);
      setSelectedIds([nextSelection]);
      onShowToast('Tindakan diulangi');
      focusCanvas();
    }
  };

  useEffect(() => {
    const frame = requestAnimationFrame(() => focusCanvas());
    return () => cancelAnimationFrame(frame);
  }, [doc.mapId, focusCanvas]);

  const clearQuickCreateMode = useCallback(() => {
    setIsQuickCreateMode(false);
    setQuickCreateAnchorId(null);
  }, []);

  const setQuickCreateState = useCallback((nodeId: string | null) => {
    if (nodeId) {
      setIsQuickCreateMode(true);
      setQuickCreateAnchorId(nodeId);
      return;
    }
    clearQuickCreateMode();
  }, [clearQuickCreateMode]);

  const handlePropertiesPanelToggle = useCallback(
    (nextOpen: boolean) => {
      const opensFull = nextOpen && isMobileLayout && window.matchMedia(SHORT_LANDSCAPE_QUERY).matches;
      if (opensFull) setMobilePanelSnap('full');
      if (!nextOpen) {
        panelCenterCleanupRef.current?.();
        panelCenterCleanupRef.current = null;
      }
      setIsPropertiesOpen(nextOpen);

      if (nextOpen) {
        requestAnimationFrame(() => {
          if (isMobileLayout && !opensFull && mobilePanelSnap !== 'full' && selectedId) {
            queuePanelAwareCenter(selectedId);
          }
          panelCloseRef.current?.focus({ preventScroll: true });
        });
      } else {
        requestAnimationFrame(() => {
          focusCanvas();
        });
      }
    },
    [focusCanvas, isMobileLayout, mobilePanelSnap, queuePanelAwareCenter, selectedId]
  );

  const handleMobilePanelSnapChange = useCallback((snap: 'compact' | 'medium' | 'full') => {
    if (snap === 'full') {
      panelCenterCleanupRef.current?.();
      panelCenterCleanupRef.current = null;
    }
    setMobilePanelSnap(snap);
    if (snap !== 'full' && selectedId) {
      queuePanelAwareCenter(selectedId);
    }
  }, [queuePanelAwareCenter, selectedId]);

  const handlePropertyPanelKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (!isFullMobileProperties || event.key !== 'Tab') return;
    const panel = propertyPanelRef.current;
    if (!panel) return;
    const focusable = [...panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    )].filter((element) => !element.closest('[hidden]') && element.getAttribute('aria-hidden') !== 'true');
    if (focusable.length === 0) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }, [isFullMobileProperties]);

  const setSelectedNode = useCallback((nextId: string) => {
    setSelectedConnectorId(null);
    setSelectedId(nextId);
    setSelectedIds([nextId]);
    clearQuickCreateMode();
  }, [clearQuickCreateMode]);

  const toggleNodeSelection = useCallback((nextId: string) => {
    setSelectedConnectorId(null);
    setSelectedIds((current) => {
      const exists = current.includes(nextId);
      const next = exists ? current.filter((id) => id !== nextId) : [...current, nextId];
      const safe = next.length > 0 ? next : [rootNodeId];
      setSelectedId(exists ? safe[0]! : nextId);
      return safe;
    });
    clearQuickCreateMode();
  }, [clearQuickCreateMode, rootNodeId]);

  useEffect(() => {
    const valid = selectedIds.filter((id) => doc.nodes.some((node) => node.id === id));
    if (valid.length === selectedIds.length && valid.length > 0) return;
    const fallback = resolveDocumentSelection(doc, selectedId);
    setSelectedId(valid[0] ?? fallback);
    setSelectedIds(valid.length > 0 ? valid : [fallback]);
  }, [doc, selectedId, selectedIds]);

  const endNodeEdit = useCallback(() => {
    activeEditIdRef.current = null;
    setEditingId(null);
    clearQuickCreateMode();
  }, [clearQuickCreateMode]);

  const cancelNodeEdit = useCallback(() => {
    const currentId = editingId;
    const current = currentId ? doc.nodes.find((node) => node.id === currentId) : undefined;
    const isFreshEmpty = Boolean(currentId && current && freshNodeIdsRef.current.has(currentId) && !editLabelValue.trim());
    if (isFreshEmpty && current && !current.notes?.trim() && !current.icon && !current.link && !current.links?.length && !current.attachments?.length && !doc.nodes.some((node) => node.parentId === currentId)) {
      const fallbackId = current?.parentId && doc.nodes.some((node) => node.id === current.parentId)
        ? current.parentId
        : rootNodeId;
      const next = deleteSubtree(doc, currentId!);
      // Creation already added the previous document to history. Removing the
      // fresh empty node should collapse the cancel into that same transaction.
      setHistory((items) => items.slice(0, -1));
      setRedoStack([]);
      latestDocumentRef.current = next;
      onChange(next);
      setSelectedId(fallbackId);
      setSelectedIds([fallbackId]);
      onShowToast('Node kosong dibatalkan');
    }
    if (currentId) freshNodeIdsRef.current.delete(currentId);
    endNodeEdit();
  }, [doc, editLabelValue, editingId, endNodeEdit, onChange, onShowToast, rootNodeId]);

  const beginNodeEdit = useCallback((nodeId: string, label = '', selection: 'all' | 'end' = 'all') => {
    if (!mutateAllowed || hasVisualPreview || activeEditIdRef.current === nodeId || !latestDocumentRef.current.nodes.some((node) => node.id === nodeId)) return;
    activeEditIdRef.current = nodeId;
    editSelectionRef.current = selection;
    setEditingId(nodeId);
    setEditLabelValue(label);
    clearQuickCreateMode();
  }, [clearQuickCreateMode, hasVisualPreview, mutateAllowed]);

  const resetDocumentSession = useCallback(() => {
    finishNativeClipboard(false);
    cancelCut();
    consumedCutTokensRef.current.clear();
    cancelResize();
    setPendingDeleteId(null);
    setPendingBulkDeleteIds([]);
    connectorTouchRef.current = null;
    setExpandedNodeIds(new Set());
    setThemeDraft(null);
    setRecipeDraft(null);
    setResetThemeStyles(false);
    setSelectedConnectorId(null);
    setBranchFocusRootId(null);
    endNodeEdit();
    setEditLabelValue('');
    setHistory([]);
    setRedoStack([]);
    freshNodeIdsRef.current.clear();
    notesEditBaseRef.current = null;
    setNotesEditingId(null);
    setNotesConflictDrafts({});
    setDraggingNodeId(null);
    setDragPointerStart(null);
    setDragStartPos(null);
    setDragPreview(null);
    setDropTargetId(null);
    centerGenerationRef.current += 1;
    setPendingCenterRequest(null);
  }, [endNodeEdit, cancelCut, cancelResize, finishNativeClipboard]);

  const handleLoadServerVersion = async () => {
    if (await onLoadServerVersion?.()) resetDocumentSession();
  };

  useLayoutEffect(() => {
    if (editorMapRef.current !== doc.mapId) {
      editorMapRef.current = doc.mapId;
      resetDocumentSession();
      setSelectedId(rootNodeId);
      setSelectedIds([rootNodeId]);
    } else if (editingId && !doc.nodes.some((node) => node.id === editingId)) {
      endNodeEdit();
      setEditLabelValue('');
    }
  }, [doc.mapId, doc.nodes, editingId, endNodeEdit, resetDocumentSession, rootNodeId]);

  // Convert client viewport coordinates to SVG world coordinates
  const clientToWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const rect = svgRef.current.getBoundingClientRect();
    return clientPointToWorld({ x: clientX, y: clientY }, rect, pan, zoom);
  };

  // Fit the same visible scene that the minimap and export use.
  const handleFitToView = () => {
    const scene = computeDocumentSceneBounds(doc, {
      visibleOnly: true,
      expandedNodeIds,
      includeDrawings: true,
      includeConnectors: true,
      padding: 80,
    });
    if (scene.width <= 0 || scene.height <= 0) {
      setPan({ x: 0, y: 0 });
      setZoom(1.0);
      return;
    }
    const cx = (scene.minX + scene.maxX) / 2;
    const cy = (scene.minY + scene.maxY) / 2;

    const newZoom = calculateFitZoom(
      { width: scene.width, height: scene.height },
      {
        width: canvasSize.width || 1000,
        height: canvasSize.height || 700,
      },
    );

    setPan({ x: cx, y: cy });
    setZoom(Number(newZoom.toFixed(2)));
    onShowToast('Tampilan disesuaikan (Fit)');
    focusCanvas();
  };

  // Auto-Layout reorganization
  const handleAutoLayout = () => {
    if (!mutateAllowed) {
      return;
    }
    clearQuickCreateMode();
    const organized = layoutDocument(doc, doc.layout);
    commit(organized);
    onShowToast('Tata letak dirapikan');
  };

  const handleBranchLayout = () => {
    if (!mutateAllowed || !selectedId) return;
    commit(layoutBranch(doc, selectedId), selectedId, selectedIds);
    onShowToast('Cabang terpilih dirapikan tanpa menggeser cabang lain');
  };

  const clipboardScopeAllowed = (target: EventTarget | null) => !hasCanvasDialog && !hasVisualPreview
    && !isShareOpen && !isShortcutsOpen && !isCommandPaletteOpen && !isMoveNodeOpen && !isVersionHistoryOpen
    && !pendingDeleteId && pendingBulkDeleteIds.length === 0 && mode === 'peta'
    && target instanceof Element && (
      (target === clipboardReceiverRef.current && clipboardReceiverIntentRef.current !== null)
      || ((target === canvasRef.current || Boolean(target.closest('.node-group')))
        && !target.closest('input, textarea, select, button, a, [role="button"], [contenteditable]:not([contenteditable="false"])'))
    );

  const copySelection = (event: ReactClipboardEvent<HTMLDivElement>, operation: 'copy' | 'cut') => {
    if (event.defaultPrevented || !clipboardScopeAllowed(event.target)) {
      // A canceled/invalidated bridge must never copy its placeholder through the browser default.
      if (event.target === clipboardReceiverRef.current) { event.preventDefault(); finishNativeClipboard(); }
      return;
    }
    event.preventDefault();
    cancelCut();
    try {
      if (operation === 'cut' && !mutateAllowed) return;
      const subtree = copySubtrees(latestDocumentRef.current, selectedIds);
      if (!subtree.nodes.length) return;
      if (operation === 'cut' && subtree.nodes.some((node) => node.parentId === null)) throw new Error('Node utama tidak dapat dipotong. Pilih cabang anak.');
      const payload: NodeClipboardPayload = { version: 1, operation, sourceMapId: doc.mapId, token: createId('clipboard'), subtree };
      writeNodeClipboard(event.clipboardData, payload);
      consumedCutTokensRef.current.clear();
      if (operation === 'cut') { pendingCutRef.current = payload; setPendingCut(payload); }
      onShowToast(operation === 'cut' ? 'Cabang siap dipindahkan. Pilih tujuan lalu tempel; Escape membatalkan.' : `${subtree.rootIds.length} cabang disalin`);
    } catch (error) { onShowToast(error instanceof Error ? error.message : 'Clipboard tidak tersedia.', 'error'); }
    finally { finishNativeClipboard(); }
  };

  const pasteSelection = (payload: NodeClipboardPayload) => {
    if (!mutateAllowed || !selectedId) return;
    const current = latestDocumentRef.current;
    if (payload.operation === 'cut') {
      if (consumedCutTokensRef.current.has(payload.token)) { onShowToast('Cabang sudah dipindahkan. Salin atau potong lagi untuk tindakan baru.'); return; }
      const pending = pendingCutRef.current;
      if (payload.sourceMapId !== current.mapId) throw new Error('Potong antar-peta belum tersedia. Cabang asal tetap aman; gunakan Salin.');
      if (!pending || pending.token !== payload.token || !sameNodeClipboardPayload(payload, pending)
        || JSON.stringify(copySubtrees(current, pending.subtree.rootIds)) !== JSON.stringify(pending.subtree)) {
        cancelCut();
        throw new Error('Potongan sudah berubah, dibatalkan, atau dipakai. Potong cabang lagi.');
      }
      const result = moveSubtrees(current, pending.subtree.rootIds, selectedId);
      if (consumedCutTokensRef.current.size >= 100) consumedCutTokensRef.current.delete(consumedCutTokensRef.current.values().next().value!);
      consumedCutTokensRef.current.add(payload.token);
      cancelCut();
      if (result.moved) {
        const organized = layoutAfterNodeGeometryChanges(result.document, [...result.selectedIds, selectedId], { movableNodeIds: new Set(result.selectedIds.flatMap((id) => [id, ...descendantIds(result.document, id)])) });
        commit(organized, result.selectedId, result.selectedIds);
        queueCreatedNodeCenter(result.selectedId);
      }
      onShowToast(result.moved ? 'Cabang dipindahkan' : 'Cabang sudah berada pada induk ini');
      return;
    }
    cancelCut();
    const attachments = payload.subtree.nodes.flatMap((node) => node.attachments ?? []);
    const permittedBinaryIds = new Set(current.nodes.flatMap((node) => (node.attachments ?? []).map((attachment) => attachment.attachmentId)));
    if (attachments.length && (payload.sourceMapId !== current.mapId || attachments.some((attachment) => !permittedBinaryIds.has(attachment.attachmentId)))) {
      throw new Error('Cabang memiliki lampiran yang tidak tersedia di peta ini. Salin cabang tanpa lampiran atau unggah berkas pada peta tujuan.');
    }
    if (current.nodes.length + payload.subtree.nodes.length > DOCUMENT_LIMITS.nodes || current.connectors.length + payload.subtree.connectors.length > DOCUMENT_LIMITS.connectors) throw new Error('Peta tujuan sudah mencapai batas jumlah node atau relasi.');
    const result = pasteSubtrees(current, payload.subtree, selectedId);
    const organized = layoutCreatedDocument(current, result.document, result.selectedIds);
    commit(organized, result.selectedId, result.selectedIds);
    queueCreatedNodeCenter(result.selectedIds.at(-1) ?? result.selectedId);
    onShowToast(`${result.selectedIds.length} cabang ditempel sebagai anak node terpilih`);
  };

  const duplicateSelection = useCallback(() => {
    if (!mutateAllowed) return;
    const result = duplicateSubtrees(doc, selectedIds);
    if (result.selectedIds.length === 0) {
      onShowToast('Node utama tidak dapat diduplikasi');
      return;
    }
    const organized = layoutCreatedDocument(doc, result.document, result.selectedIds);
    commit(organized, result.selectedId, result.selectedIds);
    queueCreatedNodeCenter(result.selectedIds.at(-1) ?? result.selectedId);
    onShowToast(`${result.selectedIds.length} cabang diduplikasi`);
  }, [doc, mutateAllowed, selectedIds, onShowToast, layoutCreatedDocument, queueCreatedNodeCenter]);

  const animatePanTo = useCallback((nextPan: { x: number; y: number }, duration = 240) => {
    const fromPan = panRef.current;
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    if (duration <= 0) {
      animRef.current = null;
      panRef.current = nextPan;
      setPan(nextPan);
      return;
    }
    const startTime = performance.now();
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const ease = easeOutCubic(t);
      const currentPan = {
        x: fromPan.x + (nextPan.x - fromPan.x) * ease,
        y: fromPan.y + (nextPan.y - fromPan.y) * ease,
      };
      panRef.current = currentPan;
      setPan(currentPan);
      if (t < 1) {
        animRef.current = requestAnimationFrame(step);
      } else {
        animRef.current = null;
      }
    };
    animRef.current = requestAnimationFrame(step);
  }, []);

  const panToNode = useCallback((nodeId: string, nextDoc: MapDocument) => {
    const target = nextDoc.nodes.find((node) => node.id === nodeId);
    if (!target) return;
    centerGenerationRef.current += 1;
    setPendingCenterRequest(null);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    animatePanTo({ x: target.x, y: target.y }, reducedMotion ? 0 : 240);
  }, [animatePanTo]);

  useEffect(() => {
    const request = pendingCenterRequest;
    const svg = svgRef.current;
    const canvas = canvasRef.current;
    if (!request || !svg || !canvas) return;
    const target = visualDoc.nodes.find((node) => node.id === request.nodeId);
    if (!target) return;
    const initialSvgRect = svg.getBoundingClientRect();
    if (initialSvgRect.width <= 0 || initialSvgRect.height <= 0) return;

    const frame = requestAnimationFrame(() => {
      if (request.generation !== centerGenerationRef.current) return;
      const svgRect = svg.getBoundingClientRect();
      const { visibleRect } = visibleCanvasGeometry(canvas, effectivePanelMode, isPropertiesOpen, dockAtTop, isMobileLayout);

      const rendered = computeNodeRenderDimensions(target);
      let measuredBounds = { x: 0, y: 0, width: rendered.width, height: rendered.height };
      const boundsElement = [...svg.querySelectorAll<SVGGraphicsElement>('[data-node-bounds]')]
        .find((element) => element.dataset.nodeBounds === request.nodeId);
      if (boundsElement && typeof boundsElement.getBBox === 'function') {
        try {
          const measured = boundsElement.getBBox();
          if (measured.width > 0 && measured.height > 0) measuredBounds = measured;
        } catch {
          // SVG bounds can be unavailable for one frame in older WebKit; the
          // explicit rendered rectangle is the exact deterministic fallback.
        }
      }
      const worldCenter = measuredNodeWorldCenter(
        { x: target.x, y: target.y },
        { width: rendered.width, height: rendered.height },
        measuredBounds,
      );
      const nextPan = calculateCenteredPan(worldCenter, rectLike(svgRect), visibleRect, zoomRef.current);
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      animatePanTo(nextPan, request.immediate || reducedMotion ? 0 : 240);
      setPendingCenterRequest((current) => current?.generation === request.generation ? null : current);
    });

    return () => cancelAnimationFrame(frame);
  }, [pendingCenterRequest, visualDoc, canvasSize, isPropertiesOpen, effectivePanelMode, isMobileLayout, dockAtTop, animatePanTo]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const canvas = canvasRef.current;
    if (!editingId || !input || !canvas) return;
    const bounds = input.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const { visibleRect, occluders } = visibleCanvasGeometry(canvas, effectivePanelMode, isPropertiesOpen, dockAtTop, isMobileLayout);
    const inside = bounds.left >= visibleRect.left && bounds.right <= visibleRect.right && bounds.top >= visibleRect.top && bounds.bottom <= visibleRect.bottom;
    const overlapped = occluders.some(({ rect }) => bounds.left < rect.right && bounds.right > rect.left && bounds.top < rect.bottom && bounds.bottom > rect.top);
    if (!inside || overlapped) queueCreatedNodeCenter(editingId, true);
  }, [editingId, editLabelValue, canvasSize, effectivePanelMode, isPropertiesOpen, dockAtTop, isMobileLayout, queueCreatedNodeCenter]);

  useEffect(() => {
    if (!isPropertiesOpen || isFullMobileProperties || typeof ResizeObserver === 'undefined') return;
    const panel = propertyPanelRef.current;
    const dock = canvasRef.current?.querySelector('.editor-canvas-dock');
    if (!panel) return;
    let frame = 0;
    let previousSize: string | undefined;
    const observer = new ResizeObserver(() => {
      const panelRect = panel.getBoundingClientRect();
      const dockRect = dock?.getBoundingClientRect();
      const size = `${panelRect.width}:${panelRect.height}:${dockRect?.width ?? 0}:${dockRect?.height ?? 0}`;
      if (size === previousSize) return;
      previousSize = size;
      if (dockRect) setDockHeight(dockRect.height);
      cancelAnimationFrame(frame);
      const generation = centerGenerationRef.current;
      frame = requestAnimationFrame(() => {
        if (generation !== centerGenerationRef.current || !selectedIdRef.current) return;
        queuePanelAwareCenter(selectedIdRef.current);
      });
    });
    observer.observe(panel);
    if (dock) observer.observe(dock);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [isPropertiesOpen, isFullMobileProperties, queuePanelAwareCenter]);

  // Mac Trackpad: two-finger scroll = pan, pinch (wheel + ctrlKey) = zoom
  // Attach as a non-React event listener so we can call preventDefault() (passive:false)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();

      if (e.ctrlKey) {
        // Pinch-to-zoom keeps the point under the cursor stable.
        const rect = el.getBoundingClientRect();

        const prevZoom = zoomRef.current;
        // Trackpad pinch reports fractional deltaY values; scale accordingly
        const delta = -e.deltaY * (e.deltaMode === 1 ? 0.1 : 0.003);
        const nextZoom = Math.max(0.2, Math.min(3.0, prevZoom * (1 + delta)));

        // Compute the canvas-space point under the cursor BEFORE zoom change
        const world = clientPointToWorld(
          { x: e.clientX, y: e.clientY },
          rect,
          panRef.current,
          prevZoom,
        );

        // After zoom, adjust pan so same world point stays under cursor
        const nextScale = calculateSvgScale(rect, nextZoom);
        const newPanX = world.x - (e.clientX - (rect.left + rect.width / 2)) / nextScale;
        const newPanY = world.y - (e.clientY - (rect.top + rect.height / 2)) / nextScale;

        setZoom(Number(nextZoom.toFixed(3)));
        panRef.current = { x: newPanX, y: newPanY };
        setPan({ x: newPanX, y: newPanY });
      } else {
        // Two-finger scroll = pan (deltaX/deltaY in pixels from trackpad)
        const sensitivity = 1 / calculateSvgScale(el.getBoundingClientRect(), zoomRef.current);
        setPan((p) => ({
          x: p.x + e.deltaX * sensitivity,
          y: p.y + e.deltaY * sensitivity,
        }));
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  // Space bar held = temporary pan cursor override
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const source = e.target instanceof Element ? e.target : document.activeElement;
      const canvasHasFocus = source === canvasRef.current;

      if (e.code === 'Space' && canvasHasFocus && !editingId && !hasCanvasDialog && !e.repeat) {
        e.preventDefault();
        spaceHeldRef.current = true;
        setSpaceHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [editingId, hasCanvasDialog]);

  // Auto-focus text input before the browser can deliver the next keystroke.
  useLayoutEffect(() => {
    if (!editingId) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    if (editSelectionRef.current === 'end') {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    } else {
      input.select();
    }
  }, [editingId]);

  const isShortcutScopeBlocked = useCallback((element: Element | null): boolean => {
    if (!element) {
      return true;
    }

    return Boolean(
      element.closest('.editor-topbar') ||
        element.closest('.property-panel') ||
        element.closest('.canvas-floating-left') ||
        element.closest('.canvas-floating-right') ||
        element.closest('.drawing-toolbar') ||
        element.closest('.export-dropdown') ||
        element.closest('.floating-panel-hint') ||
        element.closest('.focus-mode-exit')
    );
  }, []);

  const isShortcutCanvasTarget = useCallback((target: EventTarget | null): boolean => {
    if (!canvasRef.current) {
      return false;
    }

    const source = target instanceof Element ? target : (document.activeElement instanceof Element ? document.activeElement : null);
    if (!source) {
      return false;
    }

    if (isShortcutScopeBlocked(source)) {
      return false;
    }

    return source === canvasRef.current || source.closest('svg') !== null;
  }, [canvasRef, isShortcutScopeBlocked]);

  const createChildNode = useCallback(
    (targetId?: string | null, quickCreate = false): string | null => {
      if (!mutateAllowed || hasVisualPreview) {
        return null;
      }

      const parentId = targetId || selectedId || rootNodeId;
      if (!parentId) {
        return null;
      }

      const res = addChild(doc, parentId);
      const organized = layoutCreatedDocument(doc, res.document, [res.selectedId]);
      commit(organized, res.selectedId);
      freshNodeIdsRef.current.add(res.selectedId);
      beginNodeEdit(res.selectedId);
      setEditLabelValue('');
      setQuickCreateState(quickCreate ? res.selectedId : null);
      queueCreatedNodeCenter(res.selectedId);
      return res.selectedId;
    },
    [commit, doc, mutateAllowed, hasVisualPreview, selectedId, rootNodeId, beginNodeEdit, setQuickCreateState, layoutCreatedDocument, queueCreatedNodeCenter]
  );

  const createSiblingNode = useCallback(
    (targetId?: string | null, quickCreate = false): string | null => {
      if (!mutateAllowed || hasVisualPreview) {
        return null;
      }

      const sourceId = targetId || selectedId || rootNodeId;
      if (!sourceId) {
        return null;
      }

      const numbering = suggestNumberedSibling(doc, sourceId);
      const initialNodeLabel = numbering.status === 'suggested' ? numbering.nodeLabel : '';
      const initialEditValue = numbering.status === 'suggested' ? numbering.editValue : '';
      const res = addSibling(doc, sourceId, initialNodeLabel);
      const organized = layoutCreatedDocument(doc, res.document, [res.selectedId]);
      commit(organized, res.selectedId);
      if (!initialEditValue) freshNodeIdsRef.current.add(res.selectedId);
      beginNodeEdit(res.selectedId, initialEditValue, initialEditValue ? 'end' : 'all');
      setQuickCreateState(quickCreate ? res.selectedId : null);
      queueCreatedNodeCenter(res.selectedId);
      if (numbering.status === 'collision') {
        onShowToast(`Nomor ${numbering.nextLabel} sudah dipakai. Node baru dibiarkan tanpa nomor.`);
      }
      return res.selectedId;
    },
    [commit, doc, mutateAllowed, hasVisualPreview, selectedId, rootNodeId, beginNodeEdit, setQuickCreateState, onShowToast, layoutCreatedDocument, queueCreatedNodeCenter]
  );

  const moveSelectedOutline = useCallback((kind: OutlineMoveKind): boolean => {
    if (!mutateAllowed || selectedIds.length !== 1 || !selectedId) return false;
    const result = moveNodeInOutline(doc, selectedId, kind);
    if (!result.moved) return false;
    const organized = result.layoutRootId
      ? layoutBranch(result.document, result.layoutRootId)
      : result.document;
    commit(organized, result.selectedId, [result.selectedId]);
    queueCreatedNodeCenter(result.selectedId);
    const label: Record<OutlineMoveKind, string> = {
      indent: 'Cabang dijadikan anak dari saudara sebelumnya',
      outdent: 'Cabang dinaikkan satu tingkat',
      before: 'Cabang dipindahkan sebelum saudara',
      after: 'Cabang dipindahkan sesudah saudara',
    };
    onShowToast(label[kind]);
    return true;
  }, [commit, doc, mutateAllowed, onShowToast, queueCreatedNodeCenter, selectedId, selectedIds.length]);

  const moveSelectedToNode = useCallback((parentId: string) => {
    const moving = doc.nodes.find((node) => node.id === selectedId);
    if (!mutateAllowed || !moving?.parentId || moving.parentId === parentId || !canReparent(doc, selectedId, parentId)) {
      return;
    }
    const previousParentId = moving.parentId;
    const moved = reparent(doc, selectedId, parentId);
    const layoutRootId = findCommonAncestorId(moved, previousParentId, parentId) ?? rootNodeId;
    const organized = layoutRootId ? layoutBranch(moved, layoutRootId) : moved;
    commit(organized, selectedId, [selectedId]);
    setIsMoveNodeOpen(false);
    queueCreatedNodeCenter(selectedId);
    onShowToast('Cabang dipindahkan ke induk baru');
  }, [commit, doc, mutateAllowed, onShowToast, queueCreatedNodeCenter, rootNodeId, selectedId]);


  // Keyboard Shortcuts Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const isInteractiveControl = Boolean(
        target?.closest('input, textarea, select, button, a, [role="button"], [contenteditable="true"]')
      );
      const isEditableTextControl = Boolean(
        target?.closest('input, textarea, select, [contenteditable="true"]')
      );

      if (e.isComposing || e.keyCode === 229) {
        return;
      }

      if (e.defaultPrevented) {
        return;
      }

      if (hasCanvasDialog) return;

      if (isShareOpen || isShortcutsOpen || isCommandPaletteOpen || isMoveNodeOpen || isVersionHistoryOpen || pendingDeleteId || pendingBulkDeleteIds.length > 0) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (isShareOpen) return;
          if (isShortcutsOpen) setIsShortcutsOpen(false);
          if (isCommandPaletteOpen) setIsCommandPaletteOpen(false);
          if (isMoveNodeOpen) setIsMoveNodeOpen(false);
          if (isVersionHistoryOpen) setIsVersionHistoryOpen(false);
          if (pendingDeleteId) setPendingDeleteId(null);
          if (pendingBulkDeleteIds.length > 0) setPendingBulkDeleteIds([]);
        }
        return;
      }

      if (editingId) {
        if (target !== inputRef.current) {
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          cancelNodeEdit();
          requestAnimationFrame(() => focusCanvas());
          return;
        }

        if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey)) {
          if (!mutateAllowed) {
            endNodeEdit();
            return;
          }

          e.preventDefault();

          if (e.repeat) {
            return;
          }

          if (!selectedNode) {
            endNodeEdit();
            return;
          }

          const renamed = renameNode(doc, editingId, editLabelValue);
          const numbering = e.key === 'Enter' ? suggestNumberedSibling(renamed, editingId) : { status: 'none' as const };

          const shouldContinueQuickCreate =
            e.key === 'Tab'
            || (e.key === 'Enter' && numbering.status !== 'none')
            || (isQuickCreateMode && quickCreateAnchorId === editingId);

          if (shouldContinueQuickCreate) {
            const initialNodeLabel = numbering.status === 'suggested' ? numbering.nodeLabel : '';
            const initialEditValue = numbering.status === 'suggested' ? numbering.editValue : '';
            const nextNode = e.key === 'Tab'
              ? addChild(renamed, editingId)
              : addSibling(renamed, editingId, initialNodeLabel);
            const organized = layoutCreatedDocument(doc, nextNode.document, [nextNode.selectedId], [editingId]);
            freshNodeIdsRef.current.delete(editingId);
            commit(organized, nextNode.selectedId);
            if (!initialEditValue) freshNodeIdsRef.current.add(nextNode.selectedId);
            beginNodeEdit(nextNode.selectedId, initialEditValue, initialEditValue ? 'end' : 'all');
            setQuickCreateState(nextNode.selectedId);
            queueCreatedNodeCenter(nextNode.selectedId);
            if (numbering.status === 'collision') {
              onShowToast(`Nomor ${numbering.nextLabel} sudah dipakai. Node baru dibiarkan tanpa nomor.`);
            }
            return;
          }

          const shouldRecenterEditedNode = freshNodeIdsRef.current.has(editingId);
          freshNodeIdsRef.current.delete(editingId);
          commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(renamed, editingId) : renamed);
          if (shouldRecenterEditedNode) {
            queueCreatedNodeCenter(editingId);
          }
          endNodeEdit();
          focusCanvas();
          return;
        }

        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !isEditableTextControl) {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }

      if (isInteractiveControl) {
        if (e.key === 'Escape' && target?.closest('.property-panel') && isPropertiesOpen) {
          e.preventDefault();
          handlePropertiesPanelToggle(false);
        }
        return;
      }

      if (!isShortcutCanvasTarget(target)) {
        return;
      }

      if (hasVisualPreview) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setThemeDraft(null);
          setRecipeDraft(null);
          setResetThemeStyles(false);
          return;
        }
        if ((e.metaKey || e.ctrlKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          if (e.shiftKey || e.key.toLowerCase() === 'y') handleRedo();
          else handleUndo();
          return;
        }
        const mutationKeys = ['Tab', 'Enter', 'F2', 'Delete', 'Backspace', '[', ']'];
        if (mutationKeys.includes(e.key) || ((e.metaKey || e.ctrlKey) && ['c', 'd', 'v', 'x', 'j'].includes(e.key.toLowerCase()))) {
          e.preventDefault();
          return;
        }
      }

      if (e.key === 'Escape' && resizeRef.current) { e.preventDefault(); cancelResize(); return; }
      if (e.key === 'Escape' && pendingCutRef.current) { e.preventDefault(); cancelCut(); onShowToast('Potong dibatalkan'); return; }
      // A held key must not delete the fallback parent/selection from the previous deletion.
      if ((e.key === 'Delete' || e.key === 'Backspace') && (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); return; }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        if (!mutateAllowed) {
          return;
        }
        e.preventDefault();
        handleAutoLayout();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsFocusMode((prev) => !prev);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && e.key === '?' && !e.altKey) {
        e.preventDefault();
        setIsShortcutsOpen(true);
        return;
      }

      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (connectorMode) {
          setConnectorSourceId(null);
          setConnectorMode(false);
          onShowToast('Mode relasi dibatalkan', 'info');
          return;
        }
        if (isPropertiesOpen) {
          handlePropertiesPanelToggle(false);
          return;
        }
        if (mode === 'coret') {
          setMode('peta');
          setCurrentStroke([]);
          setDrawingStart(null);
          onShowToast('Kembali ke mode peta');
          return;
        }
        if (selectedIds.length > 1) {
          setSelectedIds([selectedId]);
          clearQuickCreateMode();
          onShowToast('Pilihan ganda dibatalkan');
          return;
        }
        if (isCanvasShortcutMode) {
          setIsCanvasShortcutMode(false);
          onShowToast('Mode pintasan kanvas dijeda. Tekan Tab untuk menuju kontrol kanvas.', 'info');
        }
        return;
      }

      if (mode === 'coret' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const drawingShortcut: Record<string, DrawTool> = {
          '1': 'freehand',
          '2': 'highlighter',
          '3': 'rectangle',
          '4': 'diamond',
          '5': 'ellipse',
          '6': 'line',
          '7': 'arrow',
        };
        const nextDrawingTool = drawingShortcut[e.key];
        if (nextDrawingTool) {
          e.preventDefault();
          setDrawTool(nextDrawingTool);
          setSelectedDrawingId(null);
          onShowToast(`${DRAW_TOOL_LABELS[nextDrawingTool]} dipilih`);
          return;
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId && mutateAllowed) {
          e.preventDefault();
          commit(deleteDrawing(doc, selectedDrawingId));
          setSelectedDrawingId(null);
          onShowToast('Coretan dihapus');
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const all = getReadonlyVisibleNodeIds(doc, expandedNodeIds);
        setSelectedIds(all);
        setSelectedId(all[0] ?? rootNodeId);
        clearQuickCreateMode();
        onShowToast(`${all.length} node dipilih`);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && ['c', 'x', 'v'].includes(e.key.toLowerCase())) {
        // Modified/repeated graph shortcuts do not create extra clipboard intents.
        if (e.altKey || e.shiftKey || e.repeat) { e.preventDefault(); return; }
        const operation = e.key.toLowerCase() === 'c' ? 'copy' : e.key.toLowerCase() === 'x' ? 'cut' : 'paste';
        if (mode === 'peta' && (operation === 'copy' || mutateAllowed)) startNativeClipboard(operation);
        // The native default action now targets a real editable receiver, including in WebKit.
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }

      if (e.key === 'Tab' && !e.shiftKey) {
        if (!isCanvasShortcutMode) {
          return;
        }
        e.preventDefault();

        if (e.repeat) {
          return;
        }

        createChildNode(undefined, true);
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();

        if (e.repeat) {
          return;
        }

        createSiblingNode(selectedId, isQuickCreateMode);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePropertiesPanelToggle(!isPropertiesOpen);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        clearQuickCreateMode();
        return;
      }

      if ((e.key === '[' || e.key === ']') && mode === 'peta' && selectedIds.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (selectedNode && doc.nodes.some((node) => node.parentId === selectedNode.id) && mutateAllowed) {
          const shouldCollapse = e.key === '[';
          if (Boolean(selectedNode.collapsed && !expandedNodeIds.has(selectedNode.id)) !== shouldCollapse) {
            changeNodeCollapse(selectedNode.id, shouldCollapse);
            onShowToast(shouldCollapse ? 'Sub-node disembunyikan' : 'Sub-node ditampilkan');
          }
        }
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        if (selectedNode && mutateAllowed) {
          beginNodeEdit(selectedNode.id, selectedNode.label);
        }
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && selectedIds.length === 1 && mode === 'peta') {
        const outlineMoveByKey: Partial<Record<string, OutlineMoveKind>> = {
          ArrowRight: 'indent',
          ArrowLeft: 'outdent',
          ArrowUp: 'before',
          ArrowDown: 'after',
        };
        const outlineMove = outlineMoveByKey[e.key];
        if (outlineMove) {
          e.preventDefault();
          if (!moveSelectedOutline(outlineMove)) {
            onShowToast('Cabang sudah berada di batas urutan ini');
          }
          return;
        }
      }

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const dir = e.key.slice(5).toLowerCase() as 'up' | 'down' | 'left' | 'right';
        const navigationDocument = { ...doc, nodes: doc.nodes.map((node) => expandedNodeIds.has(node.id) ? { ...node, collapsed: false } : node) };
        const nextId = navigateSpatially(navigationDocument, selectedId, dir);
        setSelectedNode(nextId);
        clearQuickCreateMode();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedConnectorId) {
        e.preventDefault();
        if (mutateAllowed) {
          commit(deleteConnector(doc, selectedConnectorId), selectedId, selectedIds);
          setSelectedConnectorId(null);
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNode) {
        if (selectedIds.length > 1) {
          const deletable = copySubtrees(doc, selectedIds.filter((id) => doc.nodes.some((node) => node.id === id && node.parentId !== null))).rootIds;
          if (deletable.length > 0 && mutateAllowed) {
            e.preventDefault();
            setPendingBulkDeleteIds(deletable);
          }
          return;
        }
        if (selectedNode.parentId !== null) {
          if (!mutateAllowed) {
            return;
          }

          e.preventDefault();
          clearQuickCreateMode();
          endNodeEdit();

          const descendants = descendantIds(doc, selectedNode.id);
          if (descendants.length > 0) {
            setPendingDeleteId(selectedNode.id);
          } else {
            const next = deleteSubtree(doc, selectedNode.id);
            const fallbackId = doc.nodes.find((n) => n.id === selectedNode.parentId)?.id ?? rootNodeId;
            commit(next, fallbackId);
            onShowToast('Node dihapus. Tekan Cmd/Ctrl+Z untuk membatalkan.');
          }
        }
        return;
      }

      if (!editingId && e.key === 'Home') {
        e.preventDefault();
        setSelectedNode(rootNodeId);
        panToNode(rootNodeId, doc);
        return;
      }

      if (!editingId && mode !== 'coret' && e.key === '0' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleFitToView();
        return;
      }

      if (
        !editingId &&
        (e.key === '+' ||
          e.key === '=' ||
          ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')))
      ) {
        e.preventDefault();
        setZoom((z) => Math.min(3.0, Number((z + 0.1).toFixed(2))));
        return;
      }

      if (
        !editingId &&
        (e.key === '-' ||
          e.key === '_' ||
          ((e.metaKey || e.ctrlKey) && (e.key === '-' || e.key === '_')))
      ) {
        e.preventDefault();
        setZoom((z) => Math.max(0.2, Number((z - 0.1).toFixed(2))));
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    doc,
    selectedId,
    selectedIds,
    editingId,
    editLabelValue,
    quickCreateAnchorId,
    selectedNode,
    isQuickCreateMode,
    isCanvasShortcutMode,
    rootNodeId,
    isShareOpen,
    isShortcutsOpen,
    isCommandPaletteOpen,
    isMoveNodeOpen,
    pendingDeleteId,
    pendingBulkDeleteIds,
    isVersionHistoryOpen,
    isPropertiesOpen,
    mode,
    mutateAllowed,
    isShortcutCanvasTarget,
    handleAutoLayout,
    onShowToast,
    createChildNode,
    createSiblingNode,
    handleUndo,
    handleRedo,
    beginNodeEdit,
    endNodeEdit,
    cancelNodeEdit,
    setSelectedNode,
    clearQuickCreateMode,
    commit,
    setQuickCreateState,
    handlePropertiesPanelToggle,
    toggleCollapse,
    changeNodeCollapse,
    expandedNodeIds,
    renameNode,
    navigateSpatially,
    cancelCut,
    cancelResize,
    startNativeClipboard,
    duplicateSelection,
    layoutCreatedDocument,
    queueCreatedNodeCenter,
    moveSelectedOutline,
    connectorMode,
    selectedDrawingId,
    selectedConnectorId,
    hasCanvasDialog,
    hasVisualPreview,
  ]);
  // Pointer Handlers for Canvas (Pan, Draw, Drag)
  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (resizeRef.current) { if (resizeRef.current.pointerId !== e.pointerId) cancelResize(); return; }
    if (hasCanvasDialog) return;
    cancelPendingNodeCenter();
    focusCanvas();
    clearQuickCreateMode();

    if (e.pointerType === 'touch') {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!(e.target instanceof Element && e.target.closest('.node-group, .custom-connector'))) svgRef.current?.setPointerCapture(e.pointerId);
      if (activePointersRef.current.size === 2) {
        if (connectorTouchRef.current) connectorTouchRef.current.moved = true;
        for (const pointerId of activePointersRef.current.keys()) svgRef.current?.setPointerCapture(pointerId);
        const [a, b] = [...activePointersRef.current.values()];
        if (a && b) {
          touchGestureRef.current = {
            center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            distance: Math.hypot(b.x - a.x, b.y - a.y),
            zoom: zoomRef.current,
            pan: panRef.current,
          };
          setIsPanning(false);
          setDraggingNodeId(null);
          setDragPointerStart(null);
          setDragPreview(null);
          setDropTargetId(null);
          setCurrentStroke([]);
          setDrawingStart(null);
        }
        return;
      }
    }

    if (e.button === 1 || (spaceHeldRef.current && e.button === 0)) {
      e.preventDefault();
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
      svgRef.current?.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0 && e.pointerType !== 'touch') return;

    if (mode === 'coret') {
      if (hasVisualPreview) return;
      if (!mutateAllowed) {
        // Read-only users can still pan in coret mode via background drag.
      } else {
        svgRef.current?.setPointerCapture(e.pointerId);
        const worldPos = clientToWorld(e.clientX, e.clientY);
        const point: Point = {
          ...worldPos,
          pressure: Number.isFinite(e.pressure) ? Math.max(0, Math.min(1, e.pressure)) : 0.5,
          ...(Number.isFinite(e.timeStamp) ? { t: e.timeStamp } : {}),
        };
        if (isStrokeTool(drawTool)) {
          setCurrentStroke([point]);
          setDrawingStart(null);
        } else if (isShapeTool(drawTool)) {
          setDrawingStart(point);
          setCurrentStroke([point]);
        } else if (drawTool === 'select') {
          const hit = [...doc.drawings].reverse().find((drawing) => drawingContainsPoint(drawing, worldPos));
          setSelectedDrawingId(hit?.id ?? null);
          setCurrentStroke([]);
          setDrawingStart(null);
        } else if (drawTool === 'eraser') {
          const hit = [...doc.drawings].reverse().find((drawing) => drawingContainsPoint(drawing, worldPos));
          if (hit) {
            commit(deleteDrawing(doc, hit.id));
            setSelectedDrawingId(null);
          }
          setCurrentStroke([]);
          setDrawingStart(null);
        }
        return;
      }
    }

    // Background dragging pans; explicit pan gestures take priority above.
    const isConnectorTouch = e.pointerType === 'touch' && e.target instanceof Element && Boolean(e.target.closest('.custom-connector'));
    const isBackground = e.target === svgRef.current || (e.target as SVGElement).id === 'canvas-bg' || isConnectorTouch;
    if (isBackground) {
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
      if (!isConnectorTouch) svgRef.current?.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const resizing = resizeRef.current;
    if (resizing) {
      if (e.pointerId !== resizing.pointerId) return;
      e.preventDefault();
      const point = clientToWorld(e.clientX, e.clientY);
      resizing.nextWidth = Math.max(MANUAL_NODE_SIZE_LIMITS.minWidth, Math.min(MANUAL_NODE_SIZE_LIMITS.maxWidth, resizing.width + 2 * (point.x - resizing.start.x)));
      resizing.nextHeight = Math.max(MANUAL_NODE_SIZE_LIMITS.minHeight, Math.min(MANUAL_NODE_SIZE_LIMITS.maxHeight, resizing.minHeight + 2 * (point.y - resizing.start.y)));
      setResizePreview({ id: resizing.id, width: resizing.nextWidth, minHeight: resizing.nextHeight });
      return;
    }
    const connectorTouch = connectorTouchRef.current;
    if (connectorTouch?.pointerId === e.pointerId && (Math.hypot(e.clientX - connectorTouch.x, e.clientY - connectorTouch.y) >= MIN_DRAG_DISTANCE_PX || activePointersRef.current.size > 1)) connectorTouch.moved = true;
    if (e.pointerType === 'touch' && activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointersRef.current.size >= 2 && touchGestureRef.current) {
        const [a, b] = [...activePointersRef.current.values()];
        if (a && b) {
          const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
          const gesture = touchGestureRef.current;
          const rect = svgRef.current?.getBoundingClientRect();
          const transformed = calculateTouchGesture(gesture, center, distance, rect ?? { left: 0, top: 0, width: 1000, height: 700 });
          setZoom(transformed.zoom);
          setPan(transformed.pan);
          return;
        }
      }
    }
    if (mode === 'coret' && currentStroke.length > 0) {
      if (!mutateAllowed) {
        return;
      }
      const worldPos = clientToWorld(e.clientX, e.clientY);
      const point: Point = {
        ...worldPos,
        pressure: Number.isFinite(e.pressure) ? Math.max(0, Math.min(1, e.pressure)) : 0.5,
        ...(Number.isFinite(e.timeStamp) ? { t: e.timeStamp } : {}),
      };
      if (isShapeTool(drawTool) && drawingStart) {
        setCurrentStroke([drawingStart, point]);
      } else if (isStrokeTool(drawTool)) {
        setCurrentStroke((pts) => [...pts, point]);
      }
      return;
    }

    if (isPanning) {
      const rect = svgRef.current?.getBoundingClientRect();
      const worldPerPixel = rect ? 1 / calculateSvgScale(rect, zoom) : (1 / zoom);
      const dx = (e.clientX - panStart.x) * worldPerPixel;
      const dy = (e.clientY - panStart.y) * worldPerPixel;
      setPan((p) => ({ x: p.x - dx, y: p.y - dy }));
      setPanStart({ x: e.clientX, y: e.clientY });
      return;
    }

    if (draggingNodeId && dragStartPos && mutateAllowed) {
      if (!dragPointerStart || Math.hypot(e.clientX - dragPointerStart.x, e.clientY - dragPointerStart.y) < MIN_DRAG_DISTANCE_PX) {
        return;
      }
      const worldPos = clientToWorld(e.clientX, e.clientY);
      const targetX = Math.round(worldPos.x - dragStartPos.x);
      const targetY = Math.round(worldPos.y - dragStartPos.y);
      setDragPreview({ id: draggingNodeId, x: targetX, y: targetY });
      const visibleIds = new Set(getReadonlyVisibleNodeIds(doc, expandedNodeIds));
      const candidate = doc.nodes.filter((node) => visibleIds.has(node.id)).reverse().find((item) => {
        if (!canReparent(doc, draggingNodeId, item.id)) return false;
        const rendered = computeNodeRenderDimensions(item);
        return Math.abs(worldPos.x - item.x) <= rendered.width / 2 && Math.abs(worldPos.y - item.y) <= rendered.height / 2;
      });
      setDropTargetId(candidate?.id ?? null);
    }
  };

  const handlePointerUp = (e: PointerEvent<SVGSVGElement>) => {
    const resizing = resizeRef.current;
    if (resizing) {
      if (e.pointerId !== resizing.pointerId) return;
      cancelResize();
      if (svgRef.current?.hasPointerCapture?.(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
      if (mutateAllowed && !hasVisualPreview && resizing.source === latestDocumentRef.current && (resizing.nextWidth !== resizing.width || resizing.nextHeight !== resizing.minHeight)) {
        const next = resizeNode(latestDocumentRef.current, resizing.id, resizing.nextWidth, resizing.nextHeight);
        commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(next, resizing.id) : next, resizing.id);
      }
      return;
    }
    if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) touchGestureRef.current = null;
    if (mode === 'coret') {
      if (mutateAllowed) {
        if (currentStroke.length > 1 && isStrokeTool(drawTool)) {
          const nextDoc = appendStroke(doc, currentStroke, drawTool);
          const lastDrawing = nextDoc.drawings.at(-1);
          if (lastDrawing) {
            lastDrawing.color = drawColor;
            if (drawTool === 'highlighter') {
              lastDrawing.opacity = 0.35;
            }
          }
          commit(nextDoc);
        } else if (currentStroke.length > 1 && drawingStart && isShapeTool(drawTool)) {
          const shape = createShapeDrawing(drawTool, drawingStart, currentStroke.at(-1)!, drawColor);
          commit(appendDrawing(doc, shape));
        }
      }
      setCurrentStroke([]);
      setDrawingStart(null);
    }

    if (isPanning) {
      setIsPanning(false);
    }

    if (draggingNodeId && dragPreview && mutateAllowed) {
      let next = moveNode(doc, draggingNodeId, dragPreview.x, dragPreview.y);
      if (dropTargetId && canReparent(next, draggingNodeId, dropTargetId)) {
        next = reparent(next, draggingNodeId, dropTargetId);
        onShowToast('Node dipindahkan menjadi anak dari target');
      }
      setDraggingNodeId(null);
      setDragPointerStart(null);
      setDragStartPos(null);
      setDragPreview(null);
      setDropTargetId(null);
      commit(next, draggingNodeId);
    } else if (draggingNodeId) {
      setDraggingNodeId(null);
      setDragPointerStart(null);
      setDragStartPos(null);
      setDragPreview(null);
      setDropTargetId(null);
    }
  };

  const handlePointerCancel = (e: PointerEvent<SVGSVGElement>) => {
    cancelResize();
    if (connectorTouchRef.current?.pointerId === e.pointerId) connectorTouchRef.current = null;
    if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }
    activePointersRef.current.delete(e.pointerId);
    touchGestureRef.current = null;
    setIsPanning(false);
    setCurrentStroke([]);
    setDrawingStart(null);
    setDraggingNodeId(null);
    setDragPointerStart(null);
    setDragStartPos(null);
    setDragPreview(null);
    setDropTargetId(null);
  };

  const handleStyleChange = (patch: Partial<NodeStyle>) => {
    if (!mutateAllowed || scopedNodeIds.length === 0) return;
    if (scopedNodes.every((node) => Object.entries(patch).every(([key, value]) => node.style[key as keyof NodeStyle] === value))) return;
    const next = reflowStyledNodes(doc, applyNodeStyle(doc, scopedNodeIds, patch));
    commit(next, selectedId, selectedIds);
    if (isPropertiesOpen) queuePanelAwareCenter(selectedId);
  };
  const handleColorChange = (color: string, textColor: string) => handleStyleChange({ color, textColor });
  const handleResetNodeColors = () => {
    if (!mutateAllowed || scopedNodeIds.length === 0) return;
    commit(resetNodeColors(doc, scopedNodeIds), selectedId, selectedIds);
  };
  const handleChildColorInheritance = (enabled: boolean) => {
    if (!mutateAllowed || scopedNodeIds.length === 0 || (!mixedChildColorInheritance && childColorInheritanceEnabled === enabled)) return;
    commit(setChildColorInheritance(doc, scopedNodeIds, enabled), selectedId, selectedIds);
  };
  const handleShapeChange = (shape: NodeShape) => handleStyleChange({ shape });
  const handleFontSizeChange = (fontSize: number) => handleStyleChange({ fontSize });
  const handleHierarchyLineChange = (patch: Partial<HierarchyLineStyle>) => {
    if (!mutateAllowed || hierarchyNodes.length === 0) return;
    commit(applyHierarchyLineStyle(doc, scopedNodeIds, patch), selectedId, selectedIds);
  };
  const handleConnectorChange = (patch: Partial<Pick<Connector, 'label' | 'color' | 'dashed' | 'arrow'>>) => {
    if (!mutateAllowed || !selectedConnector) return;
    if (Object.entries(patch).every(([key, value]) => selectedConnector[key as keyof Connector] === value)) return;
    commit(updateConnector(doc, selectedConnector.id, patch), selectedId, selectedIds);
  };

  // Node Notes Change Handler
  const beginNotesEdit = () => {
    if (!mutateAllowed || !selectedNode) return;
    notesEditBaseRef.current = { nodeId: selectedNode.id, value: selectedNode.notes ?? '' };
    setNotesDraft(notesConflictDraft?.nodeId === selectedNode.id ? notesConflictDraft.value : selectedNode.notes ?? '');
    setNotesEditingId(selectedNode.id);
  };

  const handleNotesChange = (notes: string) => {
    if (!mutateAllowed) {
      return;
    }
    if (!selectedNode) return;
    if (notesEditBaseRef.current?.nodeId !== selectedNode.id) {
      notesEditBaseRef.current = { nodeId: selectedNode.id, value: selectedNode.notes ?? '' };
    }
    setNotesEditingId(selectedNode.id);
    setNotesDraft(notes);
    setNotesConflictDrafts((conflicts) => Object.hasOwn(conflicts, selectedNode.id) ? { ...conflicts, [selectedNode.id]: notes } : conflicts);
  };

  const commitTitleDraft = useCallback(() => {
    if (!mutateAllowed) return;
    setIsTitleEditing(false);
    const nextTitle = titleDraft.trim() || 'Peta Baru';
    if (nextTitle !== doc.title) commit({ ...doc, title: nextTitle });
  }, [commit, doc, mutateAllowed, titleDraft]);

  const commitNotesDraft = useCallback(() => {
    const session = notesEditBaseRef.current;
    notesEditBaseRef.current = null;
    setNotesEditingId(null);
    if (!mutateAllowed || !session || Object.hasOwn(notesConflictDrafts, session.nodeId)) return;
    const currentDocument = latestDocumentRef.current;
    const currentNode = currentDocument.nodes.find((node) => node.id === session.nodeId);
    if (!currentNode) return;
    const currentNotes = currentNode.notes ?? '';
    if (notesDraft === session.value || notesDraft === currentNotes) return;
    if (currentNotes !== session.value) {
      setNotesConflictDrafts((conflicts) => ({ ...conflicts, [session.nodeId]: notesDraft }));
      onShowToast('Catatan berubah di dokumen terbaru. Pilih draf Anda atau catatan terbaru di panel.', 'info');
      return;
    }
    const nodes = currentDocument.nodes.map((node) => node.id === session.nodeId ? { ...node, notes: notesDraft } : node);
    commit({ ...currentDocument, nodes }, selectedId, selectedIds);
  }, [commit, mutateAllowed, notesConflictDrafts, notesDraft, onShowToast, selectedId, selectedIds]);

  const resolveNotesConflict = (useDraft: boolean) => {
    if (!notesConflictDraft || !mutateAllowed) return;
    if (useDraft) {
      const currentDocument = latestDocumentRef.current;
      if (currentDocument.nodes.some((node) => node.id === notesConflictDraft.nodeId)) {
        const nodes = currentDocument.nodes.map((node) => node.id === notesConflictDraft.nodeId ? { ...node, notes: notesConflictDraft.value } : node);
        commit({ ...currentDocument, nodes }, selectedId, selectedIds);
      }
    }
    notesEditBaseRef.current = null;
    setNotesEditingId(null);
    setNotesConflictDrafts((conflicts) => {
      const next = { ...conflicts };
      delete next[notesConflictDraft.nodeId];
      return next;
    });
  };

  // Clear all drawings
  const handleClearDrawings = () => {
    if (!mutateAllowed) {
      return;
    }
    if (doc.drawings.length === 0) return;
    commit({ ...doc, drawings: [] });
    onShowToast('Semua coretan dihapus');
  };

  // Export handlers
  const handleExport = async (format: 'svg' | 'json' | 'txt' | 'md' | 'png' | 'pdf') => {
    const filename = doc.title.trim() || 'peta-community';
    try {
      const portableSvg = format === 'svg' || format === 'png' || format === 'pdf'
        ? documentToSvg(doc, { attachmentUrls: localPreview ? {} : await resolveDrawingImageDataUrls(doc), colorMode: mapColorMode })
        : undefined;
      if (format === 'svg') {
        downloadBlob(`${filename}.svg`, portableSvg!, 'image/svg+xml');
        onShowToast('Peta berhasil diekspor sebagai SVG');
      } else if (format === 'json') {
        downloadBlob(`${filename}.json`, JSON.stringify(doc, null, 2), 'application/json');
        onShowToast('Peta berhasil diekspor sebagai JSON');
      } else if (format === 'txt') {
        const txtContent = documentToText(doc);
        downloadBlob(`${filename}.txt`, txtContent, 'text/plain');
        onShowToast('Peta berhasil diekspor sebagai Teks');
      } else if (format === 'md') {
        const mdContent = documentToMarkdown(doc);
        downloadBlob(`${filename}.md`, mdContent, 'text/markdown');
        onShowToast('Peta berhasil diekspor sebagai Markdown');
      } else if (format === 'png') {
        const img = new Image();
        const blob = new Blob([portableSvg!], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        await new Promise<void>((resolve, reject) => {
          img.onload = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Gambar ekspor tidak dapat dirender'));
          };
          img.src = url;
        });
        const canvas = document.createElement('canvas');
        const svgSize = /<svg\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/i.exec(portableSvg!);
        const scene = computeDocumentSceneBounds(doc, { includeDrawings: true, includeConnectors: true, padding: 100 });
        const sourceWidth = Number(svgSize?.[1] ?? (scene.width || 1000));
        const sourceHeight = Number(svgSize?.[2] ?? (scene.height || 700));
        const exportScale = Math.min(3, Math.max(1, 2400 / Math.max(sourceWidth, sourceHeight)));
        canvas.width = Math.max(1, Math.min(6000, Math.round(sourceWidth * exportScale)));
        canvas.height = Math.max(1, Math.min(6000, Math.round(sourceHeight * exportScale)));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Kanvas ekspor tidak tersedia di browser ini');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG tidak dapat dibuat')), 'image/png');
        });
        downloadBlob(`${filename}.png`, pngBlob, 'image/png');
        onShowToast('Peta berhasil diekspor sebagai PNG');
      } else if (format === 'pdf') {
        // Keep a reference to the new same-origin document for printing, then
        // sever its opener before adding the exported content.
        const printWindow = window.open('about:blank', '_blank');
        if (!printWindow) throw new Error('Jendela ekspor PDF diblokir browser. Izinkan pop-up lalu coba lagi.');
        printWindow.opener = null;
        printWindow.addEventListener('load', () => printWindow.print(), { once: true });
        printWindow.document.write(`<!doctype html><html><head><title>${filename.replace(/[<>]/gu, '')}</title><style>@page{size:auto;margin:12mm}html,body{margin:0;background:#fff}svg{display:block;width:100%;height:auto;max-height:calc(100vh - 24mm)}</style></head><body>${portableSvg!}</body></html>`);
        printWindow.document.close();
        printWindow.focus();
        onShowToast('Dialog cetak PDF dibuka. Pilih Save as PDF untuk mengunduh.');
      }
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : 'Peta tidak dapat diekspor', 'error');
    }
  };

  const responsiveViewBox = resolveResponsiveViewBox(
    canvasSize.width || 1000,
    canvasSize.height || 700,
    zoom,
  );
  const viewBoxW = responsiveViewBox.width;
  const viewBoxH = responsiveViewBox.height;
  const viewBoxX = -viewBoxW / 2 + pan.x;
  const viewBoxY = -viewBoxH / 2 + pan.y;
  const canvasWorldScale = (canvasSize.height || 700) / viewBoxH;
  const minimumTouchTargetWorld = isMobileLayout ? 44 / Math.max(0.001, canvasWorldScale) : 0;
  const nodeById = useMemo(() => new Map(visualDoc.nodes.map((node) => [node.id, node])), [visualDoc]);
  const childrenByParent = useMemo(() => {
    const result = new Map<string, typeof doc.nodes>();
    doc.nodes.forEach((node) => {
      if (!node.parentId) return;
      const children = result.get(node.parentId) ?? [];
      children.push(node);
      result.set(node.parentId, children);
    });
    result.forEach((children) => children.sort((first, second) => (first.order - second.order) || first.id.localeCompare(second.id)));
    return result;
  }, [doc]);
  const visibleNodeList = useMemo(() => {
    const ids = new Set(getReadonlyVisibleNodeIds(visualDoc, expandedNodeIds));
    return visualDoc.nodes.filter((node) => ids.has(node.id));
  }, [visualDoc, expandedNodeIds]);
  const renderedNodeList = useMemo(() => {
    const marginX = viewBoxW * 0.2 + 180;
    const marginY = viewBoxH * 0.2 + 180;
    return visibleNodeList.filter((node) => {
      if (selectedIds.includes(node.id) || dragPreview?.id === node.id) return true;
      const rendered = computeNodeRenderDimensions(node);
      return node.x + rendered.width / 2 >= viewBoxX - marginX
        && node.x - rendered.width / 2 <= viewBoxX + viewBoxW + marginX
        && node.y + rendered.height / 2 >= viewBoxY - marginY
        && node.y - rendered.height / 2 <= viewBoxY + viewBoxH + marginY;
    });
  }, [dragPreview?.id, selectedIds, viewBoxH, viewBoxW, viewBoxX, viewBoxY, visibleNodeList]);
  const renderedDrawingList = useMemo(() => {
    const marginX = viewBoxW * 0.2 + 180;
    const marginY = viewBoxH * 0.2 + 180;
    return doc.drawings.filter((drawing) => drawing.id === selectedDrawingId || drawingIntersectsViewport(
      drawing,
      viewBoxX - marginX,
      viewBoxY - marginY,
      viewBoxX + viewBoxW + marginX,
      viewBoxY + viewBoxH + marginY,
    ));
  }, [doc.drawings, selectedDrawingId, viewBoxH, viewBoxW, viewBoxX, viewBoxY]);
  const outlineEntries = useMemo(() => {
    const query = outlineQuery.trim().toLocaleLowerCase();
    const result: Array<{ node: typeof doc.nodes[number]; level: number; hasChildren: boolean }> = [];
    const walk = (node: typeof doc.nodes[number], level: number): boolean => {
      const children = childrenByParent.get(node.id) ?? [];
      const descendantMatch = children.map((child) => walk(child, level + 1)).some(Boolean);
      const selfMatch = !query || node.label.toLocaleLowerCase().includes(query);
      if (selfMatch || descendantMatch) {
        result.push({ node, level, hasChildren: children.length > 0 });
      }
      return selfMatch || descendantMatch;
    };
    const root = doc.nodes.find((node) => node.parentId === null);
    if (root) walk(root, 1);
    return query ? result.sort((first, second) => first.level - second.level || first.node.order - second.node.order) : result.reverse();
  }, [childrenByParent, doc.nodes, outlineQuery]);

  const handleOutlineSelect = useCallback((nodeId: string) => {
    const current = latestDocumentRef.current;
    if (!current.nodes.some((node) => node.id === nodeId)) return;
    setExpandedNodeIds((previous) => new Set([...previous, ...nodeAncestorIds(current, nodeId)]));
    setBranchFocusRootId(null);
    setSelectedNode(nodeId);
    queuePanelAwareCenter(nodeId);
    focusCanvas();
  }, [focusCanvas, queuePanelAwareCenter, setSelectedNode]);

  useEffect(() => {
    if (!nodeNavigation || nodeNavigation.mapId !== doc.mapId || consumedNavigationRef.current === nodeNavigation.requestId || isGuideVisible || !canvasSize.width) return;
    consumedNavigationRef.current = nodeNavigation.requestId;
    if (doc.nodes.some((node) => node.id === nodeNavigation.nodeId)) handleOutlineSelect(nodeNavigation.nodeId);
    else onShowToast('Node hasil pencarian sudah tidak tersedia', 'error');
  }, [nodeNavigation, doc.mapId, doc.nodes, isGuideVisible, canvasSize.width, handleOutlineSelect, onShowToast]);

  const downloadVisibleDraft = () => {
    let snapshot = structuredClone(latestDocumentRef.current);
    if (isTitleEditing && titleDraft.trim()) snapshot.title = titleDraft.trim();
    if (editingId) snapshot = renameNode(snapshot, editingId, editLabelValue);
    snapshot.nodes = snapshot.nodes.map((node) => ({
      ...node,
      ...(Object.hasOwn(notesConflictDrafts, node.id) ? { notes: notesConflictDrafts[node.id]! } : {}),
      ...(notesEditingId === node.id ? { notes: notesDraft } : {}),
    }));
    onDownloadDraft?.(snapshot);
  };
  const syncLabel = isReadOnly
    ? 'Mode baca'
    : localPersistenceError && syncState !== 'saved'
      ? 'Penyimpanan perangkat gagal'
    : syncState === 'dirty'
      ? 'Ada perubahan belum tersimpan'
      : syncState === 'saving'
        ? 'Menyimpan...'
        : syncState === 'saved'
          ? 'Tersimpan di server'
          : syncState === 'offline'
            ? 'Offline, tersimpan lokal'
            : syncState === 'error'
              ? 'Gagal sinkron'
              : serverConnected === null
                ? 'Memeriksa sinkronisasi...'
                : serverConnected
                  ? 'Tersinkron ke server'
                  : 'Disimpan lokal';
  const mobileSyncLabel = isReadOnly
    ? 'Baca'
    : localPersistenceError && syncState !== 'saved'
      ? 'Gagal lokal'
    : syncState === 'dirty'
      ? 'Belum simpan'
      : syncState === 'saving'
        ? 'Menyimpan'
        : syncState === 'saved'
          ? 'Tersimpan'
          : syncState === 'offline'
            ? 'Offline'
            : syncState === 'error'
              ? 'Gagal'
              : serverConnected === false
                ? 'Lokal'
                : 'Online';

  const zoomToSelection = () => {
    if (!selectedNode) return;
    setZoom(1.25);
    panToNode(selectedNode.id, doc);
  };
  return (
    <div className={`editor-shell map-theme-${visualDoc.theme || 'minimal'} ${isFocusMode ? 'focus-mode' : ''}`} style={{
      '--map-canvas-bg': mapVisualTokens.canvas, '--map-grid-color': mapVisualTokens.grid,
      '--map-edge-default': mapVisualTokens.accent, '--map-edge-halo': mapVisualTokens.edgeHalo,
      '--map-port-bg': mapVisualTokens.portBackground,
      '--editor-dock-height': `${dockHeight}px`,
    } as CSSProperties}>
      <div inert={isFullMobileProperties || hasCanvasDialog || undefined}>
        <LocalPersistenceNotice {...(localPersistenceError ? { localPersistenceError } : {})} {...(onRetryLocalPersistence ? { onRetryLocalPersistence } : {})} {...(onDownloadDraft ? { onDownloadDraft: downloadVisibleDraft } : {})} />
      </div>
      {/* Topbar */}
      <header className="editor-topbar" inert={isFullMobileProperties || hasCanvasDialog || undefined} aria-hidden={isFullMobileProperties || hasCanvasDialog || undefined}>
        {onBack && (
          <button className="btn back" onClick={onBack} title="Kembali ke daftar peta">
            <ArrowLeft size={16} /> Daftar peta
          </button>
        )}

        <div className="title-edit-wrap">
            <input
              className="title-input"
              value={titleDraft}
              aria-label="Judul peta"
              readOnly={isReadOnly}
              onChange={(e) => {
                if (!mutateAllowed) {
                  return;
                }
                setTitleDraft(e.target.value);
              }}
              onFocus={() => setIsTitleEditing(true)}
              onBlur={commitTitleDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setTitleDraft(doc.title);
                  event.currentTarget.blur();
                }
              }}
            />
          <div className={`save-indicator sync-${syncState}`} role="status" title={syncError ?? syncLabel}>
            {localPersistenceError || syncState === 'error' ? <AlertTriangle size={14} /> : <Check size={14} />}
            <span>{syncLabel}</span>
            {(syncState === 'error' || syncState === 'offline') && !syncConflict && onRetrySync && (
              <button type="button" className="sync-retry" onClick={onRetrySync}>Coba lagi</button>
            )}
            {syncConflict && onLoadServerVersion && (
              <button type="button" className="sync-retry" onClick={() => void handleLoadServerVersion()}>Muat versi server</button>
            )}
            {syncConflict && onSaveConflictCopy && (
              <button type="button" className="sync-retry" onClick={onSaveConflictCopy}>Simpan sebagai salinan</button>
            )}
          </div>
          <div className={`mobile-save-indicator sync-${syncState}`} role="status" title={syncError ?? syncLabel}>
            {localPersistenceError ? (
              <AlertTriangle size={13} aria-hidden="true" />
            ) : syncState === 'saving' ? (
              <RefreshCw size={13} aria-hidden="true" />
            ) : syncState === 'offline' ? (
              <WifiOff size={13} aria-hidden="true" />
            ) : syncState === 'error' ? (
              <AlertTriangle size={13} aria-hidden="true" />
            ) : (
              <Check size={13} aria-hidden="true" />
            )}
            <span>{mobileSyncLabel}</span>
            {syncConflict && onLoadServerVersion && (
              <button type="button" className="sync-retry" onClick={() => void handleLoadServerVersion()}>Server</button>
            )}
            {syncConflict && onSaveConflictCopy && (
              <button type="button" className="sync-retry" onClick={onSaveConflictCopy}>Salinan</button>
            )}
          </div>
        </div>

        <div className={`editor-actions ${isFocusMode ? 'focus-mode' : ''}`}>
          <button
            className="icon-btn editor-action-secondary"
            title={
              isFocusMode ? 'Keluar mode fokus (Ctrl/Cmd+Shift+F)' : 'Aktifkan mode fokus (Ctrl/Cmd+Shift+F)'
            }
            aria-label={isFocusMode ? 'Keluar mode fokus' : 'Aktifkan mode fokus'}
            aria-pressed={isFocusMode}
            onClick={() => setIsFocusMode((prev) => !prev)}
          >
            {isFocusMode ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>

          <button
            className="icon-btn"
            title={isPropertiesOpen ? 'Sembunyikan panel properti' : 'Tampilkan panel properti'}
            aria-label={isPropertiesOpen ? 'Sembunyikan panel properti' : 'Tampilkan panel properti'}
            aria-controls="node-properties-panel"
            aria-expanded={isPropertiesOpen}
            onClick={() => handlePropertiesPanelToggle(!isPropertiesOpen)}
          >
            {isPropertiesOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
          <button
            className="icon-btn editor-action-secondary editor-undo-action"
            title="Undo (Cmd+Z)"
            aria-label="Urungkan tindakan"
            disabled={isReadOnly || history.length === 0}
            onClick={handleUndo}
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon-btn editor-action-secondary"
            title="Ulangi (Cmd+Shift+Z)"
            aria-label="Ulangi tindakan"
            disabled={isReadOnly || redoStack.length === 0}
            onClick={handleRedo}
          >
            <Redo2 size={16} />
          </button>

          <button className="icon-btn command-trigger" title="Cari node dan perintah (Cmd/Ctrl+K)" aria-label="Cari node dan perintah" onClick={() => setIsCommandPaletteOpen(true)}><Search size={16} /></button>
          <button
            className="icon-btn editor-action-secondary"
            title={isOutlineOpen ? 'Sembunyikan outline peta' : 'Tampilkan outline peta'}
            aria-label={isOutlineOpen ? 'Sembunyikan outline peta' : 'Tampilkan outline peta'}
            aria-controls="editor-outline-panel"
            aria-expanded={isOutlineOpen}
            onClick={() => setIsOutlineOpen((value) => !value)}
          >
            <ListTree size={16} />
          </button>

          {!localPreview && (
            <button className="btn primary desktop-share" disabled={isReadOnly} onClick={() => setIsShareOpen(true)}>
              <Share2 size={15} /> Bagikan
            </button>
          )}

          <div className="compact-more-wrap" ref={moreWrapRef}>
            <button ref={moreTriggerRef} className="btn compact-more-trigger" aria-expanded={isMoreOpen} aria-controls="editor-more-actions" onClick={() => setIsMoreOpen((value) => !value)}><MoreHorizontal size={16} /> Lainnya</button>
            {isMoreOpen && (
              <div id="editor-more-actions" className="compact-more-menu" aria-label="Tindakan lainnya">
                <button aria-pressed={isFocusMode} onClick={() => { setIsFocusMode((value) => !value); setIsMoreOpen(false); }}><EyeOff size={15} /> Mode fokus</button>
                {!isMobileLayout && (
                  <>
                    <span className="compact-menu-label">Posisi panel</span>
                    <button
                      aria-pressed={propertyPanelMode === 'right'}
                      onClick={() => { moreTriggerRef.current?.focus(); setPropertyPanelMode('right'); setIsMoreOpen(false); }}
                    ><PanelRightOpen size={15} /> Samping</button>
                    <button
                      aria-pressed={propertyPanelMode === 'bottom'}
                      onClick={() => { moreTriggerRef.current?.focus(); setPropertyPanelMode('bottom'); setIsMoreOpen(false); }}
                    ><PanelRightOpen size={15} /> Bawah Tengah</button>
                    <button
                      aria-pressed={propertyPanelMode === 'top'}
                      onClick={() => { moreTriggerRef.current?.focus(); setPropertyPanelMode('top'); setIsMoreOpen(false); }}
                    ><PanelRightOpen size={15} /> Tab Atas</button>
                  </>
                )}
                <button disabled={isReadOnly} onClick={() => { moreTriggerRef.current?.focus(); handleAutoLayout(); setIsMoreOpen(false); }}><RotateCcw size={15} /> Rapikan peta</button>
                <button onClick={() => { moreTriggerRef.current?.focus(); setIsCommandPaletteOpen(true); setIsMoreOpen(false); }}><Search size={15} /> Cari node dan perintah</button>
                <button onClick={() => { moreTriggerRef.current?.focus(); setIsShortcutsOpen(true); setIsMoreOpen(false); }}><CircleHelp size={15} /> Pintasan keyboard</button>
                {!localPreview && (
                  <>
                    <button onClick={() => { moreTriggerRef.current?.focus(); setIsVersionHistoryOpen(true); setIsMoreOpen(false); }}><History size={15} /> Riwayat versi</button>
                    <button disabled={isReadOnly} onClick={() => { moreTriggerRef.current?.focus(); setIsShareOpen(true); setIsMoreOpen(false); }}><Share2 size={15} /> Bagikan</button>
                  </>
                )}
                <span className="compact-menu-label">Ekspor</span>
                {(['svg', 'json', 'txt', 'md', 'png', 'pdf'] as const).map((format) => (
                  <button key={format} onClick={() => { void handleExport(format); setIsMoreOpen(false); }}><Download size={15} /> {format.toUpperCase()}</button>
                ))}
              </div>
            )}
          </div>
        </div>
        </header>

        {/* Storage usage warning banner */}
        {(() => {
          const usage = getStorageUsage();
          if (usage.isWarning) {
            return (
              <div className="storage-warning" style={{ background: 'var(--bg-warning)', color: 'var(--text-on-warning)', padding: '4px 8px', fontSize: '12px', textAlign: 'center' }}>
                Penyimpanan hampir penuh: {usage.usedFormatted} ({usage.percent}%)
              </div>
            );
          }
          return null;
        })()}

        {/* Editor Main Canvas & Property Panel */}
        <div
          inert={hasCanvasDialog || undefined}
          aria-hidden={hasCanvasDialog || undefined}
          className={`editor-body ${isPropertiesOpen ? 'properties-open' : 'properties-closed'} ${
            isFocusMode ? 'focus-mode' : ''
          } panel-mode-${effectivePanelMode}`}
        >
          <button
            className="btn floating-panel-hint"
            aria-controls="node-properties-panel"
            aria-expanded={isPropertiesOpen}
            aria-label={isPropertiesOpen ? 'Tutup panel properti' : 'Buka panel properti'}
            onClick={() => handlePropertiesPanelToggle(!isPropertiesOpen)}
          >
            {isPropertiesOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            <span>{isPropertiesOpen ? 'Tutup properti' : 'Properti node'}</span>
          </button>

          {isFocusMode && (
            <button className="btn focus-mode-exit" onClick={() => setIsFocusMode(false)}>
              Keluar mode fokus
            </button>
          )}

          {isOutlineOpen && (
            <aside
              id="editor-outline-panel"
              className="editor-outline-panel"
              aria-label="Outline peta"
              aria-hidden={isFullMobileProperties}
              inert={isFullMobileProperties || undefined}
              style={{
                position: 'absolute',
                zIndex: 8,
                top: 12,
                left: 12,
                width: 'min(280px, calc(100% - 24px))',
                maxHeight: 'min(70vh, 560px)',
                overflow: 'auto',
                padding: 12,
                border: '1px solid var(--border-default)',
                borderRadius: 10,
                background: 'var(--bg-surface-elevated)',
                boxShadow: '0 12px 32px rgba(0,0,0,.28)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>Outline peta</strong>
                <button type="button" className="icon-btn" aria-label="Tutup outline peta" onClick={() => setIsOutlineOpen(false)}>×</button>
              </div>
              <label className="sr-only" htmlFor="editor-outline-search">Cari di outline</label>
              <input
                ref={outlineSearchRef}
                id="editor-outline-search"
                type="search"
                value={outlineQuery}
                placeholder="Cari node…"
                onChange={(event) => setOutlineQuery(event.target.value)}
                style={{ width: '100%', marginBottom: 8 }}
              />
              <div role="tree" aria-label="Struktur node peta">
                {outlineEntries.length === 0 ? (
                  <p style={{ margin: 4, color: 'var(--text-secondary)', fontSize: 12 }}>Node yang dicari belum ada.</p>
                ) : outlineEntries.map(({ node, level, hasChildren }) => (
                  <button
                    key={node.id}
                    type="button"
                    role="treeitem"
                    aria-level={level}
                    aria-expanded={hasChildren ? !node.collapsed : undefined}
                    aria-current={selectedId === node.id ? 'true' : undefined}
                    onClick={() => handleOutlineSelect(node.id)}
                    style={{
                      display: 'block',
                      width: '100%',
                      minHeight: 36,
                      padding: `7px 8px 7px ${8 + Math.max(0, level - 1) * 16}px`,
                      border: 0,
                      borderRadius: 6,
                      textAlign: 'left',
                      color: selectedId === node.id ? 'var(--text-on-accent, #071014)' : 'var(--text-primary)',
                      background: selectedId === node.id ? 'var(--accent-primary)' : 'transparent',
                      cursor: 'pointer',
                      fontSize: 12,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {hasChildren ? `${node.collapsed ? '▸' : '▾'} ` : '· '}{node.label.trim() || 'Tanpa judul'}
                  </button>
                ))}
              </div>
            </aside>
          )}

        {/* Canvas Viewport (Fixed background grid via CSS) */}
        <div
          ref={canvasRef}
          tabIndex={0}
          role="application"
          aria-label="Editor mind map. Gunakan Tab untuk membuat anak, Enter untuk membuat saudara, dan tombol panah untuk berpindah node."
          aria-describedby="canvas-keyboard-help"
          aria-keyshortcuts="Tab Enter ArrowUp ArrowDown ArrowLeft ArrowRight Control+J Meta+J Control+Z Meta+Z Control+C Meta+C Control+X Meta+X Control+V Meta+V"
          inert={isFullMobileProperties}
          aria-hidden={isFullMobileProperties}
          className={`canvas-viewport ${spaceHeld ? 'cursor-grab' : ''} ${isPanning && spaceHeld ? 'cursor-grabbing' : ''}`}
          onFocus={(event) => {
            if (event.target === event.currentTarget) { setIsCanvasShortcutMode(true); window.getSelection()?.removeAllRanges(); }
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files') && mutateAllowed) event.preventDefault();
          }}
          onDrop={(event) => {
            const file = event.dataTransfer.files[0];
            if (!file || !mutateAllowed) return;
            event.preventDefault();
            void handleAttachmentUpload(file);
          }}
          onCopy={(event) => copySelection(event, 'copy')}
          onCut={(event) => copySelection(event, 'cut')}
          onPaste={(event) => {
            try {
              if (event.defaultPrevented || !mutateAllowed || !clipboardScopeAllowed(event.target)) return;
              const payload = readNodeClipboard(event.clipboardData);
              if (payload) { event.preventDefault(); pasteSelection(payload); return; }
              cancelCut();
              consumedCutTokensRef.current.clear();
              const file = getClipboardAttachmentFile(event.clipboardData);
              if (file) {
                event.preventDefault();
                void handleAttachmentUpload(file);
                return;
              }
              const pastedText = typeof event.clipboardData.getData === 'function'
                ? event.clipboardData.getData('text/plain').trim()
                : '';
              if (selectedNode && /^https?:\/\/\S+$/i.test(pastedText)) {
                event.preventDefault();
                void handleLinkCreate(pastedText);
              }
            } catch (error) {
              event.preventDefault();
              cancelCut();
              onShowToast(error instanceof Error ? error.message : 'Clipboard node tidak valid.', 'error');
            } finally {
              if (event.target === clipboardReceiverRef.current) event.preventDefault();
              finishNativeClipboard();
            }
          }}
        >
          <textarea ref={clipboardReceiverRef} className="canvas-clipboard-receiver" tabIndex={-1}
            aria-label="Tempel ke node terpilih" autoComplete="off" autoCapitalize="off" spellCheck={false}
            onBlur={() => finishNativeClipboard(false)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishNativeClipboard(); return; }
              if ((event.metaKey || event.ctrlKey) && ['c', 'x', 'v'].includes(event.key.toLowerCase())) {
                if (event.altKey || event.shiftKey || event.repeat) { event.preventDefault(); event.stopPropagation(); return; }
                startNativeClipboard(event.key.toLowerCase() === 'c' ? 'copy' : event.key.toLowerCase() === 'x' ? 'cut' : 'paste');
              } else if (!['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) {
                event.preventDefault(); event.stopPropagation(); finishNativeClipboard();
              }
            }} />
          <span id="canvas-keyboard-help" className="sr-only">Tekan Cmd atau Ctrl K untuk mencari node. Tekan Cmd atau Ctrl J untuk merapikan seluruh tata letak peta. Tekan Cmd atau Ctrl C untuk menyalin cabang, X untuk memotong, dan V untuk menempelkan gambar, file, atau cabang ke node terpilih. Tekan Escape lalu Tab untuk berpindah ke kontrol kanvas tanpa membuat node.</span>
          <div className="sr-only" aria-live="polite">{selectedNode ? `Node terpilih: ${selectedNode.label || 'tanpa judul'}` : 'Tidak ada node terpilih'}. {syncLabel}</div>
          <div className={`editor-canvas-dock ${dockAtTop ? 'dock-top' : ''}`} aria-label="Alat editor">
          {branchFocusRoot && <div className="branch-focus-status" data-branch-focus-status="" role="status">
            <span>Fokus cabang: <strong>{branchFocusRoot.label || 'Tanpa judul'}</strong></span>
            <button type="button" onClick={() => setBranchFocusRootId(null)}>Keluar fokus cabang</button>
          </div>}
          {/* Top-Left Mode Switch */}
          <div className="canvas-floating-left">
            <div className="segmented-control">
                <button
                  className={mode === 'peta' ? 'active' : ''}
                  aria-pressed={mode === 'peta'}
                  disabled={isReadOnly}
                  onClick={() => { setThemeDraft(null); setRecipeDraft(null); setResetThemeStyles(false); setMode('peta'); setConnectorMode(false); setConnectorSourceId(null); }}
                >
                  <MousePointer2 size={14} /> Peta
                </button>
                <button
                  className={mode === 'coret' ? 'active' : ''}
                  aria-pressed={mode === 'coret'}
                  disabled={isReadOnly}
                  onClick={() => { setThemeDraft(null); setRecipeDraft(null); setResetThemeStyles(false); setMode('coret'); setConnectorMode(false); setConnectorSourceId(null); }}
                >
                  <Highlighter size={14} /> Sketsa
                </button>
                <button
                  className={connectorMode ? 'active' : ''}
                  aria-pressed={connectorMode}
                  disabled={isReadOnly}
                  onClick={() => {
                    setThemeDraft(null);
                    setRecipeDraft(null);
                    setResetThemeStyles(false);
                    setMode('peta');
                    setConnectorMode((value) => !value);
                    setConnectorSourceId(null);
                  }}
                  title="Hubungkan dua node"
                >
                  <Link2 size={14} /> Relasi
                </button>
                <button type="button" className={propertyTab === 'templates' && isPropertiesOpen ? 'template-gallery-trigger active' : 'template-gallery-trigger'} aria-label="Template gaya" aria-controls="node-properties-panel" aria-expanded={propertyTab === 'templates' && isPropertiesOpen}
                  onClick={() => { setSelectedConnectorId(null); setPropertyTab('templates'); handlePropertiesPanelToggle(true); }}>
                  <Palette size={14} aria-hidden="true" /><span>Template gaya</span>
                </button>
            </div>
            {mode === 'peta' && (
              <div className="canvas-command-actions" aria-label="Aksi cepat editor">
                <button type="button" disabled={!mutateAllowed || hasVisualPreview} onClick={() => createChildNode(selectedNode?.id, true)} title="Tambah anak" aria-label="Tambah anak"><Plus size={15} /></button>
                <button type="button" disabled={!mutateAllowed || hasVisualPreview} onClick={() => createSiblingNode(selectedId, true)} title="Tambah saudara" aria-label="Tambah saudara"><Plus size={15} /><span className="command-badge">↔</span></button>
                <button type="button" disabled={!mutateAllowed || hasVisualPreview || !selectedNode} onClick={() => selectedNode && beginNodeEdit(selectedNode.id, selectedNode.label)} title="Edit node" aria-label="Edit node"><Pencil size={15} /></button>
                <button type="button" onClick={() => { setPropertyTab('attachments'); handlePropertiesPanelToggle(true); }} title={localPreview ? "Tautan node" : "Lampiran"} aria-label={localPreview ? "Buka tautan node" : "Buka lampiran"}><Paperclip size={15} /></button>
                <button type="button" onClick={() => { setPropertyTab('map'); handlePropertiesPanelToggle(true); }} title="Tema dan pengaturan peta" aria-label="Buka pengaturan peta"><LayoutGrid size={15} /></button>
                <span className="command-divider" aria-hidden="true" />
                <button type="button" disabled={history.length === 0 || !mutateAllowed} onClick={handleUndo} title="Urungkan" aria-label="Urungkan"><Undo2 size={15} /></button>
                <button type="button" disabled={redoStack.length === 0 || !mutateAllowed} onClick={handleRedo} title="Ulangi" aria-label="Ulangi"><Redo2 size={15} /></button>
              </div>
            )}
            {connectorMode && <span className="floating-tool-hint" role="status">{connectorSourceId ? 'Pilih node tujuan' : 'Pilih node sumber'}. Escape untuk batal.</span>}
          </div>

          {isMobileLayout && mode === 'peta' && selectedNode && !selectedConnector && !isPropertiesOpen && !editingId && (
            <nav className="mobile-node-actions" aria-label={`Aksi untuk ${selectedNode.label || 'node tanpa judul'}`}>
              <button type="button" disabled={!mutateAllowed} onClick={() => createChildNode(selectedNode.id, true)}><Plus size={17} aria-hidden="true" /><span>Anak</span></button>
              {selectedNode.parentId !== null && <button type="button" disabled={!mutateAllowed} onClick={() => createSiblingNode(selectedNode.id, true)}><Plus size={17} aria-hidden="true" /><span>Saudara</span></button>}
              <button type="button" disabled={!mutateAllowed} onClick={() => beginNodeEdit(selectedNode.id, selectedNode.label)}><Pencil size={16} aria-hidden="true" /><span>Ubah</span></button>
              {redoStack.length > 0 && <button type="button" disabled={!mutateAllowed} onClick={handleRedo}><Redo2 size={16} aria-hidden="true" /><span>Ulangi</span></button>}
              <button type="button" onClick={() => handlePropertiesPanelToggle(true)}><PanelRightOpen size={16} aria-hidden="true" /><span>Properti</span></button>
            </nav>
          )}

          {/* Bottom Floating Drawing Toolbar when in Coret Mode */}
          {mode === 'coret' && (
            <div className="drawing-toolbar">
              <div className="segmented-control">
                {(['select', 'freehand', 'highlighter', 'rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'eraser'] as DrawTool[]).map((tool) => (
                  <button
                    key={tool}
                    className={drawTool === tool ? 'active' : ''}
                    aria-pressed={drawTool === tool}
                    disabled={isReadOnly}
                    onClick={() => { setDrawTool(tool); setSelectedDrawingId(null); }}
                    title={`${DRAW_TOOL_LABELS[tool]}${DRAW_TOOL_SHORTCUTS[tool] ? ` (${DRAW_TOOL_SHORTCUTS[tool]})` : ''}`}
                    {...(DRAW_TOOL_SHORTCUTS[tool] ? { 'aria-keyshortcuts': DRAW_TOOL_SHORTCUTS[tool] } : {})}
                  >
                    {tool === 'freehand' ? <Pencil size={14} /> : tool === 'highlighter' ? <Highlighter size={14} /> : tool === 'eraser' ? <Eraser size={14} /> : tool === 'select' ? <MousePointer2 size={14} /> : tool === 'line' ? <Minus size={14} /> : tool === 'arrow' ? <Link2 size={14} /> : null}
                    <span>{DRAW_TOOL_LABELS[tool]}</span>
                    {DRAW_TOOL_SHORTCUTS[tool] && <kbd>{DRAW_TOOL_SHORTCUTS[tool]}</kbd>}
                  </button>
                ))}
              </div>

              <div className="draw-colors">
                {DRAW_COLORS.map((c) => (
                    <button
                      key={c}
                      className={`draw-color-dot ${drawColor === c ? 'active' : ''}`}
                      style={{ background: c }}
                      disabled={isReadOnly}
                      onClick={() => setDrawColor(c)}
                      aria-label={`Warna ${c}`}
                      aria-pressed={drawColor === c}
                    />
                ))}
              </div>

              {doc.drawings.length > 0 && (
                  <button
                    className="btn danger-btn"
                    style={{ height: '28px', padding: '0 8px', fontSize: '11px' }}
                    disabled={isReadOnly}
                    onClick={handleClearDrawings}
                  >
                  <Eraser size={13} /> Bersihkan
                </button>
              )}
            </div>
          )}
          </div>
          <div className="canvas-floating-right">
            <button type="button" onClick={() => { setZoom((z) => Math.min(3, Number((z + 0.1).toFixed(2)))); focusCanvas(); }} title="Perbesar (Zoom In: +)" disabled={zoom >= 3}><Plus size={15} /></button>
            <span className="zoom-level">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => { setZoom((z) => Math.max(0.2, Number((z - 0.1).toFixed(2)))); focusCanvas(); }} title="Perkecil (Zoom Out: -)" disabled={zoom <= 0.2}><Minus size={15} /></button>
            <button type="button" onClick={handleFitToView} title="Sesuaikan dengan layar (Fit)"><RotateCcw size={14} /></button>
          </div>

          <EditorCanvasMotif />
          {/* Interactive SVG Canvas (Transparent so fixed dot-grid shows through) */}
          <svg
            ref={svgRef}
            className={`canvas-svg ${mode === 'peta' ? 'peta-mode' : 'coret-mode'}`}
            viewBox={`${viewBoxX} ${viewBoxY} ${viewBoxW} ${viewBoxH}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={() => { if (resizeRef.current) cancelResize(); }}
          >
            <defs>
              <marker id="peta-hierarchy-arrow" markerWidth={HIERARCHY_ARROW_MARKER.width} markerHeight={HIERARCHY_ARROW_MARKER.height} refX={HIERARCHY_ARROW_MARKER.refX} refY={HIERARCHY_ARROW_MARKER.refY} orient="auto" markerUnits="strokeWidth">
                <path d={HIERARCHY_ARROW_MARKER.path} fill="context-stroke" />
              </marker>
              <marker id="peta-drawing-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
                <path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke" />
              </marker>
            </defs>
            {/* Transparent backdrop for catching drag events across the entire canvas */}
            <rect
              id="canvas-bg"
              x={viewBoxX - 4000}
              y={viewBoxY - 4000}
              width={viewBoxW + 8000}
              height={viewBoxH + 8000}
              fill="transparent"
            />

            {/* Layout-aware hierarchy connectors. Keep a connector for every
                rendered child whose logical parent is visible, even when the
                parent node itself is outside the viewport culling window. */}
            {(() => {
              const visible = renderedNodeList;
              const visibleLogicalIds = new Set(visibleNodeList.map((n) => n.id));
              return visible
                .filter((n) => n.parentId && visibleLogicalIds.has(n.parentId))
                .map((n) => {
                  const parent = n.parentId ? nodeById.get(n.parentId) : null;
                  if (!parent) return null;
                  const lineStyle = resolveHierarchyLineStyle(visualDoc, n);
                  const geometry = resolveHierarchyConnectorGeometry(parent, n, visualDoc.layout, lineStyle);
                  const isFocusContext = Boolean(branchFocusIds && (!branchFocusIds.has(parent.id) || !branchFocusIds.has(n.id)));
                  return (
                    <g key={`edge-${n.id}`} className="mindmap-edge" data-edge-source={parent.id} data-edge-target={n.id} data-branch-focus={branchFocusIds ? isFocusContext ? 'context' : 'focus' : undefined}>
                      <path
                        className="mindmap-edge-halo"
                        d={geometry.path}
                        fill="none"
                        stroke={mapVisualTokens.edgeHalo}
                        strokeWidth={hierarchyLineHaloWidth(lineStyle)}
                        style={{ strokeWidth: hierarchyLineHaloWidth(lineStyle) }}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                      />
                      <path
                        className="mindmap-edge-line"
                        data-hierarchy-node-id={n.id}
                        d={geometry.path}
                        fill="none"
                        stroke={isFocusContext ? resolveEdgeColor(BRANCH_CONTEXT_COLOR, mapVisualTokens) : resolveNodeEdgeColor(parent, mapVisualTokens)}
                        strokeWidth={lineStyle.width}
                        style={{ strokeWidth: lineStyle.width }}
                        strokeDasharray={hierarchyLineDasharray(lineStyle)}
                        markerEnd={lineStyle.arrow ? 'url(#peta-hierarchy-arrow)' : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                      />
                    </g>
                  );
                });
            })()}

            {/* User-created relations sit below nodes and remain visually distinct
                from the hierarchy edges. */}
            {doc.connectors.map((connector) => {
              const source = nodeById.get(connector.sourceId);
              const target = nodeById.get(connector.targetId);
              if (!source || !target) return null;
              const geometry = resolveFreeConnectorGeometry(source, target);
              const path = geometry.path;
              const isFocusContext = Boolean(branchFocusIds && (!branchFocusIds.has(source.id) || !branchFocusIds.has(target.id)));
              return (
                <g key={`custom-connector-${connector.id}`} className={`custom-connector ${selectedConnectorId === connector.id ? 'selected' : ''}`} data-connector-id={connector.id} data-branch-focus={branchFocusIds ? isFocusContext ? 'context' : 'focus' : undefined}
                  role="button" tabIndex={mode === 'peta' ? 0 : -1} aria-label={`Relasi ${source.label} ke ${target.label}${connector.label ? `: ${connector.label}` : ''}`} aria-pressed={selectedConnectorId === connector.id}
                  pointerEvents={mode === 'peta' ? 'auto' : 'none'}
                  onPointerDown={(event) => {
                    if (event.pointerType === 'touch') {
                      connectorTouchRef.current = { id: connector.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
                      event.currentTarget.setPointerCapture?.(event.pointerId);
                    } else if (!spaceHeldRef.current && event.button !== 1) event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (connectorTouchRef.current?.id === connector.id) {
                      const moved = connectorTouchRef.current.moved;
                      connectorTouchRef.current = null;
                      if (moved) return;
                    }
                    if (spaceHeldRef.current || event.button !== 0) return;
                    setSelectedConnectorId(connector.id);
                    setConnectorMode(false);
                    setConnectorSourceId(null);
                    handlePropertiesPanelToggle(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      event.stopPropagation();
                      setSelectedConnectorId(connector.id);
                      handlePropertiesPanelToggle(true);
                    } else if ((event.key === 'Delete' || event.key === 'Backspace') && mutateAllowed) {
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || hasCanvasDialog || hasVisualPreview) return;
                      commit(deleteConnector(doc, connector.id), selectedId, selectedIds);
                      setSelectedConnectorId(null);
                      focusCanvas();
                    }
                  }}>
                  <path d={path} fill="none" stroke="transparent" strokeWidth="44" vectorEffect="non-scaling-stroke" className="connector-hit-target" />
                  <path
                    d={path}
                    fill="none"
                    stroke={mapVisualTokens.edgeHalo}
                    strokeWidth="6"
                    strokeLinecap="round"
                    opacity="0.85"
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke={selectedConnectorId === connector.id ? mapVisualTokens.selectionRing : resolveEdgeColor(isFocusContext ? BRANCH_CONTEXT_COLOR : connector.color, mapVisualTokens)}
                    strokeWidth={selectedConnectorId === connector.id ? 3 : 2}
                    strokeDasharray={connector.dashed ? '8 6' : undefined}
                    strokeLinecap="round"
                    markerEnd={connector.arrow ? 'url(#peta-drawing-arrow)' : undefined}
                  />
                  {connector.label?.trim() && (
                    <text
                      x={geometry.label.x}
                      y={geometry.label.y}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="11"
                      fill={mapVisualTokens.connectorLabel}
                    >
                      {connector.label.trim()}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Render Saved Drawings */}
            {renderedDrawingList.map((d) => (
              <EditorDrawingLayer
                key={d.id}
                drawing={d}
                selected={selectedDrawingId === d.id}
                {...(!localPreview && d.type === 'image' && d.attachmentId ? { imageHref: attachmentContentUrl(d.attachmentId) } : {})}
              />
            ))}

            {/* Render Live Stroke being drawn */}
            {currentStroke.length > 1 && (
              <polyline
                points={currentStroke.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={drawColor}
                strokeWidth={isStrokeTool(drawTool) && drawTool === 'highlighter' ? 18 : 4}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={isStrokeTool(drawTool) && drawTool === 'highlighter' ? 0.35 : 1}
              />
            )}

            {drawingStart && currentStroke.length > 1 && isShapeTool(drawTool) && (
              <EditorDrawingLayer drawing={createShapeDrawing(drawTool, drawingStart, currentStroke.at(-1)!, drawColor, 'drawing-preview')} />
            )}

            {/* Render only nodes outside collapsed subtrees. */}
            {renderedNodeList.map((n) => {
              const isSelected = selectedIdSet.has(n.id);
              const isDropTarget = dropTargetId === n.id;
              const isEditing = n.id === editingId;
              const hasChildren = doc.nodes.some((c) => c.parentId === n.id);
              const attachmentCount = n.attachments?.length ?? 0;
              const preview = dragPreview?.id === n.id ? dragPreview : null;
              const nodeX = preview?.x ?? n.x;
              const nodeY = preview?.y ?? n.y;
              const editingDimensions = isEditing ? computeNodeSizing(n, editLabelValue) : null;
              const rendered = computeNodeRenderDimensions(n, editingDimensions ?? n.style);
              const w = rendered.width;
              const h = rendered.height;
              const baseHeight = rendered.baseHeight;
              const mediaTop = baseHeight + 6;
              const isFocusSelection = Boolean(branchFocusIds && !branchFocusIds.has(n.id) && isSelected);
              const isFocusContext = Boolean(branchFocusIds && !branchFocusIds.has(n.id) && !isSelected);
              const displayNode = isFocusContext ? { ...n, style: { ...n.style, color: BRANCH_CONTEXT_COLOR, textColor: mapVisualTokens.text } } : n;
              const visualStyle = resolveNodeVisualStyle(displayNode, mapVisualTokens);
              const isEmptyLabel = n.label.trim().length === 0;
              const parentNode = n.parentId ? doc.nodes.find((candidate) => candidate.id === n.parentId) : null;
              const incomingPortSide: -1 | 1 = parentNode && n.x < parentNode.x ? 1 : -1;
              const childNodes = doc.nodes.filter((candidate) => candidate.parentId === n.id);
              const outputPortSide: -1 | 1 = childNodes.length > 0 && childNodes.every((child) => child.x < n.x) ? -1 : 1;
              const incomingPortX = incomingPortSide === -1 ? -NODE_CONNECTOR_PORT_OFFSET : w + NODE_CONNECTOR_PORT_OFFSET;
              const outputPortX = outputPortSide === -1 ? -NODE_CONNECTOR_PORT_OFFSET : w + NODE_CONNECTOR_PORT_OFFSET;
              const portY = h / 2 + rendered.labelCenterOffsetY;
              const outputPortY = doc.layout === 'org_chart' ? h + NODE_CONNECTOR_PORT_OFFSET : portY;
              const visibleAttachments = [...(localPreview ? [] : n.attachments ?? [])].sort((a, b) => a.order - b.order).slice(0, 1);
              const visibleLinks = [...(n.links ?? [])].slice(0, 1);
              const textLayout = computeNodeTextLayout({ ...n, label: isEditing ? editLabelValue : isEmptyLabel ? 'Tulis di sini' : n.label }, { width: w, minHeight: baseHeight });
              const rx = n.style.shape === 'pill' ? baseHeight / 2 : n.style.shape === 'rectangle' ? 4 : 12;
              const ringRx = rx === 999 ? 999 : rx + 5;

              return (
                <g
                  key={n.id}
                  data-node-id={n.id}
                  data-node-preset={n.style.preset ?? 'legacy'}
                  data-node-shadow={visualStyle.shadow}
                  data-branch-focus={branchFocusIds ? isFocusSelection ? 'selection' : isFocusContext ? 'context' : 'focus' : undefined}
                  className={`node-group ${n.parentId === null ? 'is-root' : 'is-branch'} ${isEmptyLabel ? 'is-empty' : ''} ${isSelected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} ${n.collapsed ? 'is-collapsed' : ''} ${pendingCut?.subtree.nodes.some((node) => node.id === n.id) ? 'is-pending-cut' : ''}`}
                  transform={`translate(${nodeX - w / 2}, ${nodeY - h / 2})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.detail === 0) {
                      if (e.shiftKey) toggleNodeSelection(n.id);
                      else setSelectedNode(n.id);
                    }
                    focusCanvas();
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (hasVisualPreview) return;
                    if (activeEditIdRef.current === n.id || (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])'))) return;
                    setSelectedNode(n.id);
                    focusCanvas();
                    if (isReadOnly) {
                      return;
                    }
                    beginNodeEdit(n.id, n.label);
                  }}
                  onPointerDown={(e) => {
                    if (hasCanvasDialog) return;
                    if (e.button === 1 || (spaceHeldRef.current && e.button === 0)) return;
                    if (e.button !== 0 && e.pointerType !== 'touch') return;
                    cancelPendingNodeCenter();
                    focusCanvas();
                    if (connectorMode) {
                      e.stopPropagation();
                      if (!mutateAllowed) return;
                      if (!connectorSourceId) {
                        setConnectorSourceId(n.id);
                        setSelectedNode(n.id);
                        onShowToast(`Node sumber “${n.label || 'tanpa judul'}” dipilih. Pilih node tujuan.`);
                      } else if (connectorSourceId !== n.id) {
                        const next = addConnector(doc, connectorSourceId, n.id);
                        if (next !== doc) {
                          commit(next, n.id);
                          onShowToast('Relasi antar-node ditambahkan');
                        } else {
                          onShowToast('Relasi itu sudah ada', 'info');
                        }
                        setConnectorSourceId(null);
                        setConnectorMode(false);
                      }
                      return;
                    }
                    if (mode === 'peta') {
                      setSelectedConnectorId(null);
                      if (e.pointerType !== 'touch') e.stopPropagation();
                      if (e.shiftKey) {
                        toggleNodeSelection(n.id);
                        return;
                      }
                      if (!selectedIdSet.has(n.id)) setSelectedNode(n.id);
                      if (hasVisualPreview) return;
                      if (!mutateAllowed) {
                        e.stopPropagation();
                        return;
                      }
                      // Keep click targets on the node while capturing drags outside the canvas.
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      const worldPos = clientToWorld(e.clientX, e.clientY);
                      setDraggingNodeId(n.id);
                      setDragPointerStart({ x: e.clientX, y: e.clientY });
                      setDragStartPos({ x: worldPos.x - n.x, y: worldPos.y - n.y });
                      setDragPreview(null);
                      setDropTargetId(null);
                    }
                  }}
                >
                  <rect
                    className="node-touch-target"
                    x={(w - Math.max(w, minimumTouchTargetWorld)) / 2}
                    y={(h - Math.max(h, minimumTouchTargetWorld)) / 2}
                    width={Math.max(w, minimumTouchTargetWorld)}
                    height={Math.max(h, minimumTouchTargetWorld)}
                    fill="transparent"
                    pointerEvents={isMobileLayout ? 'all' : 'none'}
                    aria-hidden="true"
                  />
                  <rect
                    data-node-bounds={n.id}
                    width={w}
                    height={h}
                    fill="transparent"
                    pointerEvents="none"
                    aria-hidden="true"
                  />
                  <EditorNodeShape
                    shape={n.style.shape}
                    width={w}
                    height={baseHeight}
                    fill={n.style.shape === 'underline' ? 'transparent' : visualStyle.surfaceColor}
                    stroke={visualStyle.borderColor}
                    strokeWidth={visualStyle.strokeWidth}
                  />
                  {n.parentId !== null && (
                    <g className="node-port node-port-in" transform={`translate(${incomingPortX}, ${portY})`} pointerEvents="none">
                      <circle className="node-port-dot" r="4.5" fill={mapVisualTokens.portBackground} stroke={resolveNodeEdgeColor(displayNode, mapVisualTokens)} />
                    </g>
                  )}
                  <rect
                    className="node-selection-ring"
                    x="-4"
                    y="-4"
                    width={w + 8}
                    height={baseHeight + 8}
                    rx={ringRx}
                    fill="none"
                    stroke={mapVisualTokens.selectionRing}
                    strokeWidth="0"
                    pointerEvents="none"
                  />
                  <rect
                    className="node-focus-ring"
                    x="-7"
                    y="-7"
                    width={w + 14}
                    height={baseHeight + 14}
                    rx={ringRx}
                    fill="none"
                    stroke={mapVisualTokens.focusRing}
                    strokeWidth="0"
                    pointerEvents="none"
                  />
                  {isDropTarget && (
                    <rect
                      className="node-drop-ring"
                      x="-7"
                      y="-7"
                      width={w + 14}
                      height={baseHeight + 14}
                      rx={ringRx}
                      fill="none"
                      pointerEvents="none"
                    />
                  )}

                  {attachmentCount > 0 && (
                    <g className="node-attachment-badge" transform={`translate(${w - 31}, 6)`} pointerEvents="none">
                      <rect width="25" height="16" rx="8" fill="var(--bg-surface-elevated)" opacity="0.94" />
                      <text x="12.5" y="11.5" textAnchor="middle" fontSize="9" fontWeight="800" fill="var(--accent-primary)">
                        {attachmentCount}
                      </text>
                    </g>
                  )}

                  {/* Show collapse and expand controls only for nodes with children. */}
                  {hasChildren && (
                    <g
                      className={`node-collapse-btn ${n.collapsed && !expandedNodeIds.has(n.id) ? 'is-collapsed' : ''}`}
                      transform={`translate(${doc.layout === 'org_chart' ? w / 2 : outputPortX}, ${outputPortY})`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!mutateAllowed) {
                          return;
                        }
                        e.preventDefault();
                        const collapsed = Boolean(n.collapsed && !expandedNodeIds.has(n.id));
                        changeNodeCollapse(n.id, !collapsed);
                        onShowToast(collapsed ? 'Sub-node ditampilkan (+)' : 'Sub-node disembunyikan (-)');
                      }}
                      aria-hidden="true"
                    >
                      <title>{n.collapsed && !expandedNodeIds.has(n.id) ? 'Tampilkan sub-node (+)' : 'Sembunyikan sub-node (-)'}</title>
	                      {n.collapsed && !expandedNodeIds.has(n.id) ? (
                        <>
                          <rect
                            x={-Math.max(22, minimumTouchTargetWorld / 2)}
                            y={-Math.max(22, minimumTouchTargetWorld / 2)}
                            width={Math.max(44, minimumTouchTargetWorld)}
                            height={Math.max(44, minimumTouchTargetWorld)}
                            fill="transparent"
                            pointerEvents="all"
                          />
                          <rect
                            x="-17" y="-10" width="34" height="20" rx="10"
                            fill="var(--bg-surface-elevated)"
                            stroke="var(--accent-primary)"
                            strokeWidth="1.5"
                            pointerEvents="none"
                          />
                          <text
                            x="0" y="3.5"
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="800"
                            fill="var(--accent-primary)"
                            pointerEvents="none"
                          >
                            {`+ ${doc.nodes.filter((c) => c.parentId === n.id).length}`}
                          </text>
                        </>
                      ) : (
                        <>
                          <circle r={Math.max(22, minimumTouchTargetWorld / 2)} fill="transparent" pointerEvents="all" />
                          <circle
                            r="10"
                            fill="var(--bg-surface-elevated)"
                            stroke="var(--border-default)"
                            strokeWidth="1.5"
                            pointerEvents="none"
                          />
                          <line
                            x1="-4" y1="0" x2="4" y2="0"
                            stroke="var(--text-secondary)"
                            strokeWidth="2"
                            strokeLinecap="round"
                            pointerEvents="none"
                          />
                        </>
                      )}
                    </g>
                  )}

                  {isEditing ? (
                    <foreignObject
                      x={textLayout.contentBox.x}
                      y={textLayout.contentBox.y}
                      width={textLayout.contentBox.width}
                      height={textLayout.contentBox.height}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <textarea
                        ref={inputRef}
                        className="node-inline-input"
                        maxLength={DOCUMENT_LIMITS.label}
                        data-empty={editLabelValue.trim().length === 0 ? 'true' : 'false'}
                        placeholder="Tulis di sini"
                        style={{
                          color: editLabelValue.trim().length === 0 ? visualStyle.placeholderTextColor : visualStyle.textColor,
                          fontSize: `${n.style.fontSize}px`,
                          lineHeight: `${n.style.fontSize * 1.35}px`,
                          padding: 0,
                          overflowY: 'auto',
                          fontStyle: editLabelValue.trim().length === 0 ? 'italic' : 'normal',
                          fontWeight: editLabelValue.trim().length === 0 ? 650 : visualStyle.fontWeight,
                        }}
                        readOnly={isReadOnly}
                        value={editLabelValue}
                        onChange={(e) => setEditLabelValue(e.target.value)}
                          onBlur={() => {
                            if (activeEditIdRef.current !== n.id) return;
                            if (freshNodeIdsRef.current.has(n.id) && !editLabelValue.trim() && !doc.nodes.some((node) => node.parentId === n.id)) {
                              cancelNodeEdit();
                              return;
                            }
                            const shouldRecenterEditedNode = freshNodeIdsRef.current.has(n.id);
                            freshNodeIdsRef.current.delete(n.id);
                            endNodeEdit();
                            if (!mutateAllowed) return;
                            const renamed = renameNode(doc, n.id, editLabelValue);
                            commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(renamed, n.id) : renamed);
                            if (shouldRecenterEditedNode) {
                              queueCreatedNodeCenter(n.id);
                            }
                          }}
                        />
                    </foreignObject>
                  ) : (
                    <text
                      x={textLayout.centerX}
                      y={textLayout.firstBaseline}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={textLayout.fontSize}
                      fontWeight={isEmptyLabel ? 650 : visualStyle.fontWeight}
                      fontStyle={isEmptyLabel ? 'italic' : 'normal'}
                      fill={isEmptyLabel ? visualStyle.placeholderTextColor : visualStyle.textColor}
                      pointerEvents="none"
                    >
                      {textLayout.lines.map((line, index) => (
                        <tspan key={`${n.id}-${index}`} x={textLayout.centerX} dy={index === 0 ? 0 : textLayout.lineHeight}>{line || ' '}</tspan>
                      ))}
                    </text>
                  )}

                  {(attachmentCount > 0 || visibleLinks.length > 0) && (
                    <foreignObject
                      className="node-media-foreign-object"
                      y={mediaTop}
                      width={w}
                      height={124}
                      pointerEvents="auto"
                      style={{ pointerEvents: 'auto' }}
                    >
                      <div className="node-media-surface">
                        <div className="node-media-strip">
                            {visibleAttachments.map((attachment) => (
                              <NodeMediaItem key={attachment.id} attachment={attachment} onOpenImage={setLightboxAttachment} />
                            ))}
                          {visibleLinks.map((link) => <NodeLinkItem key={link.id} url={link.url} {...(link.title ? { title: link.title } : {})} />)}
                        </div>
                        {attachmentCount + (n.links?.length ?? 0) > visibleAttachments.length + visibleLinks.length && (
                          <span className="node-media-more">+{attachmentCount + (n.links?.length ?? 0) - visibleAttachments.length - visibleLinks.length}</span>
                        )}
                      </div>
                    </foreignObject>
                  )}
                  {isSelected && selectedIds.length === 1 && mutateAllowed && !hasVisualPreview && !hasCanvasDialog && !isEditing && !connectorMode && mode === 'peta' && (
                    <g className="node-resize-handle" data-node-resize={n.id}
                      onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
                      onPointerDown={(event) => {
                        event.stopPropagation(); event.preventDefault();
                        if (event.button !== 0 && event.pointerType !== 'touch') return;
                        cancelPendingNodeCenter(); focusCanvas();
                        const point = clientToWorld(event.clientX, event.clientY);
                        resizeRef.current = { id: n.id, pointerId: event.pointerId, start: point, width: w, minHeight: baseHeight, nextWidth: w, nextHeight: baseHeight, source: latestDocumentRef.current };
                        svgRef.current?.setPointerCapture?.(event.pointerId);
                      }}>
                      <title>Tarik untuk mengubah ukuran. Gunakan panel properti untuk ukuran lewat keyboard.</title>
                      <rect x={w - 22 / canvasWorldScale} y={h - 22 / canvasWorldScale} width={44 / canvasWorldScale} height={44 / canvasWorldScale} fill="transparent" />
                      <rect x={w - 5 / canvasWorldScale} y={h - 5 / canvasWorldScale} width={10 / canvasWorldScale} height={10 / canvasWorldScale} rx={2 / canvasWorldScale} fill="var(--accent-primary)" stroke="var(--bg-surface)" strokeWidth={2 / canvasWorldScale} />
                    </g>
                  )}

                </g>
              );
            })}

          </svg>
          {(!isMobileLayout || !isPropertiesOpen) && (
            <MiniMap
              expandedNodeIds={expandedNodeIds}
              doc={visualDoc}
              pan={pan}
              zoom={zoom}
              containerWidth={canvasSize.width}
              containerHeight={canvasSize.height}
              defaultOpen={!isMobileLayout}
              onNavigate={(nextPan) => { setPan(nextPan); focusCanvas(); }}
            />
          )}
        </div>

        {/* Right Property Panel */}
        <aside
          ref={propertyPanelRef}
          id="node-properties-panel"
          className={`property-panel position-${effectivePanelMode} snap-${mobilePanelSnap} ${isPropertiesOpen ? 'open' : 'closed'} ${isFullMobileProperties && branchFocusRoot ? 'has-branch-focus-exit' : ''}`}
          role={isFullMobileProperties ? 'dialog' : 'complementary'}
          aria-modal={isFullMobileProperties || undefined}
          aria-label="Properti node"
          aria-hidden={!isPropertiesOpen}
          inert={!isPropertiesOpen}
          tabIndex={isFullMobileProperties ? -1 : undefined}
          onKeyDown={handlePropertyPanelKeyDown}
        >
          <div className="panel-header">
            <h3>{selectedConnector ? 'Properti relasi' : selectedIds.length > 1 ? `${selectedIds.length} node dipilih` : selectedNode?.label || 'Properti Node'}</h3>
            {isMobileLayout && (
              <div className="panel-snap-controls" aria-label="Tinggi panel">
                {(['compact', 'medium', 'full'] as const).map((snap) => <button key={snap} className={mobilePanelSnap === snap ? 'active' : ''} aria-label={`Panel ${MOBILE_PANEL_SNAP_LABELS[snap]}`} aria-pressed={mobilePanelSnap === snap} onClick={() => handleMobilePanelSnapChange(snap)} />)}
              </div>
            )}
            <button
              type="button"
              ref={panelCloseRef}
              className="icon-btn panel-close-btn"
              onClick={() => handlePropertiesPanelToggle(false)}
              aria-label="Sembunyikan panel properti"
            >
              <PanelRightClose size={16} />
            </button>
          </div>

          {isFullMobileProperties && branchFocusRoot && <button type="button" className="btn secondary-btn branch-focus-panel-exit" onClick={() => setBranchFocusRootId(null)}>Keluar fokus cabang</button>}

          {selectedConnector ? (
            <div className="property-panel-content connector-properties">
              <div className="panel-group">
                <label htmlFor="connector-label">Label relasi</label>
                <input id="connector-label" className="form-input" value={connectorLabelDraft} disabled={isReadOnly}
                  onChange={(event) => setConnectorLabelDraft(event.target.value)}
                  onBlur={() => handleConnectorChange({ label: connectorLabelDraft })}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); handleConnectorChange({ label: connectorLabelDraft }); } }} />
              </div>
              <div className="panel-group">
                <label htmlFor="connector-color">Warna relasi</label>
                <input id="connector-color" type="color" value={selectedConnector.color} disabled={isReadOnly} onChange={(event) => handleConnectorChange({ color: event.target.value })} />
              </div>
              <div className="panel-group connector-options">
                <label><input type="checkbox" checked={selectedConnector.dashed} disabled={isReadOnly} onChange={(event) => handleConnectorChange({ dashed: event.target.checked })} /> Garis putus-putus</label>
                <label><input type="checkbox" checked={selectedConnector.arrow} disabled={isReadOnly} onChange={(event) => handleConnectorChange({ arrow: event.target.checked })} /> Panah</label>
                <button className="btn danger-btn" disabled={isReadOnly} onClick={() => { commit(deleteConnector(doc, selectedConnector.id), selectedId, selectedIds); setSelectedConnectorId(null); focusCanvas(); }}><Trash2 size={15} /> Hapus relasi</button>
              </div>
            </div>
          ) : <>
          <div
            className="property-tabs"
            role="tablist"
            aria-label="Kelompok properti"
            onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
              const tabs = ['node', 'templates', 'style', 'map', 'notes', 'attachments'] as const;
              const currentIndex = tabs.indexOf(propertyTab);
              const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
                  : event.key === 'Home' ? -currentIndex
                    : event.key === 'End' ? tabs.length - 1 - currentIndex
                      : 0;
              if (direction === 0) return;
              event.preventDefault();
              const nextIndex = (currentIndex + direction + tabs.length) % tabs.length;
              const nextTab = tabs[nextIndex]!;
              setPropertyTab(nextTab);
              requestAnimationFrame(() => document.getElementById(`property-tab-${nextTab}`)?.focus());
            }}
          >
            {([['node', 'Node'], ['templates', 'Template'], ['style', 'Gaya'], ['map', 'Peta'], ['notes', 'Catatan'], ['attachments', 'Lampiran']] as const).map(([tab, label]) => (
              <button
                key={tab}
                id={`property-tab-${tab}`}
                type="button"
                role="tab"
                aria-selected={propertyTab === tab}
                aria-controls="property-panel-content"
                tabIndex={propertyTab === tab ? 0 : -1}
                className={propertyTab === tab ? 'active' : ''}
                onClick={() => setPropertyTab(tab)}
              >{label}</button>
            ))}
          </div>

          <div id="property-panel-content" className="property-panel-content" role="tabpanel" aria-labelledby={`property-tab-${propertyTab}`}>
          <div className="panel-group visual-template-panel" hidden={propertyTab !== 'templates'}>
            <label>Template gaya</label>
            <p className="template-gallery-copy">Template mengatur bentuk node dan desain garis. Warna tersimpan tetap dipertahankan.</p>
            <label htmlFor="visual-recipe-scope">Cakupan template</label>
            <select id="visual-recipe-scope" className="form-select" value={recipeScope} onChange={(event) => { setRecipeScope(event.target.value as StyleScope); if (recipeDraft) queuePanelAwareCenter(selectedId); }}>
              <option value="selection">Node terpilih</option><option value="branch">Cabang terpilih beserta anaknya</option><option value="map">Seluruh peta</option>
            </select>
            <small>Mengganti desain {recipeNodeIds.length} node. Isi dan posisi manual tetap dipertahankan.</small>
            {recipeDraft ? <div className="theme-preview-actions recipe-preview-actions">
              <p role="status">Preview {recipeNodeIds.length} node. Gaya manual akan diganti.</p>
              <button className="btn primary" disabled={isReadOnly} onClick={() => { commit(visualDoc, selectedId, selectedIds); queuePanelAwareCenter(selectedId); onShowToast('Template gaya diterapkan'); }}>Terapkan template</button>
              <button className="btn soft" onClick={() => { setRecipeDraft(null); queuePanelAwareCenter(selectedId); }}>Batal template</button>
            </div> : <small>{matchingRecipe ? `Desain saat ini: ${matchingRecipe.label}.` : 'Desain saat ini: Kustom.'} Pilih kartu untuk melihat preview sebelum menerapkan.</small>}
            {propertyTab === 'templates' && isPropertiesOpen && <VisualRecipePicker value={recipeDraft ?? matchingRecipe?.id ?? null} onChange={(id) => { setThemeDraft(null); setResetThemeStyles(false); setRecipeDraft(id); queuePanelAwareCenter(selectedId); }} theme={visualDoc.theme} colorMode={mapColorMode} disabled={isReadOnly} compact />}
            <small>Node baru mengikuti template cabangnya. Untuk warna kanvas, buka Tema di tab Peta.</small>
          </div>
          {/* Quick Node Commands */}
          <div className="panel-group" hidden={propertyTab !== 'node'}>
            <label>Aksi Cepat Node</label>
            <div className="quick-actions">
              <button
                className="action-row-btn"
                disabled={isReadOnly}
                onClick={() => {
                  if (!mutateAllowed) return;
                  createChildNode(selectedId || rootNodeId, false);
                }}
              >
                <Plus size={14} /> Tambah Anak <kbd>Tab</kbd>
              </button>

              <button
                className="action-row-btn"
                disabled={isReadOnly}
                onClick={() => {
                  if (!mutateAllowed) return;
                  createSiblingNode(selectedId || rootNodeId, false);
                }}
              >
                <Plus size={14} /> Tambah Saudara <kbd>Enter</kbd>
              </button>

              <button
                className="action-row-btn"
                disabled={isReadOnly}
                onClick={() => {
                  if (!mutateAllowed) return;
                  if (selectedNode) {
                    beginNodeEdit(selectedNode.id, selectedNode.label);
                  }
                }}
              >
                <Pencil size={14} /> Ubah nama <kbd>F2</kbd>
              </button>
              <button className="action-row-btn" disabled={isReadOnly} onClick={duplicateSelection}>
                <Copy size={14} /> Duplikasi <kbd>⌘D</kbd>
              </button>
              <button className="action-row-btn" disabled={isReadOnly} onClick={handleBranchLayout}>
                <LayoutGrid size={14} /> Rapikan Cabang
              </button>
              {propertyTab === 'node' && <button type="button" className="action-row-btn node-focus-action" disabled={!selectedNode} onClick={() => selectedNode && setBranchFocusRootId(selectedNode.id)}><Eye size={14} aria-hidden="true" />Fokus cabang</button>}
            </div>
          </div>

          <div className="panel-group node-color-workflow" hidden={propertyTab !== 'style'} aria-labelledby="node-color-heading">
            <div className="node-color-scope">
              <h4 id="node-color-heading">Warna node</h4>
              <label htmlFor="node-style-scope">Cakupan perubahan gaya</label>
              <select id="node-style-scope" className="form-select" value={styleScope} onChange={(event) => setStyleScope(event.target.value as StyleScope)}>
                <option value="selection">Node terpilih</option>
                <option value="branch">Cabang terpilih beserta anaknya</option>
                <option value="map">Seluruh peta</option>
              </select>
              <small><strong>{scopedNodeIds.length} node</strong> akan berubah. Pilihan node baru mengembalikan cakupan ke node terpilih.</small>
            </div>
            <p className="node-color-current" data-color-current="" role="status">{isMixedStyle('color') ? <>Warna saat ini: <span className="mixed-value">Campuran</span></> : currentSwatch ? `Warna saat ini: ${currentSwatch.label} (${currentColor})` : currentColor ? `Warna kustom: ${currentColor}` : 'Belum ada node terpilih'}</p>
            <div className="color-palette" aria-label="Pilihan warna node">
              {NODE_COLOR_SWATCHES.map((swatch) => {
                const sampleNode = selectedNode ?? rootNode;
                if (!sampleNode) return null;
                const sample = resolveNodeVisualStyle({ ...sampleNode, style: { ...sampleNode.style, color: swatch.color, textColor: swatch.textColor } }, mapVisualTokens);
                const active = currentColor === swatch.color;
                return <button key={swatch.id} type="button" data-node-color-id={swatch.id}
                  className={`color-swatch ${active ? 'active' : ''}`} disabled={isReadOnly || hasVisualPreview}
                  onClick={() => handleColorChange(swatch.color, swatch.textColor)} aria-label={`Warna ${swatch.label}`} aria-pressed={active}>
                  <svg className="color-swatch-preview" viewBox="0 0 72 36" width="72" height="36" aria-hidden="true" style={{ background: mapVisualTokens.canvas }}>
                    <StoredNodeShape shape={sampleNode.style.shape} x={5} y={4} width={62} height={28} fill={sample.surfaceColor} stroke={sample.borderColor} strokeWidth={sample.strokeWidth} surface="editor" />
                    <text x="36" y="18" dominantBaseline="central" textAnchor="middle" fontSize="12" fontWeight={sample.fontWeight} fill={sample.textColor}>Aa</text>
                  </svg>
                  <span>{swatch.label}</span>{active && <Check className="color-swatch-check" size={14} aria-hidden="true" />}
                </button>;
              })}
            </div>
            <small>Preview memakai bentuk dan gaya node terpilih. Warna garis ke anak mengikuti induknya.</small>
            <div className="node-color-actions">
              <button type="button" className="btn secondary-btn" disabled={isReadOnly || hasVisualPreview} onClick={() => handleStyleChange({ color: '#ffd166', textColor: '#071014', preset: 'solid' })}><Highlighter size={14} aria-hidden="true" />Tonjolkan node</button>
              <button type="button" className="btn secondary-btn" disabled={isReadOnly || hasVisualPreview} onClick={handleResetNodeColors}>Reset warna saja</button>
            </div>
            <small>Reset warna mengikuti tema. Bentuk, ukuran teks, template, dan garis tetap.</small>
            <label className="node-color-inheritance"><input ref={childColorCheckboxRef} type="checkbox" checked={childColorInheritanceEnabled} aria-checked={mixedChildColorInheritance ? 'mixed' : childColorInheritanceEnabled} disabled={isReadOnly || hasVisualPreview} onChange={(event) => handleChildColorInheritance(event.target.checked)} /><span>Anak baru mengikuti warna node ini{mixedChildColorInheritance && <span className="mixed-value">Campuran</span>}</span></label>
            <small data-child-color-policy="">{mixedChildColorInheritance ? 'Campuran: sebagian node meneruskan warna ke anak baru.' : childColorInheritanceEnabled ? 'Aktif: anak baru memakai warna node ini. Anak yang sudah ada tetap.' : 'Otomatis: anak baru memakai palet otomatis atau warna bawaan tema. Anak yang sudah ada tetap.'}</small>
            {propertyTab === 'style' && <button type="button" className="btn secondary-btn branch-focus-trigger" disabled={!selectedNode} onClick={() => selectedNode && setBranchFocusRootId(selectedNode.id)}><Eye size={14} aria-hidden="true" />Fokus cabang</button>}
            <small>Cabang lain dinetralkan hanya di layar ini. Node terpilih tetap berwarna; dokumen dan ekspor tetap.</small>
          </div>
          <div className="panel-group" hidden={propertyTab !== 'style'}>
            <label>Gaya visual {isMixedStyle('preset') && <span className="mixed-value">Campuran</span>}</label>
            <div className="node-preset-grid">
              {NODE_STYLE_PRESETS.map((preset) => <button key={preset.id} disabled={isReadOnly} aria-pressed={commonStyle('preset') === preset.id} className={commonStyle('preset') === preset.id ? 'active' : ''} onClick={() => handleStyleChange({ preset: preset.id })} title={preset.description}>
                <span className={`node-preset-sample preset-${preset.id}`} aria-hidden="true">Aa</span>{preset.label}
              </button>)}
            </div>
            {!isMixedStyle('preset') && commonStyle('preset') === undefined && <small>Gaya tersimpan lama. Pilih gaya untuk mengubah tampilan.</small>}
          </div>
          {/* Shape Selector */}
          <div className="panel-group" hidden={propertyTab !== 'style'}>
            <label>Bentuk Node {isMixedStyle('shape') && <span className="mixed-value">Campuran</span>}</label>
            <div className="node-shape-grid">
              {NODE_SHAPES.map(({ id: shape, label }) => (
                <button
                  key={shape}
                  className={commonStyle('shape') === shape ? 'active' : ''}
                  aria-pressed={commonStyle('shape') === shape}
                  disabled={isReadOnly}
                  onClick={() => handleShapeChange(shape)}
                >
                  <svg viewBox="0 0 52 32" width="52" height="32" aria-hidden="true"><StoredNodeShape shape={shape} x={2} y={2} width={48} height={28} fill="var(--bg-surface-elevated)" stroke="currentColor" strokeWidth={1.5} surface="editor" /></svg>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {selectedNode && <fieldset className="panel-group node-size-controls" hidden={propertyTab !== 'style'} disabled={!mutateAllowed || hasVisualPreview || selectedIds.length !== 1}>
            <legend>Ukuran node</legend>
            <small>Tarik sudut node atau isi ukuran. Tinggi mengikuti teks jika ruang belum cukup.</small>
            <div className="node-size-fields" key={`${selectedNode.id}-${selectedNode.style.width}-${selectedNode.style.minHeight}`}>
              <label>Lebar<input aria-label="Lebar node" type="number" min={MANUAL_NODE_SIZE_LIMITS.minWidth} max={MANUAL_NODE_SIZE_LIMITS.maxWidth} step="1" defaultValue={Math.round(computeNodeRenderDimensions(selectedNode).width)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => {
                if (event.currentTarget.value === event.currentTarget.defaultValue) return;
                const width = event.currentTarget.valueAsNumber;
                if (!mutateAllowed || hasVisualPreview || selectedIds.length !== 1 || !Number.isFinite(width) || width < MANUAL_NODE_SIZE_LIMITS.minWidth || width > MANUAL_NODE_SIZE_LIMITS.maxWidth) { event.currentTarget.value = String(selectedNode.style.width); onShowToast(`Lebar harus ${MANUAL_NODE_SIZE_LIMITS.minWidth}–${MANUAL_NODE_SIZE_LIMITS.maxWidth}.`, 'info'); return; }
                if (width === selectedNode.style.width) return;
                const next = resizeNode(doc, selectedId, width, Math.max(MANUAL_NODE_SIZE_LIMITS.minHeight, Math.min(MANUAL_NODE_SIZE_LIMITS.maxHeight, selectedNode.style.minHeight)));
                commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(next, selectedId) : next);
              }} /></label>
              <label>Tinggi minimum<input aria-label="Tinggi minimum node" type="number" min={MANUAL_NODE_SIZE_LIMITS.minHeight} max={MANUAL_NODE_SIZE_LIMITS.maxHeight} step="1" defaultValue={Math.round(selectedNode.style.minHeight)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => {
                if (event.currentTarget.value === event.currentTarget.defaultValue) return;
                const height = event.currentTarget.valueAsNumber;
                if (!mutateAllowed || hasVisualPreview || selectedIds.length !== 1 || !Number.isFinite(height) || height < MANUAL_NODE_SIZE_LIMITS.minHeight || height > MANUAL_NODE_SIZE_LIMITS.maxHeight) { event.currentTarget.value = String(selectedNode.style.minHeight); onShowToast(`Tinggi minimum harus ${MANUAL_NODE_SIZE_LIMITS.minHeight}–${MANUAL_NODE_SIZE_LIMITS.maxHeight}.`, 'info'); return; }
                if (height === selectedNode.style.minHeight) return;
                const next = resizeNode(doc, selectedId, Math.max(MANUAL_NODE_SIZE_LIMITS.minWidth, Math.min(MANUAL_NODE_SIZE_LIMITS.maxWidth, selectedNode.style.width)), height);
                commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(next, selectedId) : next);
              }} /></label>
            </div>
            <button type="button" className="btn secondary-btn" onClick={() => { if (mutateAllowed && selectedIds.length === 1 && !hasVisualPreview) { const next = resetNodeSize(doc, selectedId); commit(shouldAutoLayoutOnCreate ? layoutAfterNodeGeometryChange(next, selectedId) : next); } }}>Ukuran otomatis</button>
          </fieldset>}

          {/* Font Size Selector */}
          <div className="panel-group" hidden={propertyTab !== 'style'}>
            <label>Ukuran teks {isMixedStyle('fontSize') && <span className="mixed-value">Campuran</span>}</label>
            <div className="segmented-control" style={{ width: '100%' }}>
              {[14, 16, 20, 24].map((size) => (
                <button
                  key={size}
                  style={{ flex: 1 }}
                  className={commonStyle('fontSize') === size ? 'active' : ''}
                  aria-pressed={commonStyle('fontSize') === size}
                  disabled={isReadOnly}
                  onClick={() => handleFontSizeChange(size)}
                >
                  {size}px
                </button>
              ))}
            </div>
          </div>

          <div className="panel-group" hidden={propertyTab !== 'style'}>
            <button className="btn secondary-btn" disabled={isReadOnly} onClick={() => { commit(reflowStyledNodes(doc, resetNodeStylesToTheme(doc, scopedNodeIds)), selectedId, selectedIds); queuePanelAwareCenter(selectedId); }}>Reset gaya ke tema</button>
            <small>Reset bentuk, warna, tampilan node, dan garis ke induk pada {scopedNodeIds.length} node. Anak baru di cabang ini kembali mengikuti tema. Isi dan posisi manual tetap dipertahankan.</small>
          </div>

          <fieldset className="panel-group hierarchy-line-settings" hidden={propertyTab !== 'style'} disabled={isReadOnly || hierarchyNodes.length === 0}>
            <legend>Garis ke induk</legend>
            {hierarchyNodes.length === 0 ? <small>Node utama tidak memiliki garis ke induk. Pilih cabang atau ubah cakupan.</small> : <small>{hierarchyNodes.length} garis ke induk dalam cakupan ini akan berubah. Relasi bebas tetap terpisah.</small>}
            <label htmlFor="hierarchy-line-path">Jalur garis {isMixedLineStyle('path') && <span className="mixed-value">Campuran</span>}</label>
            <select id="hierarchy-line-path" className="form-select" value={commonLineStyle('path') as string ?? 'mixed'} onChange={(event) => handleHierarchyLineChange({ path: event.target.value as HierarchyLinePath })}>
              <option value="mixed" disabled>Campuran</option><option value="curved">Lengkung</option><option value="straight">Lurus</option><option value="elbow">Siku</option><option value="rounded">Siku membulat</option>
            </select>
            <label htmlFor="hierarchy-line-pattern">Pola garis {isMixedLineStyle('pattern') && <span className="mixed-value">Campuran</span>}</label>
            <select id="hierarchy-line-pattern" className="form-select" value={commonLineStyle('pattern') as string ?? 'mixed'} onChange={(event) => handleHierarchyLineChange({ pattern: event.target.value as HierarchyLinePattern })}>
              <option value="mixed" disabled>Campuran</option><option value="solid">Utuh</option><option value="dashed">Putus-putus</option><option value="dotted">Titik</option>
            </select>
            <label htmlFor="hierarchy-line-width">Ketebalan garis {isMixedLineStyle('width') && <span className="mixed-value">Campuran</span>}</label>
            <select id="hierarchy-line-width" className="form-select" value={commonLineStyle('width') as number ?? 'mixed'} onChange={(event) => handleHierarchyLineChange({ width: Number(event.target.value) })}>
              <option value="mixed" disabled>Campuran</option>{hierarchyLineWidths.map((width) => <option key={width} value={width}>{width}px</option>)}
            </select>
            <label htmlFor="hierarchy-line-arrow">Arah garis {isMixedLineStyle('arrow') && <span className="mixed-value">Campuran</span>}</label>
            <select id="hierarchy-line-arrow" className="form-select" value={isMixedLineStyle('arrow') ? 'mixed' : commonLineStyle('arrow') ? 'yes' : 'no'} onChange={(event) => handleHierarchyLineChange({ arrow: event.target.value === 'yes' })}>
              <option value="mixed" disabled>Campuran</option><option value="no">Tanpa panah</option><option value="yes">Dengan panah</option>
            </select>
          </fieldset>

          {/* Layout Switcher */}
          <div className="panel-group" hidden={propertyTab !== 'map'}>
            <label>Tata letak</label>
            <div className="layout-grid">
                <button
                  className={`layout-btn ${doc.layout === 'mindmap' ? 'active' : ''}`}
                  aria-pressed={doc.layout === 'mindmap'}
                  disabled={isReadOnly}
                  onClick={() => commit(layoutDocument(doc, 'mindmap'))}
                >
                <LayoutGrid size={15} /> Peta ide
              </button>
              <button
                className={`layout-btn ${doc.layout === 'org_chart' ? 'active' : ''}`}
                aria-pressed={doc.layout === 'org_chart'}
                disabled={isReadOnly}
                onClick={() => commit(layoutDocument(doc, 'org_chart'))}
              >
                <LayoutGrid size={15} /> Bagan organisasi
              </button>
              <button
                className={`layout-btn ${doc.layout === 'list' ? 'active' : ''}`}
                aria-pressed={doc.layout === 'list'}
                disabled={isReadOnly}
                onClick={() => commit(layoutDocument(doc, 'list'))}
              >
                <LayoutGrid size={15} /> Daftar
              </button>
            </div>
          </div>

          {doc.layout === 'mindmap' ? (
            <div className="panel-group" hidden={propertyTab !== 'map'}>
              <label htmlFor="mindmap-direction">Arah cabang</label>
              <select
                id="mindmap-direction"
                className="form-select"
                value={doc.mindmapDirection ?? 'split'}
                disabled={isReadOnly}
                onChange={(event) => {
                  const mindmapDirection = event.target.value === 'right' ? 'right' : 'split';
                  commit(layoutDocument({ ...doc, mindmapDirection }, doc.layout));
                  onShowToast(mindmapDirection === 'right' ? 'Semua cabang dirapikan ke kanan' : 'Cabang dirapikan ke dua sisi');
                }}
              >
                <option value="right">Semua cabang ke kanan</option>
                <option value="split">Cabang dua sisi</option>
              </select>
              <small>Gunakan dua sisi untuk peta perbandingan seperti SWOT.</small>
            </div>
          ) : null}

          <div className="panel-group" hidden={propertyTab !== 'map'}>
            <label className="editor-preference-row">
              <input
                type="checkbox"
                checked={doc.editorPreferences?.autoLayoutOnCreate !== false}
                disabled={isReadOnly}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  commit({
                    ...doc,
                    editorPreferences: {
                      ...doc.editorPreferences,
                      autoLayoutOnCreate: enabled,
                    },
                    updatedAt: new Date().toISOString(),
                  });
                  onShowToast(enabled ? 'Rapikan otomatis diaktifkan' : 'Rapikan otomatis dimatikan');
                }}
              />
              <span>
                <strong>Rapikan setelah node berubah</strong>
                <small>Menjaga jarak setelah node dibuat atau isinya berubah tanpa menggeser cabang manual.</small>
              </span>
            </label>
          </div>

          {/* Theme Selector */}
          <div className="panel-group" hidden={propertyTab !== 'map'}>
            <ThemePicker value={themeDraft ?? resolvedTheme} onChange={(theme) => { setRecipeDraft(null); setThemeDraft(theme); }} colorMode={mapColorMode} disabled={isReadOnly} compact />
            <small>Tema mengatur warna kanvas. Node baru mengikuti template cabangnya bila ada, atau gaya tema. Reset di bawah mengganti gaya node dalam cakupan.</small>
            <label className="theme-reset-option"><input type="checkbox" checked={resetThemeStyles} disabled={isReadOnly} onChange={(event) => { setRecipeDraft(null); setResetThemeStyles(event.target.checked); setThemeDraft((current) => current ?? resolvedTheme); }} /> Reset gaya node dalam cakupan</label>
            {resetThemeStyles && <>
              <label htmlFor="theme-style-scope">Cakupan reset</label>
              <select id="theme-style-scope" className="form-select" value={styleScope} onChange={(event) => setStyleScope(event.target.value as StyleScope)}>
                <option value="selection">Node terpilih</option><option value="branch">Cabang terpilih beserta anaknya</option><option value="map">Seluruh peta</option>
              </select>
              <small>Gaya dan garis {scopedNodeIds.length} node akan direset. Anak baru di cabang ini kembali mengikuti tema. Posisi manual tetap dipertahankan.</small>
            </>}
            {themeDraft && <div className="theme-preview-actions">
              <p role="status">Preview tema belum disimpan.</p>
              <button className="btn primary" disabled={isReadOnly} onClick={() => { commit(visualDoc, selectedId, selectedIds); queuePanelAwareCenter(selectedId); onShowToast('Tema diterapkan'); }}>Terapkan tema</button>
              <button className="btn soft" onClick={() => { setThemeDraft(null); setResetThemeStyles(false); }}>Batal preview</button>
            </div>}
          </div>

          {/* Node Notes */}
          <div className="panel-group" hidden={propertyTab !== 'notes'}>
            <label>Catatan node</label>
            <textarea
              className="form-textarea"
              placeholder="Tambahkan catatan detail pada node ini…"
              maxLength={DOCUMENT_LIMITS.notes}
              value={notesConflictDraft?.nodeId === selectedNode?.id ? notesConflictDraft?.value ?? '' : notesEditingId === selectedNode?.id ? notesDraft : selectedNode?.notes || ''}
              readOnly={isReadOnly}
              onChange={(e) => handleNotesChange(e.target.value)}
              onFocus={beginNotesEdit}
              onBlur={commitNotesDraft}
            />
            {notesConflictDraft && notesConflictDraft.nodeId === selectedNode?.id && (
              <div role="status">
                <p>Catatan berubah di dokumen terbaru. Draf Anda belum disimpan.</p>
                <button type="button" className="btn" disabled={!mutateAllowed} onClick={() => resolveNotesConflict(true)}>Gunakan draf saya</button>
                <button type="button" className="btn" disabled={!mutateAllowed} onClick={() => resolveNotesConflict(false)}>Gunakan catatan terbaru</button>
              </div>
            )}
          </div>

          <div className="panel-group attachment-panel" hidden={propertyTab !== 'attachments'}>
            <div className="attachment-panel-heading">
              <div>
                <label>{localPreview ? 'Tautan node' : 'Lampiran Node'}</label>
                <p>{localPreview ? 'Tautan tersimpan di browser. Unggah file tersedia di aplikasi dengan PostgreSQL.' : 'Foto, PDF, dokumen Office, teks, atau tautan web.'}</p>
              </div>
              {!localPreview && <span className="attachment-count" aria-label={`${nodeAttachments.length} file`}>{nodeAttachments.length}</span>}
            </div>

            {!localPreview && (
              <>
                <input
                  ref={photoInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  disabled={isReadOnly || uploadProgress !== null}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleAttachmentUpload(file);
                  }}
                />
                <input
                  ref={fileInputRef}
                  className="sr-only"
                  type="file"
                  accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,application/pdf"
                  disabled={isReadOnly || uploadProgress !== null}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleAttachmentUpload(file);
                  }}
                />
                <div className="attachment-actions">
                  <button type="button" className="btn soft" disabled={isReadOnly || uploadProgress !== null} onClick={() => photoInputRef.current?.click()}>
                    <ImageIcon size={15} /> Foto
                  </button>
                  <button type="button" className="btn soft" disabled={isReadOnly || uploadProgress !== null} onClick={() => fileInputRef.current?.click()}>
                    <Paperclip size={15} /> File
                  </button>
                </div>
                <p className="attachment-hint">Maksimal 25 MB per file. Pilih node lalu drop file atau tekan Cmd/Ctrl + V untuk paste gambar.</p>

                {uploadProgress !== null && (
                  <div className="upload-status" role="status" aria-live="polite">
                    <div><span>Mengupload…</span><strong>{uploadProgress}%</strong></div>
                    <progress max="100" value={uploadProgress} aria-label={`Upload ${uploadProgress}%`} />
                  </div>
                )}

              </>
            )}

            {attachmentError && (
              <div className="attachment-error" role="alert">
                <span>{attachmentError}</span>
                {!localPreview && !attachmentMutationConflict && <button type="button" className="btn soft" onClick={() => {
                  if (lastUploadFile) void handleAttachmentUpload(lastUploadFile);
                  else setAttachmentReloadKey((value) => value + 1);
                }}>
                  <RefreshCw size={14} /> Coba lagi
                </button>}
              </div>
            )}

            {!localPreview && (attachmentsLoading ? (
              <div className="attachment-empty" role="status">Memuat lampiran…</div>
            ) : nodeAttachments.length === 0 ? (
              <div className="attachment-empty">
                <Paperclip size={20} />
                <strong>Belum ada file</strong>
                <span>Lampiran akan mengikuti node ini saat peta disimpan.</span>
              </div>
            ) : (
              <div className="attachment-list" aria-label="Daftar lampiran">
                {nodeAttachments.map((attachment) => (
                  <article className="attachment-item" key={attachment.refId}>
                    <a
                      className="attachment-preview"
                      href={attachmentContentUrl(attachment.id)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Buka ${attachment.originalName}`}
                    >
                      {attachment.kind === 'image' ? (
                        <img
                          src={attachmentContentUrl(attachment.id)}
                          alt={attachment.decorative ? '' : attachment.altText || attachment.originalName}
                          loading="lazy"
                        />
                      ) : (
                        <FileText size={20} />
                      )}
                    </a>
                    <div className="attachment-details">
                      <a href={attachmentContentUrl(attachment.id)} target="_blank" rel="noreferrer" title={attachment.originalName}>
                        {attachment.originalName}
                      </a>
                      <span>{formatFileSize(attachment.sizeBytes)} · {attachment.mimeType}</span>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        className="icon-btn attachment-delete"
                        title="Lepas lampiran dari node"
                        aria-label={`Lepas ${attachment.originalName}`}
                        onClick={() => void handleAttachmentDelete(attachment.refId)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <label className="attachment-field">
                      <span>Keterangan</span>
                      <input
                        value={attachment.caption ?? ''}
                        maxLength={240}
                        readOnly={isReadOnly}
                        placeholder="Keterangan singkat"
                        onChange={(event) => setNodeAttachments((current) => current.map((item) => item.refId === attachment.refId ? { ...item, caption: event.target.value } : item))}
                        onBlur={(event) => void handleAttachmentPatch(attachment.refId, { caption: event.target.value })}
                      />
                    </label>
                    {attachment.kind === 'image' && (
                      <>
                        <label className="attachment-field">
                          <span>Teks alternatif</span>
                          <input
                            value={attachment.altText ?? ''}
                            maxLength={240}
                            readOnly={isReadOnly || attachment.decorative}
                            placeholder="Jelaskan isi gambar"
                            onChange={(event) => setNodeAttachments((current) => current.map((item) => item.refId === attachment.refId ? { ...item, altText: event.target.value } : item))}
                            onBlur={(event) => void handleAttachmentPatch(attachment.refId, { altText: event.target.value })}
                          />
                        </label>
                        <label className="attachment-check">
                          <input
                            type="checkbox"
                            checked={attachment.decorative}
                            disabled={isReadOnly}
                            onChange={(event) => {
                              const decorative = event.target.checked;
                              setNodeAttachments((current) => current.map((item) => item.refId === attachment.refId ? { ...item, decorative } : item));
                              void handleAttachmentPatch(attachment.refId, { decorative });
                            }}
                          />
                          Gambar hanya dekorasi
                        </label>
                      </>
                    )}
                  </article>
                ))}
              </div>
            ))}

            <div className="node-link-section">
              <div className="node-link-heading"><Link2 size={15} /><strong>Tautan</strong></div>
              {!isReadOnly && (
                <form className="node-link-form" onSubmit={(event) => { event.preventDefault(); void handleLinkCreate(); }}>
                  <label>
                    <span>Alamat web</span>
                    <input type="url" value={linkUrl} required placeholder="https://example.test" onChange={(event) => setLinkUrl(event.target.value)} />
                  </label>
                  <label>
                    <span>Judul opsional</span>
                    <input value={linkTitle} maxLength={120} placeholder="Nama referensi" onChange={(event) => setLinkTitle(event.target.value)} />
                  </label>
                  <button type="submit" className="btn soft" disabled={!linkUrl.trim()}><Plus size={14} /> Tambah tautan</button>
                </form>
              )}
              {(selectedNode?.links?.length ?? 0) > 0 ? (
                <div className="node-link-list">
                  {selectedNode?.links?.map((link) => (
                    <div key={link.id} className="node-link-item">
                      <a href={link.url} target="_blank" rel="noreferrer" title={link.url}>{link.title || link.url}</a>
                      {!isReadOnly && <button type="button" className="icon-btn" aria-label={`Hapus tautan ${link.title || link.url}`} onClick={() => void handleLinkDelete(link.id)}><Trash2 size={13} /></button>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="attachment-hint">Belum ada tautan di node ini.</p>
              )}
            </div>
          </div>

          <div className="panel-footer" hidden={propertyTab !== 'node'}>
            <CircleHelp size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Tip: Tekan <strong>Tab</strong> untuk anak, <strong>Enter</strong> untuk saudara, dan drag kanvas untuk pan.
            </span>
          </div>
          </div>
          </>}
        </aside>
      </div>

      {/* Share Modal */}
      {!localPreview && isShareOpen && (
        <ShareModal
          doc={doc}
          onClose={() => setIsShareOpen(false)}
          onShowToast={onShowToast}
          onLinksChanged={() => onShareLinksChanged?.()}
        />
      )}

      {/* Shortcuts Modal */}
      {isShortcutsOpen && (
        <ShortcutsModal onClose={() => setIsShortcutsOpen(false)} />
      )}

      {isCommandPaletteOpen && (
        <CommandPalette
          doc={doc}
          selectedId={selectedId}
          onClose={() => setIsCommandPaletteOpen(false)}
          onFit={() => {
            handleFitToView();
            focusCanvas();
          }}
          onActualSize={() => {
            setZoom(1);
            focusCanvas();
          }}
          onZoomSelection={() => {
            zoomToSelection();
            focusCanvas();
          }}
          onAddChild={() => createChildNode(undefined, true)}
          onAddSibling={() => createSiblingNode(selectedId, isQuickCreateMode)}
          onEditNode={() => {
            if (selectedNode && mutateAllowed) beginNodeEdit(selectedNode.id, selectedNode.label);
          }}
          onToggleProperties={() => handlePropertiesPanelToggle(!isPropertiesOpen)}
          onToggleCollapse={() => {
            if (selectedNode && doc.nodes.some((node) => node.parentId === selectedNode.id) && mutateAllowed) {
              const collapsed = Boolean(selectedNode.collapsed && !expandedNodeIds.has(selectedNode.id));
              changeNodeCollapse(selectedNode.id, !collapsed);
              onShowToast(collapsed ? 'Sub-node ditampilkan' : 'Sub-node disembunyikan');
              focusCanvas();
            }
          }}
          onAutoLayout={() => {
            handleAutoLayout();
            focusCanvas();
          }}
          onMoveOutline={(kind) => {
            moveSelectedOutline(kind);
            focusCanvas();
          }}
          onOpenMoveNode={() => setIsMoveNodeOpen(true)}
          canMoveOutline={(kind) => selectedIds.length === 1 && canMoveNodeInOutline(doc, selectedId, kind)}
          canMoveToNode={Boolean(
            selectedNode?.parentId
            && doc.nodes.some((candidate) => (
              candidate.id !== selectedId
              && candidate.id !== selectedNode.parentId
              && canReparent(doc, selectedId, candidate.id)
            )),
          )}
          isReadOnly={isReadOnly}
          canToggleCollapse={Boolean(selectedNode && doc.nodes.some((node) => node.parentId === selectedNode.id))}
          onSelectNode={handleOutlineSelect}
        />
      )}

      {isMoveNodeOpen && (
        <MoveNodeDialog
          doc={doc}
          selectedId={selectedId}
          onClose={() => setIsMoveNodeOpen(false)}
          onMove={moveSelectedToNode}
        />
      )}

      {!localPreview && isVersionHistoryOpen && (
        <VersionHistoryModal
          doc={doc}
          readOnly={isReadOnly}
          onClose={() => setIsVersionHistoryOpen(false)}
          onRestore={(restored) => {
            resetDocumentSession();
            latestDocumentRef.current = restored;
            onDocumentRestored?.(restored);
          }}
          onShowToast={onShowToast}
        />
      )}

      {pendingDeleteId && (() => {
        const target = doc.nodes.find((node) => node.id === pendingDeleteId);
        const descendants = descendantIds(doc, pendingDeleteId);
        if (!target) return null;
        return (
          <ConfirmDialog
            title="Hapus seluruh cabang?"
            description={`Node “${target.label || 'tanpa judul'}” memiliki ${descendants.length} sub-node. Semua node dalam cabang ini akan dihapus.`}
            confirmLabel={`Hapus ${descendants.length + 1} node`}
            onClose={closeDeleteConfirmation}
            onConfirm={() => {
              const current = latestDocumentRef.current;
              const currentTarget = current.nodes.find((node) => node.id === target.id);
              if (!mutateAllowed || current.mapId !== doc.mapId || !currentTarget?.parentId) { closeDeleteConfirmation(); return; }
              const fallbackId = current.nodes.find((node) => node.id === currentTarget.parentId)?.id ?? rootNodeId;
              commit(deleteSubtree(current, currentTarget.id), fallbackId);
              closeDeleteConfirmation();
              onShowToast('Cabang dihapus. Tekan Cmd/Ctrl+Z untuk membatalkan.');
            }}
          />
        );
      })()}

      {pendingBulkDeleteIds.length > 0 && (
        <ConfirmDialog
          title="Hapus node terpilih?"
          description={`${pendingBulkDeleteIds.length} cabang terpilih beserta seluruh sub-node di dalamnya akan dihapus.`}
          confirmLabel={`Hapus ${pendingBulkDeleteIds.length} cabang`}
          onClose={closeDeleteConfirmation}
          onConfirm={() => {
            const current = latestDocumentRef.current;
            if (!mutateAllowed || current.mapId !== doc.mapId || pendingBulkDeleteIds.some((id) => !current.nodes.some((node) => node.id === id && node.parentId !== null))) { closeDeleteConfirmation(); return; }
            const next = deleteSubtrees(current, pendingBulkDeleteIds);
            const fallback = next.nodes.find((node) => node.parentId === null)?.id ?? '';
            commit(next, fallback, [fallback]);
            closeDeleteConfirmation();
            onShowToast('Node terpilih dihapus. Tekan Cmd/Ctrl+Z untuk membatalkan.');
          }}
        />
      )}

      {isGuideVisible && (
        <div className="editor-guide-backdrop" role="presentation">
          <section ref={guideDialogRef} className="editor-guide" role="dialog" aria-modal="true" aria-labelledby="editor-guide-title" aria-describedby="editor-guide-description" tabIndex={-1}>
            <div className="editor-guide-icon"><CircleHelp size={22} aria-hidden="true" /></div>
            <p className="eyebrow">MULAI CEPAT</p>
            <h2 id="editor-guide-title">Buat peta dengan cepat</h2>
            <p id="editor-guide-description">Pilih node lalu gunakan shortcut ini untuk menyusun workflow tanpa meninggalkan kanvas.</p>
            <div className="editor-guide-shortcuts">
              <span><kbd>Tab</kbd><strong>Tambah node anak</strong></span>
              <span><kbd>Enter</kbd><strong>Tambah node sejajar</strong></span>
              <span><kbd>⌘ K</kbd><strong>Cari node dan perintah</strong></span>
            </div>
            <button className="btn primary" type="button" data-autofocus onClick={() => { try { window.localStorage.setItem('peta-editor-guide-seen', '1'); } catch { /* The guide preference is optional. */ } setShowEditorGuide(false); requestAnimationFrame(() => focusCanvas()); }}>Mulai bekerja</button>
          </section>
        </div>
      )}

      {lightboxAttachment && (
        <div className="editor-lightbox-backdrop" role="presentation" onClick={() => setLightboxAttachment(null)}>
          <section ref={lightboxDialogRef} className="editor-lightbox" role="dialog" aria-modal="true" aria-label={lightboxAttachment.originalName || 'Preview gambar'} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
            <button className="icon-btn editor-lightbox-close" type="button" data-autofocus aria-label="Tutup preview gambar" onClick={() => setLightboxAttachment(null)}>×</button>
            <img src={attachmentContentUrl(lightboxAttachment.attachmentId)} alt={lightboxAttachment.originalName || 'Preview lampiran'} />
            <p>{lightboxAttachment.originalName || 'Gambar'} · {formatFileSize(lightboxAttachment.sizeBytes ?? 0)}</p>
          </section>
        </div>
      )}
    </div>
  );
}

export function EditorDrawingLayer({
  drawing,
  arrowMarkerId = 'peta-drawing-arrow',
  imageHref,
  selected = false,
}: {
  drawing: Drawing;
  arrowMarkerId?: string;
  imageHref?: string;
  selected?: boolean;
}) {
  return (
    <g className={`editor-drawing-layer ${selected ? 'selected' : ''}`} data-drawing-id={drawing.id}>
      <StoredDrawingMark
        surface="editor"
        drawing={drawing}
        arrowMarkerId={arrowMarkerId}
        {...(imageHref ? { imageHref } : {})}
      />
      {selected && (
        <rect
          className="drawing-selection-ring"
          x={Math.min(drawing.x, drawing.x + drawing.width) - 8}
          y={Math.min(drawing.y, drawing.y + drawing.height) - 8}
          width={Math.abs(drawing.width) + 16}
          height={Math.abs(drawing.height) + 16}
          fill="none"
          stroke="var(--accent-primary)"
          strokeWidth="2"
          strokeDasharray="5 4"
          pointerEvents="none"
        />
      )}
    </g>
  );
}

export function EditorNodeShape({
  shape,
  width,
  height,
  fill,
  stroke,
  strokeWidth,
}: {
  shape: NodeShape;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
}) {
  return (
    <StoredNodeShape
      surface="editor"
      shape={shape}
      x={0}
      y={0}
      width={width}
      height={height}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      className="node-rect"
    />
  );
}
