import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Copy,
  FilePlus2,
  GitBranch,
  Grid2X2,
  HardDriveDownload,
  Keyboard,
  List,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Focus,
  Zap,
  Trash2,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
import type { MapDocument, ThemeName, VisualRecipeId } from '@peta/document-schema';
import { resolveThemeDefinition, resolveThemeNodeStyle, THEME_CATALOG, VISUAL_RECIPES } from '@peta/document-schema';
import { applyVisualRecipe } from '@peta/editor-core';
import { layoutDocument } from '@peta/layout-engine';
import { createDocumentFromTemplate, TEMPLATE_DEFINITIONS } from '../lib/templates';
import { MiniPreview } from './MiniPreview';
import { ThemePicker } from './ThemePicker';
import { VisualRecipePicker } from './VisualRecipePicker';
import { ConfirmDialog } from './ConfirmDialog';
import { ImportPreviewDialog, type ImportDialogState } from './ImportPreviewDialog';
import { NavigationTabs, type NavigationTabItem } from './NavigationTabs';
import { DialogShell } from './DialogShell';
import type { ToastTone } from './Toast';
import { MAX_IMPORT_FILE_BYTES, parseWorkflowImport, type ImportPreview } from '../lib/markdownImport';
import { normalizeSearchText, searchDocumentNodes, type NodeSearchMatch } from '../lib/mapSearch';
import { LocalPersistenceNotice, type LocalPersistenceProps } from './LocalPersistenceNotice';
import './workflow-reliability.css';

interface LibraryProps extends LocalPersistenceProps {
  docs: MapDocument[];
  archivedDocs: MapDocument[];
  trash: MapDocument[];
  onOpen: (id: string, nodeId?: string) => void;
  lastOpenedMapId?: string | null;
  syncRecoveryMessage?: string | null;
  onCreate: (doc: MapDocument) => Promise<void> | void;
  onDelete: (id: string) => void;
  onRestore: (id: string) => void;
  onPermanentDelete: (ids: string[]) => Promise<void>;
  onDuplicate: (id: string) => Promise<void> | void;
  onRename: (id: string, newTitle: string) => Promise<void> | void;
  onImport: (doc: MapDocument) => Promise<MapDocument>;
  onExportAll: () => void;
  onShowToast: (msg: string, tone?: ToastTone) => void;
  serverConnected: boolean | null;
  favorites: string[];
  onToggleFavorite: (mapId: string) => Promise<void> | void;
  pinnedMapIds: string[];
  onTogglePin: (mapId: string) => Promise<void>;
  onArchive: (mapId: string) => Promise<void>;
  onRestoreArchive: (mapId: string) => Promise<void>;
  dataLoading?: boolean;
  dataError?: string | null;
  onRetryData?: () => void;
  readOnly: boolean;
  canPurge: boolean;
  embedded?: boolean;
}

const QUICK_START_TEMPLATES = ['Mind Map', 'Org Chart', 'Project Plan'] as const;
type LibraryTab = 'all' | 'recent' | 'archive' | 'trash';

const TEMPLATE_LABELS: Record<string, string> = {
  'Blank Map': 'Peta Kosong',
  'Mind Map': 'Peta Ide',
  'Org Chart': 'Bagan Organisasi',
  List: 'Daftar Bertingkat',
  'SMART Goals': 'Target SMART',
  'Business Plan': 'Rencana Bisnis',
  'Project Plan': 'Rencana Proyek',
  'Meeting Notes': 'Catatan Rapat',
  'SWOT Analysis': 'Analisis SWOT',
};

function prepareNewDocumentTheme(doc: MapDocument, theme: ThemeName): MapDocument {
  if (resolveThemeDefinition(theme).legacy) return { ...doc, theme };
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  return {
    ...doc,
    theme,
    nodes: doc.nodes.map((node) => {
      const hierarchy = node.parentId === null ? 'root' : byId.get(node.parentId)?.parentId === null ? 'branch' : 'leaf';
      const { color, textColor, preset } = resolveThemeNodeStyle(theme, hierarchy);
      return { ...node, style: { ...node.style, color, textColor, ...(preset ? { preset } : {}) } };
    }),
  };
}

function prepareNewDocumentPresentation(doc: MapDocument, theme: ThemeName, recipeId: VisualRecipeId | null): MapDocument {
  const themed = prepareNewDocumentTheme(doc, theme);
  if (!recipeId) return themed;
  const styled = applyVisualRecipe(themed, recipeId, themed.nodes.map((node) => node.id), { setAsDefault: true });
  return layoutDocument(styled, styled.layout);
}

function templateLabel(templateName: string) {
  return TEMPLATE_LABELS[templateName] ?? templateName;
}

function layoutLabel(layout: MapDocument['layout']) {
  if (layout === 'org_chart') return 'Bagan organisasi';
  if (layout === 'list') return 'Daftar';
  return 'Peta pikiran';
}

const QUICK_START_STEPS = [
  {
    icon: <FilePlus2 size={15} aria-hidden="true" />,
    title: 'Buat peta pertama',
    text: 'Mulai dari satu topik utama, lalu tambahkan cabang sesuai alur pikiran Anda.',
  },
  {
    icon: <Keyboard size={15} aria-hidden="true" />,
    title: 'Kenali shortcut',
    text: 'Pilih node lalu tekan Tab (anak) atau Enter (saudara) untuk menulis cepat.',
  },
  {
    icon: <Focus size={15} aria-hidden="true" />,
    title: 'Atur tampilan',
    text: 'Gunakan tombol fokus (Cmd/Ctrl + Shift + F) saat ingin kerja tanpa gangguan.',
  },
];

