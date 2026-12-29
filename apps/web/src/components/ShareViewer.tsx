import {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Info,
  ListTree,
  LockKeyhole,
  Menu,
  Moon,
  Network,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type { MapDocument, MapNode } from '@peta/document-schema';
import {
  ApiRequestError,
  fetchShareMap,
  fetchShareStatus,
  fetchSharedAttachment,
  isApiConnectivityError,
  resolveShareUrl,
  type AttachmentPayload,
  type ShareStatusPayload,
} from '../lib/api';
import { useAppearance } from '../hooks/useAppearance';
import { useShareAssets } from '../hooks/useShareAssets';
import { createSharePresentation, reconcileShareExpansion } from '../lib/shareViewState';
import { ReadonlyMapCanvas } from './ReadonlyMapCanvas';

interface ShareViewerProps {
  token: string;
}

type GateState = 'loading' | 'locked' | 'unlocking' | 'ready' | 'expired' | 'revoked' | 'rate-limited' | 'network' | 'error';
type SyncState = 'current' | 'checking' | 'stale';
type PanelName = 'outline' | 'detail' | 'info' | null;

interface NodeRow {
  node: MapNode;
  depth: number;
}

const SHARE_REFRESH_INTERVAL_MS = 30_000;
const MAX_ACCESSIBLE_SUMMARY_ITEMS = 160;

interface LoadFailure {
  state: GateState;
  message: string;
  retryAfterSeconds?: number;
}

function classifyLoadError(error: unknown): LoadFailure {
  if (error instanceof ApiRequestError) {
    if (error.code === 'SHARE_PASSWORD_REQUIRED') {
      return { state: 'locked', message: 'Link ini memakai password. Masukkan password untuk membuka peta.' };
    }
    if (error.code === 'SHARE_PASSWORD_INCORRECT') {
      return { state: 'locked', message: 'Password belum cocok. Periksa lalu coba lagi.' };
    }
    if (error.code === 'SHARE_EXPIRED') {
      return { state: 'expired', message: 'Masa berlaku link ini sudah berakhir. Minta pemilik peta membuat link baru.' };
    }
    if (error.code === 'SHARE_UNAVAILABLE') {
      return { state: 'revoked', message: 'Link tidak tersedia atau sudah tidak aktif.' };
    }
    if (error.code === 'SHARE_RATE_LIMITED') {
      return {
        state: 'rate-limited',
        message: 'Terlalu banyak pemeriksaan dalam waktu singkat. Link tetap valid; coba lagi setelah waktu tunggu selesai.',
        ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      };
    }
    if (error.status === 429) {
      return {
        state: 'rate-limited',
        message: 'Terlalu banyak pemeriksaan dalam waktu singkat. Link tetap valid; coba lagi setelah waktu tunggu selesai.',
        ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      };
    }
  }
  if (isApiConnectivityError(error)) {
    return { state: 'network', message: 'Server belum dapat dihubungi. Periksa koneksi Anda lalu coba lagi.' };
  }
  return { state: 'error', message: 'Peta bersama belum dapat dibuka. Coba muat ulang sebentar lagi.' };
}

function isTransientRefreshFailure(failure: LoadFailure, error: unknown): boolean {
  if (failure.state === 'network' || failure.state === 'rate-limited') return true;
  return error instanceof ApiRequestError && typeof error.status === 'number' && error.status >= 500;
}

function flattenNodes(doc: MapDocument): NodeRow[] {
  const children = new Map<string | null, MapNode[]>();
  for (const node of doc.nodes) {
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  }

  const rows: NodeRow[] = [];
  const visited = new Set<string>();
  const visit = (node: MapNode, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    rows.push({ node, depth });
    for (const child of children.get(node.id) ?? []) visit(child, depth + 1);
  };
  for (const root of children.get(null) ?? []) visit(root, 1);
  for (const node of doc.nodes) visit(node, 1);
  return rows;
}

function formatCheckedAt(value: Date | null): string {
  if (!value) return 'Belum diperiksa';
  return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(value);
}

function formatDocumentUpdatedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'waktu pembaruan tidak tersedia';
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function snapshotMetadataMatches(current: MapDocument | null, next: Pick<ShareStatusPayload, 'documentRevision' | 'updatedAt'>): boolean {
  if (!current) return false;
  if (current.documentRevision !== undefined && next.documentRevision !== undefined) {
    return current.documentRevision === next.documentRevision;
  }
  return current.updatedAt === next.updatedAt;
}

function buildNodeBreadcrumbs(nodes: MapNode[]): Map<string, string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const result = new Map<string, string>();
  for (const node of nodes) {
    const path: string[] = [];
    const visited = new Set<string>();
    let cursor: MapNode | undefined = node;
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      path.unshift(cursor.label || 'Node tanpa judul');
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    result.set(node.id, path.join(' › '));
  }
  return result;
}

function isPreviewableAttachment(attachment: AttachmentPayload): boolean {
  return attachment.kind === 'image' || attachment.mimeType.toLocaleLowerCase('en-US') === 'application/pdf';
}

function isSameSnapshot(current: MapDocument | null, next: MapDocument): boolean {
  if (!current) return false;
  if (current.documentRevision !== undefined && next.documentRevision !== undefined) {
    return current.documentRevision === next.documentRevision;
  }
  return current.updatedAt === next.updatedAt;
}

function formatFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return 'Ukuran tidak tersedia';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = sizeBytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value)} ${units[unitIndex]}`;
}

function focusElement(element: Element | null): boolean {
  if (!element || !element.isConnected || !('focus' in element) || typeof element.focus !== 'function') return false;
  try {
    element.focus();
    return document.activeElement === element;
  } catch {
    return false;
  }
}

function revokeObjectUrl(url: string): void {
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

export function ShareViewer({ token }: ShareViewerProps) {
  const { effectiveMode, setMode } = useAppearance();
  const [loadedDoc, setDoc] = useState<MapDocument | null>(null);
  const loadedTokenRef = useRef<string | null>(null);
  const doc = loadedTokenRef.current === token ? loadedDoc : null;
  const [gateState, setGateState] = useState<GateState>('loading');
  const [password, setPassword] = useState('');
  const [gateMessage, setGateMessage] = useState('');
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [attachmentError, setAttachmentError] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ attachmentId: string; url: string; mimeType: string; fileName: string } | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('checking');
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [refreshMessage, setRefreshMessage] = useState('');
  const [retryAfterSeconds, setRetryAfterSeconds] = useState(0);
  const [panel, setPanel] = useState<PanelName>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [outlineQuery, setOutlineQuery] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [navigationRequest, setNavigationRequest] = useState<{ nodeId: string; sequence: number }>();
  const navigationSequence = useRef(0);
  const [compactPanel, setCompactPanel] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const requestGenerationRef = useRef(0);
  const docRef = useRef<MapDocument | null>(null);
  const panelOriginRef = useRef<Element | null>(null);
  const panelReturnNodeIdRef = useRef<string | null>(null);
  const panelReturnSurfaceRef = useRef<'topbar' | 'canvas' | 'outline'>('topbar');
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  const outlineItemRefs = useRef(new Map<string, HTMLButtonElement>());
  const [outlineFocusId, setOutlineFocusId] = useState<string | null>(null);
  const [outlineExpandedIds, setOutlineExpandedIds] = useState<Set<string>>(new Set());
  const retryAfterRef = useRef(0);
  const assets = useShareAssets(doc, token, password);
  const assetMessage = assets.failures.length > 0 ? 'Sebagian gambar belum dapat dimuat.' : '';
  const modalPanel = panel !== null && compactPanel;
  const canvasDoc = useMemo(() => doc ? createSharePresentation(doc, outlineExpandedIds) : null, [doc, outlineExpandedIds]);
  const attachmentScope = doc && gateState === 'ready' ? JSON.stringify([token, password, doc.mapId]) : null;
  const attachmentScopeRef = useRef(attachmentScope);
  const attachmentGenerationRef = useRef(0);
  attachmentScopeRef.current = attachmentScope;

  useLayoutEffect(() => {
    attachmentGenerationRef.current += 1;
    setAttachmentError('');
    setDownloadingId(null);
    setPreviewingId(null);
    setPreview(null);
    return () => { attachmentGenerationRef.current += 1; };
  }, [attachmentScope]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setCompactPanel(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    if (!modalPanel || !panelRef.current) {
      setPanelHeight(0);
      return;
    }
    const element = panelRef.current;
    const update = () => setPanelHeight(element.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [modalPanel, panel]);

  const loadShare = useCallback(async (intent: 'initial' | 'unlock' | 'refresh', passwordAttempt?: string) => {
    if (intent === 'refresh' && retryAfterRef.current > 0) return;
    const generation = ++requestGenerationRef.current;
    if (intent === 'initial') {
      setGateState('loading');
      setGateMessage('');
    } else if (intent === 'unlock') {
      setGateState('unlocking');
      setGateMessage('');
    } else {
      setSyncState('checking');
      setRefreshMessage('');
    }
    retryAfterRef.current = 0;
    setRetryAfterSeconds(0);

    try {
      let payload: Awaited<ReturnType<typeof fetchShareMap>>;
      if (intent === 'refresh') {
        const status = await fetchShareStatus(token, passwordAttempt);
        if (generation !== requestGenerationRef.current) return;
        if (status && snapshotMetadataMatches(docRef.current, status)) {
          setGateState('ready');
          setSyncState('current');
          setLastCheckedAt(new Date());
          setRefreshMessage('');
          return;
        }
        payload = await fetchShareMap(token, passwordAttempt);
      } else {
        payload = await fetchShareMap(token, passwordAttempt);
      }
      if (generation !== requestGenerationRef.current) return;
      if (intent === 'refresh' && isSameSnapshot(docRef.current, payload.doc)) {
        setGateState('ready');
        setSyncState('current');
        setLastCheckedAt(new Date());
        setRefreshMessage('');
        return;
      }
      const previous = docRef.current;
      setOutlineExpandedIds((current) => reconcileShareExpansion(current, previous, payload.doc));
      loadedTokenRef.current = token;
      docRef.current = payload.doc;
      setDoc(payload.doc);
      setAttachments(payload.attachments ?? []);
      setGateState('ready');
      setGateMessage('');
      setSyncState('current');
      setLastCheckedAt(new Date());
      setRefreshMessage('');
      setSelectedNodeId((current) => current && payload.doc.nodes.some((node) => node.id === current)
        ? current
        : payload.doc.nodes.find((node) => node.parentId === null)?.id ?? payload.doc.nodes[0]?.id ?? null);
    } catch (error) {
      if (generation !== requestGenerationRef.current) return;
      const failure = classifyLoadError(error);
      if (intent === 'refresh' && docRef.current && isTransientRefreshFailure(failure, error)) {
        setSyncState('stale');
        setRefreshMessage(failure.message);
        retryAfterRef.current = failure.retryAfterSeconds ?? 0;
        setRetryAfterSeconds(failure.retryAfterSeconds ?? 0);
        return;
      }
      docRef.current = null;
      setDoc(null);
      setGateState(failure.state);
      setGateMessage(failure.message);
      retryAfterRef.current = failure.retryAfterSeconds ?? 0;
      setRetryAfterSeconds(failure.retryAfterSeconds ?? 0);
    }
  }, [token]);

  useEffect(() => {
    requestGenerationRef.current += 1;
    loadedTokenRef.current = null;
    docRef.current = null;
    setDoc(null);
    setPassword('');
    setPanel(null);
    setSelectedNodeId(null);
    setOutlineQuery('');
    setOutlineFocusId(null);
    setOutlineExpandedIds(new Set());
    setNavigationRequest(undefined);
    setCopyMessage('');
    setRefreshMessage('');
    retryAfterRef.current = 0;
    setRetryAfterSeconds(0);
    setPreview(null);
    setPreviewingId(null);
    void loadShare('initial');
    return () => {
      requestGenerationRef.current += 1;
    };
  }, [loadShare, token]);

  useEffect(() => {
    if (retryAfterSeconds <= 0) return;
    const timeoutId = window.setTimeout(() => {
      const next = Math.max(0, retryAfterSeconds - 1);
      retryAfterRef.current = next;
      setRetryAfterSeconds(next);
    }, 1000);
    return () => window.clearTimeout(timeoutId);
  }, [retryAfterSeconds]);

  useEffect(() => () => {
    if (preview?.url) revokeObjectUrl(preview.url);
  }, [preview]);

  useEffect(() => {
    if (!doc || gateState !== 'ready') return;
    const intervalId = window.setInterval(() => {
      void loadShare('refresh', password || undefined);
    }, SHARE_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [doc, gateState, loadShare, password]);

  const restorePanelFocus = useCallback(() => {
    if (focusElement(panelOriginRef.current)) return;
    focusElement(document.querySelector('.readonly-map-frame'));
  }, []);

  useEffect(() => {
    if (!panel) return;
    let focusTimeout: number | undefined;
    const returningToOutline = panel === 'outline'
      && panelReturnSurfaceRef.current === 'outline'
      && panelReturnNodeIdRef.current;
    if (!returningToOutline) closeButtonRef.current?.focus();
    if (panel === 'outline' && panelReturnSurfaceRef.current === 'outline' && panelReturnNodeIdRef.current) {
      const nodeId = panelReturnNodeIdRef.current;
      focusTimeout = window.setTimeout(() => {
        if (!focusElement(outlineItemRefs.current.get(nodeId) ?? null)) focusElement(closeButtonRef.current);
      }, 0);
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPanel(null);
      window.setTimeout(restorePanelFocus, 0);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(focusTimeout);
    };
  }, [panel, modalPanel, restorePanelFocus]);

  useLayoutEffect(() => {
    if (panel !== 'outline' || panelReturnSurfaceRef.current !== 'outline' || !panelReturnNodeIdRef.current) return;
    focusElement(outlineItemRefs.current.get(panelReturnNodeIdRef.current) ?? null);
  }, [panel]);

  const nodeRows = useMemo(() => doc ? flattenNodes(doc) : [], [doc]);
  const nodeBreadcrumbs = useMemo(() => buildNodeBreadcrumbs(doc?.nodes ?? []), [doc]);
  const childIdsByParent = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { node } of nodeRows) {
      if (!node.parentId) continue;
      const children = result.get(node.parentId) ?? [];
      children.push(node.id);
      result.set(node.parentId, children);
    }
    return result;
  }, [nodeRows]);
  const attachmentSearchByNode = useMemo(() => {
    const result = new Map<string, string>();
    for (const attachment of attachments) {
      const current = result.get(attachment.nodeId) ?? '';
      result.set(attachment.nodeId, `${current} ${attachment.originalName} ${attachment.caption ?? ''} ${attachment.altText ?? ''}`);
    }
    return result;
  }, [attachments]);
  const filteredNodeRows = useMemo(() => {
    const query = outlineQuery.trim().toLocaleLowerCase('id-ID');
    if (query) {
      return nodeRows.filter(({ node }) => {
        return `${node.label} ${node.notes ?? ''} ${attachmentSearchByNode.get(node.id) ?? ''}`.toLocaleLowerCase('id-ID').includes(query);
      });
    }
    const byId = new Map(nodeRows.map(({ node }) => [node.id, node]));
    return nodeRows.filter(({ node }) => {
      let parentId = node.parentId;
      while (parentId) {
        if (!outlineExpandedIds.has(parentId)) return false;
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      return true;
    });
  }, [attachmentSearchByNode, nodeRows, outlineExpandedIds, outlineQuery]);
  useEffect(() => {
    if (filteredNodeRows.length === 0) {
      setOutlineFocusId(null);
      return;
    }
    if (!outlineFocusId || !filteredNodeRows.some(({ node }) => node.id === outlineFocusId)) {
      setOutlineFocusId(filteredNodeRows.find(({ node }) => node.id === selectedNodeId)?.node.id ?? filteredNodeRows[0]!.node.id);
    }
  }, [filteredNodeRows, outlineFocusId, selectedNodeId]);
  const selectedNode = doc?.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const selectedAttachments = attachments.filter((attachment) => attachment.nodeId === selectedNodeId);
  const previewedAttachment = preview ? attachments.find((attachment) => attachment.id === preview.attachmentId) ?? null : null;
  const selectedLinks = useMemo(() => {
    if (!selectedNode) return [];
    const links = [...(selectedNode.links ?? [])];
    if (selectedNode.link && !links.some((link) => link.url === selectedNode.link)) {
      links.push({ id: `legacy-${selectedNode.id}`, url: selectedNode.link, title: 'Tautan node' });
    }
    return links;
  }, [selectedNode]);
  const allLinks = useMemo(() => doc?.nodes.flatMap((node) => {
    const links = [...(node.links ?? [])];
    if (node.link && !links.some((link) => link.url === node.link)) {
      links.push({ id: `legacy-${node.id}`, url: node.link, title: 'Tautan node' });
    }
    return links;
  }) ?? [], [doc]);

  const accessibleSummary = useMemo(() => {
    if (!doc) return [];
    const nodeLabels = new Map(doc.nodes.map((node) => [node.id, node.label || 'Node tanpa judul']));
    const attachmentsById = new Map(attachments.map((attachment) => [attachment.id, attachment]));
    const items: string[] = [];
    for (const connector of doc.connectors ?? []) {
      const source = nodeLabels.get(connector.sourceId);
      const target = nodeLabels.get(connector.targetId);
      if (!source || !target) continue;
      items.push(`Relasi: ${source} ke ${target}${connector.label ? ` (${connector.label})` : ''}.`);
    }
    for (const drawing of doc.drawings ?? []) {
      if (drawing.type === 'text' && drawing.text?.trim()) items.push(`Anotasi: ${drawing.text.trim()}.`);
      if (drawing.type === 'image' && drawing.attachmentId) {
        const attachment = attachmentsById.get(drawing.attachmentId);
        if (attachment) {
          items.push(`Gambar pada kanvas: ${attachment.altText || attachment.caption || attachment.originalName}.`);
        } else {
          items.push('Gambar pada kanvas: isi gambar tersedia sebagai lampiran.');
        }
      }
    }
    for (const attachment of attachments) {
      const nodeLabel = nodeLabels.get(attachment.nodeId) ?? 'node tidak diketahui';
      items.push(`Lampiran pada ${nodeLabel}: ${attachment.originalName}${attachment.altText ? `, teks alternatif ${attachment.altText}` : ''}.`);
    }
    if (items.length > MAX_ACCESSIBLE_SUMMARY_ITEMS) {
      return [...items.slice(0, MAX_ACCESSIBLE_SUMMARY_ITEMS), `Dan ${items.length - MAX_ACCESSIBLE_SUMMARY_ITEMS} relasi atau referensi lain.`];
    }
    return items;
  }, [attachments, doc]);

  const revealNodeAncestors = useCallback((node: MapNode) => {
    if (!doc) return;
    const byId = new Map(doc.nodes.map((candidate) => [candidate.id, candidate]));
    const ancestors = new Set<string>();
    let parentId = node.parentId;
    const visited = new Set<string>();
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      ancestors.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    if (ancestors.size === 0) return;
    setOutlineExpandedIds((current) => {
      const next = new Set(current);
      for (const ancestor of ancestors) next.add(ancestor);
      return next;
    });
  }, [doc]);

  const openPanel = (nextPanel: Exclude<PanelName, null>, origin: Element) => {
    panelOriginRef.current = origin;
    panelReturnSurfaceRef.current = 'topbar';
    panelReturnNodeIdRef.current = null;
    setPanel(nextPanel);
  };

  const closePanel = () => {
    setPanel(null);
    window.setTimeout(restorePanelFocus, 0);
  };

  const selectNode = (node: MapNode | null, revealDetail = false) => {
    if (node) revealNodeAncestors(node);
    setSelectedNodeId(node?.id ?? null);
    if (node && revealDetail) setPanel('detail');
  };

  const openNodeDetails = (node: MapNode | null) => {
    if (!node) return;
    panelOriginRef.current = Array.from(document.querySelectorAll('.readonly-map-node'))
      .find((candidate) => candidate.getAttribute('data-node-id') === node.id)
      ?? document.querySelector('.readonly-map-frame');
    panelReturnSurfaceRef.current = 'canvas';
    panelReturnNodeIdRef.current = null;
    selectNode(node, true);
  };

  const toggleNode = (nodeId: string) => {
    if (outlineExpandedIds.has(nodeId) && doc && selectedNodeId) {
      const byId = new Map(doc.nodes.map((node) => [node.id, node]));
      const visited = new Set<string>();
      let cursor = byId.get(selectedNodeId);
      while (cursor?.parentId && !visited.has(cursor.id)) {
        visited.add(cursor.id);
        if (cursor.parentId === nodeId) {
          setSelectedNodeId(nodeId);
          break;
        }
        cursor = byId.get(cursor.parentId);
      }
    }
    setOutlineExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const navigateToNode = (node: MapNode) => {
    selectNode(node);
    setNavigationRequest({ nodeId: node.id, sequence: ++navigationSequence.current });
    if (compactPanel) {
      panelReturnSurfaceRef.current = 'canvas';
      panelReturnNodeIdRef.current = null;
      setPanel(null);
      window.requestAnimationFrame(() => focusElement(document.querySelector('.readonly-map-frame')));
    }
  };

  const focusOutlineItem = (nodeId: string) => {
    setOutlineFocusId(nodeId);
    window.requestAnimationFrame(() => outlineItemRefs.current.get(nodeId)?.focus());
  };

  const handleOutlineKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, node: MapNode) => {
    const index = filteredNodeRows.findIndex((row) => row.node.id === node.id);
    const children = childIdsByParent.get(node.id) ?? [];
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusOutlineItem(filteredNodeRows[Math.min(filteredNodeRows.length - 1, index + 1)]!.node.id);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusOutlineItem(filteredNodeRows[Math.max(0, index - 1)]!.node.id);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusOutlineItem(filteredNodeRows[0]!.node.id);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusOutlineItem(filteredNodeRows[filteredNodeRows.length - 1]!.node.id);
    } else if (event.key === 'ArrowRight' && children.length > 0) {
      event.preventDefault();
      if (!outlineExpandedIds.has(node.id)) {
        setOutlineExpandedIds((current) => new Set(current).add(node.id));
      } else {
        focusOutlineItem(children[0]!);
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (children.length > 0 && outlineExpandedIds.has(node.id)) {
        toggleNode(node.id);
      } else if (node.parentId) {
        focusOutlineItem(node.parentId);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      panelOriginRef.current = event.currentTarget;
      panelReturnSurfaceRef.current = 'outline';
      panelReturnNodeIdRef.current = node.id;
      navigateToNode(node);
    }
  };

  const attachmentFailureMessage = (error: unknown): string => {
    if (error instanceof ApiRequestError && error.code === 'SHARE_RATE_LIMITED') {
      return error.retryAfterSeconds
        ? `Terlalu banyak permintaan. Coba lagi dalam ${error.retryAfterSeconds} detik.`
        : 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.';
    }
    return error instanceof Error ? error.message : 'Lampiran belum dapat dibuka.';
  };

  const downloadAttachment = async (attachment: AttachmentPayload) => {
    if (!attachmentScope) return;
    const generation = attachmentGenerationRef.current;
    const isCurrent = () => attachmentScopeRef.current === attachmentScope && attachmentGenerationRef.current === generation;
    setAttachmentError('');
    setDownloadingId(attachment.id);
    try {
      const result = await fetchSharedAttachment(token, attachment.id, password || undefined);
      if (!isCurrent()) return;
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.fileName;
      anchor.target = '_blank';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => revokeObjectUrl(url), 1000);
    } catch (error) {
      if (isCurrent()) setAttachmentError(attachmentFailureMessage(error));
    } finally {
      if (isCurrent()) setDownloadingId(null);
    }
  };

  const previewAttachment = async (attachment: AttachmentPayload) => {
    if (!attachmentScope) return;
    const generation = attachmentGenerationRef.current;
    const isCurrent = () => attachmentScopeRef.current === attachmentScope && attachmentGenerationRef.current === generation;
    setAttachmentError('');
    setPreviewingId(attachment.id);
    try {
      const result = await fetchSharedAttachment(token, attachment.id, password || undefined);
      if (!isCurrent()) return;
      const url = URL.createObjectURL(result.blob);
      setPreview({ attachmentId: attachment.id, url, mimeType: attachment.mimeType, fileName: result.fileName });
    } catch (error) {
      if (isCurrent()) setAttachmentError(attachmentFailureMessage(error));
    } finally {
      if (isCurrent()) setPreviewingId(null);
    }
  };

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(resolveShareUrl('', token));
      setCopyMessage('Link berhasil disalin.');
    } catch {
      setCopyMessage('Link tidak dapat disalin otomatis. Salin alamat dari bilah browser.');
    }
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || !modalPanel) return;
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ));
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const retryCountdownLabel = retryAfterSeconds > 0
    ? ` Coba lagi dalam ${retryAfterSeconds} detik.`
    : '';

  if (gateState === 'loading') {
    return (
      <main className="share-view share-state-page" aria-busy="true">
        <section className="share-state-card" aria-labelledby="share-loading-title" role="status">
          <div className="share-state-icon" aria-hidden="true"><RefreshCw className="spin" size={20} /></div>
          <p className="share-eyebrow">Peta Community</p>
          <h1 id="share-loading-title">Memuat peta bersama</h1>
          <p>Menyiapkan kanvas hanya-baca.</p>
        </section>
      </main>
    );
  }

  if (!doc) {
    const locked = gateState === 'locked' || gateState === 'unlocking';
    const heading = locked
      ? 'Buka peta dengan password'
      : gateState === 'expired'
        ? 'Link sudah kedaluwarsa'
        : gateState === 'revoked'
          ? 'Link tidak lagi aktif'
          : gateState === 'rate-limited'
            ? 'Tunggu sebelum mencoba lagi'
          : gateState === 'network'
            ? 'Koneksi belum tersambung'
            : 'Peta belum dapat dibuka';
    return (
      <main className="share-view share-state-page">
        <section className="share-state-card share-state-card-error" aria-labelledby="share-error-title">
          <div className="share-state-icon" aria-hidden="true">
            {locked ? <LockKeyhole size={20} /> : <AlertCircle size={20} />}
          </div>
          <p className="share-eyebrow">Peta Community</p>
          <h1 id="share-error-title">{heading}</h1>
          <p id="share-gate-message" role={locked || gateState === 'rate-limited' ? 'alert' : undefined}>{gateMessage}{retryCountdownLabel}</p>
          {locked ? (
            <form
              className="share-unlock-form"
              onSubmit={(event) => {
                event.preventDefault();
                void loadShare('unlock', password);
              }}
            >
              <label htmlFor="share-password">Password link</label>
              <div className="share-unlock-row">
                <input
                  id="share-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Masukkan password"
                  className="form-input"
                  autoComplete="current-password"
                  aria-invalid={gateMessage.includes('belum cocok') || undefined}
                  aria-describedby="share-gate-message"
                  autoFocus
                />
                <button className="btn primary" type="submit" disabled={gateState === 'unlocking' || password.length === 0}>
                  {gateState === 'unlocking' ? 'Membuka...' : 'Buka peta'}
                </button>
              </div>
            </form>
          ) : (
            <button className="btn" type="button" onClick={() => void loadShare('initial')} disabled={retryAfterSeconds > 0}>
              <RefreshCw size={15} aria-hidden="true" /> {retryAfterSeconds > 0 ? `Muat ulang (${retryAfterSeconds} dtk)` : 'Muat ulang'}
            </button>
          )}
        </section>
      </main>
    );
  }

  const syncLabel = syncState === 'checking'
    ? 'Memeriksa pembaruan'
    : syncState === 'stale'
      ? retryAfterSeconds > 0
        ? `Menampilkan versi terakhir · coba lagi dalam ${retryAfterSeconds} dtk`
        : 'Koneksi terputus, menampilkan versi terakhir'
      : `Versi diperiksa ${formatCheckedAt(lastCheckedAt)}`;
  const documentVersionLabel = `Konten diperbarui ${formatDocumentUpdatedAt(doc.updatedAt)}${doc.documentRevision !== undefined ? ` · Revisi ${doc.documentRevision}` : ''}`;

  return (
    <main className={`share-view share-workspace${panel ? ' has-panel' : ''}`} style={{ '--share-panel-height': `${panelHeight}px` } as CSSProperties}>
      <a className="share-skip-link" href="#shared-map-canvas" tabIndex={modalPanel ? -1 : undefined}>Lewati ke kanvas</a>
      <header className="share-topbar" inert={modalPanel} aria-hidden={modalPanel || undefined}>
        <a className="share-brand" href="/" aria-label="Peta Community, kembali ke halaman utama">
          <span className="share-brand-mark" aria-hidden="true"><Network size={16} /></span>
          <span className="share-brand-name">Peta Community</span>
        </a>
        <div className="share-map-identity">
          <span className="share-map-kicker">PETA BERSAMA</span>
          <h1 title={doc.title}>{doc.title}</h1>
          <span className="share-readonly-label"><ShieldCheck size={13} aria-hidden="true" /> Hanya-baca</span>
        </div>
        <p className={`share-sync-label ${syncState}`} role="status" title={documentVersionLabel}><span aria-hidden="true" />{syncLabel}</p>
        <nav className="share-topbar-actions" aria-label="Alat peta bersama">
          <button
            className="share-topbar-button"
            type="button"
            aria-expanded={panel === 'outline'}
            onClick={(event) => openPanel('outline', event.currentTarget)}
          >
            <ListTree size={17} aria-hidden="true" /><span>Outline</span>
          </button>
          <button
            className="share-topbar-button share-info-trigger"
            type="button"
            aria-label={`Menu. ${syncLabel}`}
            aria-expanded={panel === 'info'}
            onClick={(event) => openPanel('info', event.currentTarget)}
          >
            <Menu size={18} aria-hidden="true" /><span>Menu</span>
          </button>
        </nav>
      </header>

      <section className={`share-canvas-shell map-theme-${doc.theme || 'minimal'}`} id="shared-map-canvas" tabIndex={-1} aria-label={`Peta ${doc.title}`} inert={modalPanel} aria-hidden={modalPanel || undefined}>
        {doc.nodes.length > 0 && canvasDoc ? (
          <ReadonlyMapCanvas
            key={`${token}:${doc.mapId}`}
            doc={canvasDoc}
            showCanvasMotif
            selectedNodeId={selectedNodeId}
            onSelectNode={selectNode}
            onOpenNodeDetails={openNodeDetails}
            detailsOpen={panel === 'detail'}
            onToggleNode={toggleNode}
            navigationRequest={navigationRequest}
            showOutline={false}
            attachmentUrls={assets.urls}
            attachmentFailures={assets.failures}
            onVisibleAttachmentIds={assets.onVisibleIds}
            accessibleSummary={accessibleSummary}
            expandedNodeIds={outlineExpandedIds}
            className="share-readonly-canvas"
          />
        ) : (
          <div className="share-empty-map" role="status">
            <Info size={22} aria-hidden="true" />
            <h2>Peta ini belum berisi node</h2>
            <p>Minta pemilik menambahkan isi, lalu muat ulang link ini.</p>
          </div>
        )}
        {assetMessage && <div className="share-asset-notice" role="status">
          <span>{assetMessage}</span><button type="button" onClick={assets.retry}>Coba lagi</button>
        </div>}
      </section>

      {panel && (
        <>
          {modalPanel && <button className="share-panel-backdrop" type="button" onClick={closePanel} aria-label="Tutup panel" tabIndex={-1} />}
          <aside
            ref={panelRef}
            className="share-panel"
            role={modalPanel ? 'dialog' : 'region'}
            aria-modal={modalPanel || undefined}
            aria-labelledby="share-panel-title"
            onKeyDown={handlePanelKeyDown}
          >
            <header className="share-panel-header">
              <div>
                <p className="share-eyebrow">{panel === 'outline' ? 'Navigasi peta' : panel === 'detail' ? 'Konteks node' : 'Link bersama'}</p>
                <h2 id="share-panel-title">{panel === 'outline' ? 'Outline' : panel === 'detail' ? 'Detail node' : 'Info dan pengaturan'}</h2>
              </div>
              <button ref={closeButtonRef} className="share-panel-close" type="button" onClick={closePanel} aria-label="Tutup panel">
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            {panel === 'outline' && (
              <div className="share-panel-body">
                  <label className="share-outline-search" htmlFor="share-outline-query">
                    <Search size={16} aria-hidden="true" />
                    <span className="sr-only">Cari node</span>
                    <input id="share-outline-query" type="search" value={outlineQuery} onChange={(event) => setOutlineQuery(event.target.value)} placeholder="Cari isi node" />
                  </label>
                {outlineQuery.trim() && <p className="share-outline-search-summary" role="status">
                  {filteredNodeRows.length > 0
                    ? `${filteredNodeRows.length} hasil ditampilkan, termasuk cabang yang sedang dilipat.`
                    : 'Pencarian tidak menemukan node atau referensi yang cocok.'}
                </p>}
                {filteredNodeRows.length > 0 ? (
                  <div className="share-outline-tree" role="tree" aria-label="Struktur node peta">
                    {filteredNodeRows.map(({ node, depth }) => (
                      <div className="share-outline-row" key={node.id} role="none" style={{ '--outline-depth': outlineQuery ? 0 : Math.min(depth - 1, 8) } as CSSProperties}>
                      {(childIdsByParent.get(node.id)?.length ?? 0) > 0 ? <button
                        className="share-outline-toggle"
                        type="button"
                        tabIndex={-1}
                        aria-label={`${outlineExpandedIds.has(node.id) ? 'Lipat' : 'Buka'} cabang ${node.label || 'tanpa judul'}`}
                        aria-expanded={outlineExpandedIds.has(node.id)}
                        onClick={() => toggleNode(node.id)}
                      >{outlineExpandedIds.has(node.id) ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}</button> : <span className="share-outline-spacer" aria-hidden="true" />}
                      <button
                        ref={(element) => {
                          if (element) outlineItemRefs.current.set(node.id, element);
                          else outlineItemRefs.current.delete(node.id);
                        }}
                        type="button"
                        role="treeitem"
                        data-outline-node-id={node.id}
                        aria-label={`${node.label || 'Node tanpa judul'}${outlineQuery ? `. Jalur: ${nodeBreadcrumbs.get(node.id) ?? 'Tidak diketahui'}` : ''}`}
                        aria-level={outlineQuery ? 1 : depth}
                        aria-expanded={(childIdsByParent.get(node.id)?.length ?? 0) > 0 ? outlineExpandedIds.has(node.id) : undefined}
                        aria-selected={node.id === selectedNodeId}
                        tabIndex={node.id === outlineFocusId ? 0 : -1}
                        className="share-outline-item"
                        onFocus={() => setOutlineFocusId(node.id)}
                        onClick={(event) => {
                          panelOriginRef.current = event.currentTarget;
                          panelReturnSurfaceRef.current = 'outline';
                          panelReturnNodeIdRef.current = node.id;
                          navigateToNode(node);
                        }}
                        onKeyDown={(event) => handleOutlineKeyDown(event, node)}
                      >
                        <span className="share-outline-copy">
                          <span>{node.label || 'Node tanpa judul'}</span>
                          {outlineQuery && <small className="share-outline-breadcrumb">{nodeBreadcrumbs.get(node.id) ?? 'Jalur tidak diketahui'}</small>}
                        </span>
                      </button>
                      </div>
                    ))}
                  </div>
                ) : <p className="share-panel-empty" role="status">Tidak ada node yang cocok. Coba kata lain.</p>}
                {selectedNode && <button
                  className="btn share-panel-primary"
                  type="button"
                  onClick={() => {
                    const origin = selectedNodeId ? outlineItemRefs.current.get(selectedNodeId) : null;
                    if (origin) panelOriginRef.current = origin;
                    panelReturnSurfaceRef.current = 'outline';
                    panelReturnNodeIdRef.current = selectedNodeId;
                    setPanel('detail');
                  }}
                >Buka detail node terpilih</button>}
              </div>
            )}

            {panel === 'detail' && (
              <div className="share-panel-body">
                {selectedNode ? (
                  <article className="share-node-detail">
                    <p className="share-node-path">{nodeBreadcrumbs.get(selectedNode.id) ?? 'Node terpilih'}</p>
                    <h3>{selectedNode.label || 'Node tanpa judul'}</h3>
                    {selectedNode.notes ? (
                      <section aria-labelledby="share-node-notes-title">
                        <h4 id="share-node-notes-title">Catatan</h4>
                        <p>{selectedNode.notes}</p>
                      </section>
                    ) : <p className="share-panel-empty">Node ini tidak memiliki catatan.</p>}
                    {(selectedAttachments.length > 0 || selectedLinks.length > 0) && (
                      <section aria-labelledby="share-node-resources-title">
                        <h4 id="share-node-resources-title">Referensi node</h4>
                        <div className="share-resource-list">
                          {selectedAttachments.map((attachment) => (
                            <div key={attachment.refId} className="share-resource-item share-attachment-item">
                              <span className="share-resource-icon" aria-hidden="true">{attachment.kind === 'image' ? <ImageIcon size={15} /> : <FileText size={15} />}</span>
                              <span className="share-resource-copy">
                                <span>{attachment.kind === 'image' ? 'Gambar' : 'Dokumen'}</span>
                                <strong>{attachment.originalName}</strong>
                                <small>{attachment.mimeType || 'Tipe tidak tersedia'} · {formatFileSize(attachment.sizeBytes)}</small>
                                {attachment.caption && <small className="share-resource-caption">{attachment.caption}</small>}
                                {attachment.kind === 'image' && (
                                  <small>{attachment.decorative ? 'Gambar dekoratif' : attachment.altText ? `Teks alternatif: ${attachment.altText}` : 'Teks alternatif belum tersedia'}</small>
                                )}
                              </span>
                              <span className="share-resource-actions" aria-label={`Aksi untuk ${attachment.originalName}`}>
                                {isPreviewableAttachment(attachment) && <button
                                  type="button"
                                  className="share-resource-action"
                                  disabled={previewingId === attachment.id || downloadingId === attachment.id}
                                  onClick={() => void previewAttachment(attachment)}
                                >{previewingId === attachment.id ? 'Menyiapkan...' : 'Pratinjau'}</button>}
                                <button
                                  type="button"
                                  className="share-resource-action"
                                  disabled={downloadingId === attachment.id || previewingId === attachment.id}
                                  onClick={() => void downloadAttachment(attachment)}
                                >{downloadingId === attachment.id ? 'Mengunduh...' : 'Unduh'}</button>
                              </span>
                            </div>
                          ))}
                          {selectedLinks.map((link) => (
                            <a key={link.id} className="share-resource-item" href={link.url} target="_blank" rel="noreferrer">
                              <span className="share-resource-icon" aria-hidden="true"><ExternalLink size={15} /></span>
                              <span className="share-resource-copy"><span>Tautan</span><strong>{link.title || link.url}</strong><small>{link.url}</small><small>Buka situs</small></span>
                            </a>
                          ))}
                        </div>
                      </section>
                    )}
                    {preview && previewedAttachment && (
                      <section className="share-attachment-preview" aria-labelledby="share-attachment-preview-title">
                        <div className="share-attachment-preview-header">
                          <h4 id="share-attachment-preview-title">Pratinjau lampiran</h4>
                          <button type="button" className="share-preview-close" onClick={() => setPreview(null)}>Tutup pratinjau</button>
                        </div>
                        {preview.mimeType.toLocaleLowerCase('en-US') === 'application/pdf' ? (
                          <iframe title={`Pratinjau ${previewedAttachment.originalName}`} src={preview.url} />
                        ) : (
                          <img src={preview.url} alt={previewedAttachment.decorative ? '' : previewedAttachment.altText || previewedAttachment.originalName} />
                        )}
                        {previewedAttachment.caption && <p>{previewedAttachment.caption}</p>}
                      </section>
                    )}
                    {attachmentError && <p className="share-resource-error" role="alert">{attachmentError}</p>}
                    <button className="btn" type="button" onClick={() => setPanel('outline')}>Kembali ke outline</button>
                  </article>
                ) : <p className="share-panel-empty">Pilih node di kanvas atau outline untuk membaca detailnya.</p>}
              </div>
            )}

            {panel === 'info' && (
              <div className="share-panel-body share-info-body">
                <section>
                  <h3>Tentang akses ini</h3>
                  <p>Anda dapat membaca peta dan membuka referensi tanpa mengubah isinya.</p>
                  <p>{syncLabel}. Halaman memeriksa versi baru secara berkala.</p>
                  <p className="share-document-version">{documentVersionLabel}</p>
                  {refreshMessage && <p className="share-refresh-message" role="alert">{refreshMessage}{retryCountdownLabel}</p>}
                  {assetMessage && <p role={assetMessage.startsWith('Sebagian') ? 'alert' : 'status'}>{assetMessage}</p>}
                  {assetMessage && <button className="btn" type="button" onClick={assets.retry}>Coba muat ulang gambar</button>}
                </section>
                <div className="share-info-actions">
                  <button type="button" onClick={() => void loadShare('refresh', password || undefined)} disabled={syncState === 'checking' || retryAfterSeconds > 0}>
                    <RefreshCw size={17} aria-hidden="true" /><span>{syncState === 'checking' ? 'Memeriksa...' : retryAfterSeconds > 0 ? `Coba lagi dalam ${retryAfterSeconds} dtk` : 'Periksa pembaruan'}</span>
                  </button>
                  <button type="button" onClick={() => setMode(effectiveMode === 'dark' ? 'light' : 'dark')}>
                    {effectiveMode === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
                    <span>{effectiveMode === 'dark' ? 'Gunakan tema terang' : 'Gunakan tema gelap'}</span>
                  </button>
                  <button type="button" onClick={() => void copyShareLink()}>
                    {copyMessage === 'Link berhasil disalin.' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                    <span>Salin link ini</span>
                  </button>
                  <a href="/login"><ExternalLink size={17} aria-hidden="true" /><span>Masuk ke Peta Community</span></a>
                </div>
                {copyMessage && <p className="share-copy-status" role="status">{copyMessage}</p>}
                {(attachments.length > 0 || allLinks.length > 0) && (
                  <section>
                    <h3>Referensi di seluruh peta</h3>
                    <p>Pilih node melalui outline agar file, tautan, dan catatannya tetap mempunyai konteks.</p>
                    <button className="btn" type="button" onClick={() => setPanel('outline')}>Buka outline</button>
                  </section>
                )}
              </div>
            )}
          </aside>
        </>
      )}
    </main>
  );
}