export function Library({
  docs,
  archivedDocs,
  trash,
  onOpen,
  onCreate,
  onDelete,
  onRestore,
  onPermanentDelete,
  onDuplicate,
  onRename,
  onImport,
  onExportAll,
  onShowToast,
  serverConnected,
  favorites,
  onToggleFavorite,
  pinnedMapIds,
  onTogglePin,
  onArchive,
  onRestoreArchive,
  dataLoading = false,
  dataError = null,
  onRetryData,
  readOnly,
  canPurge,
  embedded = false,
  lastOpenedMapId,
  syncRecoveryMessage,
  localPersistenceError,
  onRetryLocalPersistence,
  onDownloadDraft,
}: LibraryProps) {
  const [activeTab, setActiveTab] = useState<LibraryTab>('all');
  const [search, setSearch] = useState('');
  const [isTemplateMenuOpen, setIsTemplateMenuOpen] = useState(false);
  const [preferredTemplateName, setPreferredTemplateName] = useState<string | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<ThemeName>('minimal');
  const [selectedRecipe, setSelectedRecipe] = useState<VisualRecipeId | null>(null);
  const [renameTarget, setRenameTarget] = useState<MapDocument | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<MapDocument | null>(null);
  const [selectedTrashIds, setSelectedTrashIds] = useState<Set<string>>(() => new Set());
  const [purgeTargets, setPurgeTargets] = useState<MapDocument[]>([]);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [importDialog, setImportDialog] = useState<ImportDialogState | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importRequestRef = useRef(0);
  const selectAllTrashRef = useRef<HTMLInputElement>(null);
  const favoriteSet = new Set(favorites);
  const pinnedSet = new Set(pinnedMapIds);
  const workspaceNavigationItems: readonly NavigationTabItem<LibraryTab>[] = [
    {
      id: 'all',
      label: 'Peta Saya',
      icon: <Grid2X2 size={16} />,
      badge: docs.length,
    },
    {
      id: 'recent',
      label: 'Terbaru',
      icon: <Workflow size={16} />,
    },
    {
      id: 'archive',
      label: 'Arsip',
      icon: <Archive size={16} />,
      badge: archivedDocs.length > 0 ? archivedDocs.length : undefined,
    },
    {
      id: 'trash',
      label: 'Sampah',
      icon: <Trash2 size={16} />,
      badge: trash.length > 0 ? trash.length : undefined,
    },
  ];

  const createDocumentFromTemplateQuick = useCallback(async (templateName: string, theme: ThemeName = selectedTheme) => {
    if (pendingAction) return;
    const newDoc = prepareNewDocumentPresentation(createDocumentFromTemplate(templateName), theme, selectedRecipe);
    setPendingAction(`create:${templateName}`);
    try {
      await onCreate(newDoc);
      setIsTemplateMenuOpen(false);
      setPreferredTemplateName(null);
    } catch {
      // The parent owns the persistence error and its recovery message.
    } finally {
      setPendingAction(null);
    }
  }, [onCreate, pendingAction, selectedTheme, selectedRecipe]);

  const createBlankDocument = useCallback(async () => {
    if (pendingAction) return;
    const newDoc = prepareNewDocumentPresentation(createDocumentFromTemplate('Blank Map'), selectedTheme, selectedRecipe);
    setPendingAction('create:blank');
    try {
      await onCreate(newDoc);
      setIsTemplateMenuOpen(false);
      setPreferredTemplateName(null);
    } catch {
      // The parent owns the persistence error and its recovery message.
    } finally {
      setPendingAction(null);
    }
  }, [onCreate, pendingAction, selectedTheme, selectedRecipe]);

  const templatePreviews = useMemo(() => Object.fromEntries(
    Object.keys(TEMPLATE_DEFINITIONS)
      .filter((templateName) => templateName !== 'Blank Map')
      .map((templateName) => [templateName, createDocumentFromTemplate(templateName)]),
  ), []);
  const themedTemplatePreviews = useMemo(() => Object.fromEntries(
    Object.entries(templatePreviews).map(([name, doc]) => [name, prepareNewDocumentPresentation(doc, selectedTheme, selectedRecipe)]),
  ), [templatePreviews, selectedTheme, selectedRecipe]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const active = document.activeElement?.tagName;
      if (active === 'INPUT' || active === 'TEXTAREA') {
        return;
      }

      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault();
        setIsMobileSearchOpen(true);
        searchInputRef.current?.focus();
        return;
      }

      if (key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setIsMobileSearchOpen(true);
        searchInputRef.current?.focus();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.shiftKey && key === 'n') {
        event.preventDefault();
        if (readOnly) {
          return;
        }
        setActiveTab('all');
        createBlankDocument();
        return;
      }

      if (event.key === '?') {
        if (readOnly) return;
        event.preventDefault();
        if (!isTemplateMenuOpen) setPreferredTemplateName(null);
        setIsTemplateMenuOpen((prev) => !prev);
        return;
      }

      if (event.key === 'Escape') {
        if (deleteConfirmTarget) {
          setDeleteConfirmTarget(null);
          return;
        }
        if (purgeTargets.length > 0 && !purgeBusy) {
          setPurgeTargets([]);
          setPurgeError(null);
          return;
        }
        if (renameTarget) {
          setRenameTarget(null);
          return;
        }
        if (isTemplateMenuOpen) {
          setIsTemplateMenuOpen(false);
          return;
        }
        if (search) {
          setSearch('');
          return;
        }
        if (isMobileSearchOpen) {
          setIsMobileSearchOpen(false);
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    deleteConfirmTarget,
    purgeTargets,
    purgeBusy,
    renameTarget,
    isTemplateMenuOpen,
    search,
    isMobileSearchOpen,
    createBlankDocument,
  ]);

  useEffect(() => {
    if (isMobileSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isMobileSearchOpen]);

  const currentList = activeTab === 'trash' ? trash : activeTab === 'archive' ? archivedDocs : docs;
  const inactiveList = activeTab === 'trash' || activeTab === 'archive';

  const selectedTrashCount = trash.reduce(
    (count, item) => count + (selectedTrashIds.has(item.mapId) ? 1 : 0),
    0,
  );
  const allTrashSelected = trash.length > 0 && selectedTrashCount === trash.length;

  useEffect(() => {
    const validIds = new Set(trash.map((item) => item.mapId));
    setSelectedTrashIds((previous) => {
      const next = new Set([...previous].filter((id) => validIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [trash]);

  useEffect(() => {
    if (activeTab !== 'trash') setSelectedTrashIds(new Set());
  }, [activeTab]);

  useEffect(() => {
    if (selectAllTrashRef.current) {
      selectAllTrashRef.current.indeterminate = selectedTrashCount > 0 && !allTrashSelected;
    }
  }, [selectedTrashCount, allTrashSelected]);

  const ContentLandmark = embedded ? 'section' : 'main';

  const normalizedSearch = normalizeSearchText(search);
  const matchesByMap = useMemo(() => new Map(currentList.map((document) => [
    document.mapId, searchDocumentNodes(document, search),
  ])), [currentList, search]);
  const inactiveMapIds = new Set([...archivedDocs, ...trash].map((document) => document.mapId));
  const resumableMaps = docs.filter((document) => !inactiveMapIds.has(document.mapId));
  const lastOpenedMap = resumableMaps.find((document) => document.mapId === lastOpenedMapId);
  const resumeMap = lastOpenedMap ?? [...resumableMaps].sort((first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime())[0];
  let filtered = currentList.filter((document) => !normalizedSearch
    || normalizeSearchText(document.title).includes(normalizedSearch)
    || Boolean(matchesByMap.get(document.mapId)?.length));

  if (activeTab === 'recent') {
    filtered = [...filtered].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  if (activeTab === 'all') {
    filtered = [...filtered].sort((a, b) => {
      const pinDifference = Number(pinnedSet.has(b.mapId)) - Number(pinnedSet.has(a.mapId));
      return pinDifference || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  const renderSearchMatches = (document: MapDocument) => {
    const matches = matchesByMap.get(document.mapId) ?? [];
    if (!normalizedSearch || matches.length === 0) return null;
    const renderMatch = (match: NodeSearchMatch) => {
      const contextId = `search-${document.mapId}-${match.nodeId}`;
      const body = <><strong>{match.label}</strong><small id={`${contextId}-path`}>{match.path}</small><span id={`${contextId}-excerpt`}>{match.field === 'notes' ? 'Catatan: ' : match.field === 'attachment' ? 'Lampiran: ' : ''}{match.excerpt}</span></>;
      return inactiveList
        ? <div className="map-search-match" key={match.nodeId}>{body}</div>
        : <button className="map-search-match" type="button" key={match.nodeId} aria-label={`Buka node ${match.label} di ${document.title}`} aria-describedby={`${contextId}-path ${contextId}-excerpt`} onClick={() => onOpen(document.mapId, match.nodeId)}>{body}</button>;
    };
    return <div className="map-search-matches" aria-label={`Hasil di ${document.title}`}>
      {matches.slice(0, 3).map(renderMatch)}
      {matches.length > 3 && <details className="map-search-additional"><summary>{matches.length - 3} hasil lainnya</summary>{matches.slice(3).map(renderMatch)}</details>}
    </div>;
  };

  const runMapAction = async (key: string, action: () => Promise<void> | void) => {
    if (pendingAction) return;
    setPendingAction(key);
    try {
      await action();
    } finally {
      setPendingAction(null);
    }
  };

  const closeImportDialog = useCallback(() => {
    importRequestRef.current += 1;
    setImportDialog(null);
  }, []);

  const openImportPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const requestId = importRequestRef.current + 1;
    importRequestRef.current = requestId;
    setImportDialog({ status: 'reading', fileName: file.name });
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportDialog({ status: 'error', fileName: file.name, error: 'File terlalu besar. Batas maksimum import adalah 2 MiB.' });
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      if (importRequestRef.current !== requestId) return;
      try {
        const preview = parseWorkflowImport(String(evt.target?.result ?? ''), file.name);
        setImportDialog({ status: 'ready', preview });
      } catch (error) {
        setImportDialog({
          status: 'error',
          fileName: file.name,
          error: error instanceof Error ? error.message : 'File tidak dapat dibaca.',
        });
      }
    };
    reader.onerror = () => {
      if (importRequestRef.current !== requestId) return;
      setImportDialog({ status: 'error', fileName: file.name, error: 'Browser gagal membaca file lokal. Pilih file kembali.' });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const confirmFileImport = useCallback(async (preview: ImportPreview) => {
    setImportDialog({ status: 'saving', preview });
    try {
      const savedDocument = await onImport(preview.document);
      onShowToast(`Draft hasil impor "${savedDocument.title}" ditambahkan`, 'success');
      setImportDialog(null);
    } catch (error) {
      setImportDialog({
        status: 'save-error',
        preview,
        error: error instanceof Error ? error.message : 'Server gagal menyimpan peta.',
      });
    }
  }, [onImport, onShowToast]);

  const handleSaveRename = async () => {
    if (!renameTarget || !renameValue.trim() || pendingAction) return;
    const target = renameTarget;
    setPendingAction(`rename:${target.mapId}`);
    try {
      await onRename(target.mapId, renameValue.trim());
      setRenameTarget(null);
    } catch {
      // The parent owns the persistence error and its recovery message.
    } finally {
      setPendingAction(null);
    }
  };

  const toggleTrashSelection = (mapId: string) => {
    setSelectedTrashIds((previous) => {
      const next = new Set(previous);
      if (next.has(mapId)) next.delete(mapId);
      else next.add(mapId);
      return next;
    });
  };

  const toggleAllTrash = () => {
    setSelectedTrashIds(allTrashSelected ? new Set() : new Set(trash.map((item) => item.mapId)));
  };

  const openBulkPurgeDialog = () => {
    const selected = trash.filter((item) => selectedTrashIds.has(item.mapId));
    if (selected.length === 0) return;
    setPurgeError(null);
    setPurgeTargets(selected);
  };

  const confirmPurge = async () => {
    if (purgeTargets.length === 0 || purgeBusy) return;
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      const ids = purgeTargets.map((item) => item.mapId);
      await onPermanentDelete(ids);
      setSelectedTrashIds((previous) => {
        const next = new Set(previous);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      setPurgeTargets([]);
    } catch {
      setPurgeError('Gagal menghapus permanen. Data tetap berada di Sampah. Periksa koneksi lalu coba lagi.');
    } finally {
      setPurgeBusy(false);
    }
  };

  const libraryWorkspace = (
    <>
      {!embedded ? (
        <header className="topbar">
        <div className="brand" onClick={() => setActiveTab('all')}>
          <span className="brand-mark">
            <GitBranch size={18} />
          </span>
          <span>
            Peta <b>Community</b>
          </span>
        </div>

        <div className="top-actions">
          <label className="search">
            <Search size={16} />
            <input
              aria-label="Cari peta"
              placeholder="Cari peta atau node…"
              value={search}
              ref={searchInputRef}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search ? (
              <button
                className="icon-btn"
                style={{ width: '20px', height: '20px', border: 'none', background: 'transparent' }}
                onClick={() => setSearch('')}
              >
                <X size={14} />
              </button>
            ) : (
              <kbd>⌘ K</kbd>
            )}
          </label>

          {readOnly ? null : (
            <>
              <button className="btn soft" onClick={openImportPicker} title="Impor workflow dari Markdown atau JSON">
                <Upload size={15} /> Impor
              </button>
              <button className="btn soft" onClick={onExportAll} title="Cadangkan semua peta ke JSON">
                <HardDriveDownload size={15} /> Cadangkan
              </button>
            </>
          )}
          <span
            className={`status-pill ${
              serverConnected === null
                ? 'status-unknown'
                : serverConnected
                  ? 'status-online'
                  : 'status-offline'
            }`}
          >
            {serverConnected === null
              ? 'Memeriksa server...'
              : serverConnected
              ? 'Server aktif'
              : 'Offline (lokal)'}
          </span>
          <div className="avatar" title="Pemilik ruang kerja">F</div>
        </div>
          </header>
      ) : null}

      {!readOnly ? (
        <input
          type="file"
          ref={fileInputRef}
          hidden
          tabIndex={-1}
          accept=".md,.markdown,.json,text/markdown,application/json"
          onChange={handleFileImport}
        />
      ) : null}

      {/* Main Workspace Layout */}
      <div className="library-layout">
        {!embedded ? (
          <aside className="sidebar">
            <div className="workspace-card">
              <div className="workspace-icon">F</div>
              <div className="workspace-meta">
                <small>RUANG KERJA</small>
                <strong>Peta Community</strong>
              </div>
            </div>

            <NavigationTabs
              items={workspaceNavigationItems}
              activeId={activeTab}
              onSelect={setActiveTab}
              ariaLabel="Navigasi workspace"
              className="sidebar-nav"
              orientation="vertical"
            />

            <div className="sidebar-stats">
              <div className="sidebar-stats-header">
                <HardDriveDownload size={15} /> Penyimpanan lokal
              </div>
              <p>
                {localPersistenceError ? 'Penyimpanan perangkat gagal. Unduh draft sebelum menutup halaman.' : 'Peta tetap tersedia di perangkat ini saat koneksi server terputus.'}
              </p>
            </div>
          </aside>
        ) : null}

        {/* Content Area */}
        <ContentLandmark className="library-main" aria-busy={dataLoading}>
          <LocalPersistenceNotice {...(localPersistenceError ? { localPersistenceError } : {})} {...(onRetryLocalPersistence ? { onRetryLocalPersistence } : {})} {...(onDownloadDraft ? { onDownloadDraft } : {})} />
          {syncRecoveryMessage ? <section className="local-persistence-notice" role="alert" aria-label="Pengiriman perlu diperiksa">
            <div className="local-persistence-copy"><strong>Pengiriman perlu diperiksa</strong><p>{syncRecoveryMessage}</p></div>
            {onDownloadDraft ? <div className="local-persistence-actions"><button type="button" className="btn secondary-btn" onClick={() => onDownloadDraft()}><Download size={16} aria-hidden="true" />Unduh draft</button></div> : null}
          </section> : null}
          {embedded ? (
            <NavigationTabs
              items={workspaceNavigationItems}
              activeId={activeTab}
              onSelect={setActiveTab}
              ariaLabel="Navigasi workspace"
              className="workspace-tab-nav"
            />
          ) : null}

          <div className="page-header">
            <div>
              <p className="eyebrow">
                {activeTab === 'trash' ? 'SAMPAH' : activeTab === 'archive' ? 'ARSIP PETA' : 'RUANG KERJA'}
              </p>
              <h1>
                {activeTab === 'all'
                  ? 'Peta Saya'
                  : activeTab === 'recent'
                  ? 'Peta Terbaru'
                  : activeTab === 'archive'
                  ? 'Arsip'
                  : 'Sampah'}
              </h1>
              <p className="subtitle">
                {activeTab === 'trash'
                  ? 'Pulihkan peta yang masih dibutuhkan atau hapus permanen dengan konfirmasi.'
                  : activeTab === 'archive'
                  ? 'Simpan peta yang sedang tidak aktif tanpa menghapus isi dan riwayatnya.'
                  : 'Cari peta yang pernah dibuat atau mulai menuangkan ide baru.'}
              </p>
            </div>

            {!inactiveList && (
              <div className="header-actions">
                {embedded ? (
                  <label className={`search library-page-search ${isMobileSearchOpen ? 'is-open' : ''}`}>
                    <button
                      type="button"
                      className="mobile-search-trigger"
                      aria-label="Buka pencarian peta"
                      aria-expanded={isMobileSearchOpen}
                      onClick={() => setIsMobileSearchOpen(true)}
                    >
                      <Search size={16} aria-hidden="true" />
                    </button>
                    <Search className="library-search-icon" size={16} aria-hidden="true" />
                    <input
                      aria-label="Cari peta"
                      placeholder="Cari peta atau node..."
                      value={search}
                      ref={searchInputRef}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search ? (
                      <button
                        className="icon-btn"
                        type="button"
                        aria-label="Bersihkan pencarian"
                        onClick={() => setSearch('')}
                      >
                        <X size={14} />
                      </button>
                    ) : <kbd>Ctrl/⌘ K</kbd>}
                  </label>
                ) : null}
                {embedded && !readOnly ? (
                  <button className="btn" onClick={openImportPicker} title="Impor workflow dari Markdown atau JSON">
                    <Upload size={15} /> Impor .md
                  </button>
                ) : null}
                {!readOnly ? (
                  <div className="create-actions" aria-label="Buat peta">
                    <button
                      className="btn primary"
                      onClick={createBlankDocument}
                    >
                      <FilePlus2 size={16} aria-hidden="true" /> Peta kosong
                    </button>
                    <button
                      className="btn"
                      aria-haspopup="dialog"
                      aria-expanded={isTemplateMenuOpen}
                      onClick={() => {
                        setPreferredTemplateName(null);
                        setIsTemplateMenuOpen(true);
                      }}
                    >
                      Dari template
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {embedded && activeTab === 'all' && !readOnly ? (
            <section className="dashboard-overview" aria-label="Mulai bekerja">
              <div className="dashboard-overview-heading">
                <div>
                  <p className="eyebrow">MULAI CEPAT</p>
                  <h2>Atur ide Anda hari ini</h2>
                </div>
                <span className="dashboard-overview-count">{docs.length} peta tersimpan</span>
              </div>
              <div className="dashboard-quick-actions">
                <button className="dashboard-quick-action dashboard-quick-action-primary" type="button" onClick={() => void createBlankDocument()}>
                  <span className="dashboard-quick-icon"><FilePlus2 size={20} aria-hidden="true" /></span>
                  <span><strong>Buat map baru</strong><small>Mulai dari kanvas kosong</small></span>
                </button>
                <button className="dashboard-quick-action" type="button" onClick={() => { setPreferredTemplateName(null); setIsTemplateMenuOpen(true); }}>
                  <span className="dashboard-quick-icon"><Zap size={20} aria-hidden="true" /></span>
                  <span><strong>Pakai template</strong><small>Mulai dengan struktur siap pakai</small></span>
                </button>
                <button className="dashboard-quick-action" type="button" disabled={!resumeMap} onClick={() => resumeMap && onOpen(resumeMap.mapId)}>
                  <span className="dashboard-quick-icon"><RotateCcw size={20} aria-hidden="true" /></span>
                  <span><strong>{lastOpenedMap ? 'Lanjut terakhir' : 'Buka peta terbaru'}</strong><small>{resumeMap ? resumeMap.title : 'Belum ada peta'}</small></span>
                </button>
              </div>
            </section>
          ) : null}

          <div className={`toolbar ${activeTab === 'trash' ? 'trash-toolbar' : ''}`}>
            <span className="toolbar-summary">
              Menampilkan {filtered.length} {filtered.length === 1 ? 'peta' : 'peta'}
            </span>
            {!inactiveList ? (
              <div className="view-toggle" role="group" aria-label="Tampilan daftar peta">
                <button
                  type="button"
                  className={viewMode === 'grid' ? 'active' : ''}
                  aria-pressed={viewMode === 'grid'}
                  onClick={() => setViewMode('grid')}
                >
                  <Grid2X2 size={14} aria-hidden="true" /> Kisi
                </button>
                <button
                  type="button"
                  className={viewMode === 'list' ? 'active' : ''}
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode('list')}
                >
                  <List size={14} aria-hidden="true" /> Daftar
                </button>
              </div>
            ) : null}
            {activeTab === 'trash' && canPurge && trash.length > 0 ? (
              <div className="trash-bulk-controls" aria-label="Tindakan massal Sampah">
                <label className="trash-select-all">
                  <input
                    ref={selectAllTrashRef}
                    type="checkbox"
                    checked={allTrashSelected}
                    onChange={toggleAllTrash}
                  />
                  <span>Pilih semua sampah</span>
                </label>
                {selectedTrashCount > 0 ? (
                  <>
                    <span className="trash-selection-count" aria-live="polite">
                      {selectedTrashCount} dipilih
                    </span>
                    <button className="btn" onClick={() => setSelectedTrashIds(new Set())}>
                      Batalkan pilihan
                    </button>
                    <button className="btn danger-btn" onClick={openBulkPurgeDialog}>
                      <Trash2 size={15} /> Hapus permanen
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          {serverConnected !== true ? (
            <div className="library-sync-status" role="status" aria-live="polite">
              <span>
                {serverConnected === null
                  ? 'Memeriksa koneksi workspace...'
                  : localPersistenceError ? 'Offline. Penyimpanan perangkat gagal; unduh draft sebelum menutup halaman.' : syncRecoveryMessage ? 'Offline. Ada pengiriman peta yang perlu diperiksa sebelum dilanjutkan.' : 'Offline. Perubahan baru disimpan di perangkat dan akan disinkronkan saat koneksi kembali.'}
              </span>
              {serverConnected === false && onRetryData ? (
                <button className="btn" type="button" onClick={onRetryData} disabled={dataLoading}>
                  {dataLoading ? 'Mencoba...' : 'Coba koneksi'}
                </button>
              ) : null}
            </div>
          ) : null}

          {dataError ? (
            <div className="library-data-banner" role="status">
              <span>{dataError}</span>
              {onRetryData ? (
                <button className="btn" type="button" onClick={onRetryData} disabled={dataLoading}>
                  {dataLoading ? 'Memuat...' : 'Coba lagi'}
                </button>
              ) : null}
            </div>
          ) : null}
          {dataLoading && currentList.length > 0 ? (
            <p className="library-loading-note" role="status">Memperbarui daftar peta...</p>
          ) : null}

          {/* Cards Grid */}
          {dataLoading && currentList.length === 0 && !search ? (
            <div className="library-loading-state" role="status">
              <div className="empty-icon"><Workflow size={22} aria-hidden="true" /></div>
              <h3>Memuat peta</h3>
              <p>Menyiapkan daftar peta dari workspace Anda.</p>
            </div>
          ) : filtered.length > 0 ? (
            <div className={`map-grid ${viewMode === 'list' ? 'list-view' : ''}`}>
              {filtered.map((d) => (
                <article
                  key={d.mapId}
                  className={`map-card ${selectedTrashIds.has(d.mapId) ? 'trash-selected' : ''}`}
                  aria-labelledby={`map-card-title-${d.mapId}`}
                >
                  <div className="card-preview">
                    <MiniPreview doc={d} />
                    {activeTab === 'trash' && canPurge ? (
                      <label className="trash-card-select">
                        <input
                          type="checkbox"
                          checked={selectedTrashIds.has(d.mapId)}
                          onChange={() => toggleTrashSelection(d.mapId)}
                          aria-label={`Pilih peta ${d.title}`}
                        />
                        <span>Pilih</span>
                      </label>
                    ) : null}
                    <span className="card-chip">
                      {layoutLabel(d.layout)}
                    </span>
                  </div>

                  <div className="card-body">
                    <div className="card-title-row">
                      <h2 className="card-title" id={`map-card-title-${d.mapId}`}>{d.title}</h2>
                      {!inactiveList && pinnedSet.has(d.mapId) ? (
                        <span className="map-pin-status"><Pin size={12} /> Disematkan</span>
                      ) : null}
                    </div>
                    <div className="card-meta">
                      <span>{d.nodes.length} node</span>
                      <span>•</span>
                      <span>{new Date(d.updatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    </div>
                    {renderSearchMatches(d)}
                    <div className="card-primary-actions">
                      {!inactiveList ? (
                        <button className="btn primary card-open-btn" onClick={() => onOpen(d.mapId)}>
                          Buka peta
                        </button>
                      ) : null}

                      {!inactiveList ? (
                        <button
                          className="card-action-btn"
                          title={favoriteSet.has(d.mapId) ? 'Hapus dari favorit' : 'Tambah favorit'}
                          aria-label={favoriteSet.has(d.mapId) ? `Hapus ${d.title} dari favorit` : `Tambah ${d.title} ke favorit`}
                          aria-pressed={favoriteSet.has(d.mapId)}
                          disabled={pendingAction === `${d.mapId}:favorite`}
                          onClick={() => void runMapAction(`${d.mapId}:favorite`, () => onToggleFavorite(d.mapId))}
                        >
                          <span aria-hidden="true">{favoriteSet.has(d.mapId) ? '★' : '☆'}</span>
                        </button>
                      ) : null}

                      {(!readOnly || canPurge) ? (
                        <details className="card-more-menu">
                          <summary
                            className="card-action-btn"
                            aria-label={`Tindakan lain untuk ${d.title}`}
                          >
                            <MoreHorizontal size={18} aria-hidden="true" />
                          </summary>
                          <div className="card-menu-popover" aria-label={`Tindakan untuk ${d.title}`}>
                            {activeTab === 'trash' ? (
                              <>
                                {!readOnly ? (
                                  <button className="card-menu-item" onClick={() => onRestore(d.mapId)}>
                                    <RotateCcw size={15} aria-hidden="true" /> Pulihkan
                                  </button>
                                ) : null}
                                {canPurge ? (
                                  <button
                                    className="card-menu-item danger"
                                    onClick={() => {
                                      setPurgeError(null);
                                      setPurgeTargets([d]);
                                    }}
                                  >
                                    <Trash2 size={15} aria-hidden="true" /> Hapus permanen
                                  </button>
                                ) : null}
                              </>
                            ) : activeTab === 'archive' ? (
                              !readOnly ? (
                                <>
                                  <button
                                    className="card-menu-item"
                                    aria-label={`Pulihkan ${d.title} dari Arsip`}
                                    disabled={pendingAction === `${d.mapId}:restore-archive`}
                                    onClick={() => void runMapAction(`${d.mapId}:restore-archive`, () => onRestoreArchive(d.mapId))}
                                  >
                                    <ArchiveRestore size={15} aria-hidden="true" /> Pulihkan dari Arsip
                                  </button>
                                  <button
                                    className="card-menu-item danger"
                                    aria-label={`Pindahkan ${d.title} dari Arsip ke Sampah`}
                                    onClick={() => setDeleteConfirmTarget(d)}
                                  >
                                    <Trash2 size={15} aria-hidden="true" /> Pindahkan ke Sampah
                                  </button>
                                </>
                              ) : null
                            ) : !readOnly ? (
                              <>
                                <button
                                  className="card-menu-item"
                                  aria-label={pinnedSet.has(d.mapId) ? `Lepas pin ${d.title}` : `Sematkan ${d.title} di bagian atas`}
                                  disabled={pendingAction === `${d.mapId}:pin`}
                                  onClick={() => void runMapAction(`${d.mapId}:pin`, () => onTogglePin(d.mapId))}
                                >
                                  {pinnedSet.has(d.mapId) ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
                                  {pinnedSet.has(d.mapId) ? 'Lepas sematan' : 'Sematkan di atas'}
                                </button>
                                <button
                                  className="card-menu-item"
                                  onClick={() => {
                                    setRenameTarget(d);
                                    setRenameValue(d.title);
                                  }}
                                >
                                  <Pencil size={15} aria-hidden="true" /> Ubah nama
                                </button>
                                <button
                                  className="card-menu-item"
                                  disabled={pendingAction === `${d.mapId}:duplicate`}
                                  onClick={() => void runMapAction(`${d.mapId}:duplicate`, () => onDuplicate(d.mapId))}
                                >
                                  <Copy size={15} aria-hidden="true" /> Duplikasi
                                </button>
                                <button
                                  className="card-menu-item"
                                  aria-label={`Arsipkan ${d.title}`}
                                  disabled={pendingAction === `${d.mapId}:archive`}
                                  onClick={() => void runMapAction(`${d.mapId}:archive`, () => onArchive(d.mapId))}
                                >
                                  <Archive size={15} aria-hidden="true" /> Arsipkan
                                </button>
                                <button className="card-menu-item danger" onClick={() => setDeleteConfirmTarget(d)}>
                                  <Trash2 size={15} aria-hidden="true" /> Pindahkan ke Sampah
                                </button>
                              </>
                            ) : null}
                          </div>
                        </details>
                      ) : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-icon">
                {search ? <Search size={22} aria-hidden="true" /> : activeTab === 'trash' ? <Trash2 size={22} aria-hidden="true" /> : activeTab === 'archive' ? <Archive size={22} aria-hidden="true" /> : <FilePlus2 size={22} aria-hidden="true" />}
              </div>
              <div className="empty-badge">
                {search ? 'Tidak ada hasil pencarian' : activeTab === 'trash' ? 'Sampah kosong' : activeTab === 'archive' ? 'Arsip kosong' : 'Mulai workspace'}
              </div>
              <h3>
                {search ? 'Peta tidak ditemukan' : activeTab === 'trash' ? 'Belum ada peta di Sampah' : activeTab === 'archive' ? 'Belum ada peta di Arsip' : 'Belum ada peta'}
              </h3>
              <p>
                {search
                  ? `Tidak ada peta yang cocok dengan kata kunci "${search}".`
                  : activeTab === 'trash'
                  ? 'Tempat sampah kosong.'
                  : activeTab === 'archive'
                  ? 'Belum ada peta yang diarsipkan.'
                  : 'Belum ada peta. Buat peta kosong atau pilih kerangka yang sesuai.'}
              </p>
              {search && (
                <button className="btn" onClick={() => setSearch('')}>
                  Reset Pencarian
                </button>
              )}
              {!search && activeTab === 'all' && docs.length === 0 && (
                <div className="intro-panel">
                  <div className="intro-panel-title">
                    <CheckCircle2 size={16} />
                    <span>Mulai 3 langkah</span>
                  </div>

                  <ol className="intro-panel-list">
                    {QUICK_START_STEPS.map((step) => (
                      <li key={step.title} className="intro-panel-step">
                        <span>{step.icon}</span>
                        <div>
                          <strong>{step.title}</strong>
                          <p>{step.text}</p>
                        </div>
                      </li>
                    ))}
                  </ol>

                  <button
                    className="btn"
                    onClick={() => {
                      setPreferredTemplateName(null);
                      setSelectedTheme('minimal');
                      setIsTemplateMenuOpen(true);
                    }}
                    title="Buka daftar template"
                  >
                    Lihat pilihan template
                  </button>
                </div>
              )}
              {activeTab !== 'trash' && !readOnly && (
                <>
                  <button className="btn primary" onClick={createBlankDocument}>
                    {search ? 'Buat peta kosong' : 'Buat peta pertama'}
                  </button>

                  {!search && (
                    <div className="quick-start">
                      <p>Atau mulai cepat dengan template:</p>
                      <div className="quick-start-actions">
                        {QUICK_START_TEMPLATES.map((templateName) => {
                          const def = TEMPLATE_DEFINITIONS[templateName]!;
                          return (
                            <button
                              key={templateName}
                              className="btn"
                              onClick={() => {
                                setPreferredTemplateName(templateName);
                                setSelectedTheme('minimal');
                                setIsTemplateMenuOpen(true);
                              }}
                              title={def.description}
                            >
                              <Zap size={14} aria-hidden="true" /> {templateLabel(templateName)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </ContentLandmark>
      </div>
    </>
  );

  return (
    <>
      {embedded ? (
        <div className="library-embedded-root">
          {libraryWorkspace}
        </div>
      ) : (
        <div className="app-shell">
          {libraryWorkspace}
        </div>
      )}
      {importDialog ? (
        <ImportPreviewDialog
          state={importDialog}
          onClose={closeImportDialog}
          onPickAnother={openImportPicker}
          onConfirm={confirmFileImport}
        />
      ) : null}

      {isTemplateMenuOpen ? (
        <DialogShell
          title="Rencanakan workflow baru"
          className="template-gallery-dialog"
          descriptionId="template-gallery-description"
          closeLabel="Tutup pilihan template"
          onClose={() => setIsTemplateMenuOpen(false)}
          footer={(
            <>
              <button className="btn" onClick={() => setIsTemplateMenuOpen(false)}>Batal</button>
              <button className="btn primary" disabled={Boolean(pendingAction)} onClick={createBlankDocument}>Mulai tanpa template</button>
            </>
          )}
        >
          <div className="modal-body template-gallery-body">
            <p id="template-gallery-description" className="modal-description">
              Template gaya mengatur bentuk node dan garis hierarki. Tema warna dipilih terpisah. Isi contoh dapat diubah setelah peta dibuka.
            </p>
            <section className="workflow-planner-section" aria-labelledby="workflow-recipe-heading">
              <div className="workflow-planner-heading">
                <div>
                  <p className="eyebrow">LANGKAH 1</p>
                  <h3 id="workflow-recipe-heading">Pilih bentuk dan garis</h3>
                </div>
                <span className="workflow-planner-step">{VISUAL_RECIPES.find((recipe) => recipe.id === selectedRecipe)?.label ?? 'Gaya bawaan tema'}</span>
              </div>
              <p className="modal-description">Opsional. Tanpa pilihan, gaya bawaan tema tetap digunakan.</p>
              <VisualRecipePicker value={selectedRecipe} onChange={setSelectedRecipe} theme={selectedTheme} label="Template gaya peta baru" disabled={Boolean(pendingAction)} autoFocus={!preferredTemplateName} />
              {selectedRecipe && <button type="button" className="btn soft" disabled={Boolean(pendingAction)} onClick={() => setSelectedRecipe(null)}>Gunakan gaya bawaan tema</button>}
            </section>
            <details className="workflow-planner-section workflow-theme-disclosure">
              <summary><strong>Tema warna</strong><span>{THEME_CATALOG.find((theme) => theme.id === selectedTheme)?.label}</span></summary>
              <ThemePicker value={selectedTheme} onChange={setSelectedTheme} label="Tema peta baru" disabled={Boolean(pendingAction)} />
            </details>
            <div className="workflow-planner-section-title"><span className="eyebrow">LANGKAH 2</span><strong>Pilih workflow awal</strong></div>
            <div className="template-gallery-grid">
              {Object.keys(TEMPLATE_DEFINITIONS)
                .filter((templateName) => templateName !== 'Blank Map')
                .map((templateName) => {
                  const definition = TEMPLATE_DEFINITIONS[templateName]!;
                  const previewDocument = themedTemplatePreviews[templateName]!;
                  return (
                    <article
                      className={`template-gallery-card ${preferredTemplateName === templateName ? 'preferred' : ''}`}
                      key={templateName}
                    >
                      <div className="template-gallery-preview" aria-hidden="true">
                        <MiniPreview doc={previewDocument} />
                      </div>
                      <div className="template-gallery-content">
                        <div>
                          <h4>{templateLabel(templateName)}</h4>
                          <p>{definition.description}</p>
                        </div>
                        <dl className="template-gallery-meta">
                          <div><dt>Tata letak</dt><dd>{layoutLabel(definition.layout)}</dd></div>
                          <div><dt>Isi awal</dt><dd>{previewDocument.nodes.length} node</dd></div>
                        </dl>
                        <button
                          className="btn primary"
                          disabled={Boolean(pendingAction)}
                          data-autofocus={(
                            preferredTemplateName
                              ? preferredTemplateName === templateName
                              : false
                          ) ? '' : undefined}
                          onClick={() => createDocumentFromTemplateQuick(templateName, selectedTheme)}
                        >
                          Gunakan {templateLabel(templateName)}
                        </button>
                      </div>
                    </article>
                  );
                })}
            </div>
          </div>
        </DialogShell>
      ) : null}

      {renameTarget && (
        <DialogShell
          title="Ubah nama peta"
          descriptionId="rename-map-description"
          closeLabel="Tutup ubah nama"
          onClose={() => setRenameTarget(null)}
          footer={(
            <>
              <button className="btn" onClick={() => setRenameTarget(null)}>Batal</button>
              <button
                className="btn primary"
                disabled={!renameValue.trim() || Boolean(pendingAction)}
                onClick={() => void handleSaveRename()}
              >
                {pendingAction === `rename:${renameTarget.mapId}` ? 'Menyimpan...' : 'Simpan perubahan'}
              </button>
            </>
          )}
        >
          <div className="modal-body">
            <p id="rename-map-description" className="modal-description">
              Nama ini akan dipakai di daftar peta dan bagian atas editor.
            </p>
            <div className="panel-group">
              <label htmlFor="rename-map-title">Judul baru</label>
              <input
                id="rename-map-title"
                className="form-select"
                value={renameValue}
                data-autofocus
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setRenameValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleSaveRename();
                }}
              />
            </div>
          </div>
        </DialogShell>
      )}

      {deleteConfirmTarget && (
        <DialogShell
          title="Pindahkan ke Sampah?"
          role="alertdialog"
          descriptionId="trash-map-description"
          closeLabel="Tutup konfirmasi"
          onClose={() => setDeleteConfirmTarget(null)}
          footer={(
            <>
              <button className="btn" data-autofocus onClick={() => setDeleteConfirmTarget(null)}>Batal</button>
              <button
                className="btn danger-btn"
                onClick={() => {
                  onDelete(deleteConfirmTarget.mapId);
                  setDeleteConfirmTarget(null);
                  onShowToast(`Peta "${deleteConfirmTarget.title}" dipindahkan ke Sampah`, 'info');
                }}
              >
                Pindahkan ke Sampah
              </button>
            </>
          )}
        >
          <div className="modal-body">
            <p id="trash-map-description" className="modal-description">
              Peta <strong>“{deleteConfirmTarget.title}”</strong> masih dapat dipulihkan dari Sampah.
            </p>
          </div>
        </DialogShell>
      )}

      {purgeTargets.length > 0 ? (
        <ConfirmDialog
          title={purgeTargets.length === trash.length ? 'Kosongkan Sampah?' : 'Hapus permanen?'}
          description={purgeTargets.length === 1
            ? `Peta “${purgeTargets[0]!.title}” akan dihapus permanen bersama riwayat dan tautan terkait. Tindakan ini tidak dapat dibatalkan.`
            : `${purgeTargets.length} peta akan dihapus permanen bersama riwayat dan tautan terkait. Tindakan ini tidak dapat dibatalkan.`}
          confirmLabel={purgeTargets.length === trash.length ? `Hapus semua ${purgeTargets.length} peta` : `Hapus ${purgeTargets.length} peta`}
          busyLabel={`Menghapus ${purgeTargets.length} peta…`}
          busy={purgeBusy}
          error={purgeError}
          onConfirm={() => void confirmPurge()}
          onClose={() => {
            setPurgeTargets([]);
            setPurgeError(null);
          }}
        />
      ) : null}
    </>
  );
}
