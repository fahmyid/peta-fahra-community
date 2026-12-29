import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MapDocument } from '@peta/document-schema';
import { can, type Role } from '@peta/permissions';
import { cloneDocument, createId, createUuid } from '@peta/document-schema';
import {
  loadDocuments,
  loadPendingSync,
  loadTrash,
  saveDocuments as writeDocumentsCache,
  savePendingSync,
  saveTrash as writeTrashCache,
  type PendingMapSync,
  type StorageWriteResult,
} from './lib/storage';
import {
  createMap,
  archiveMap,
  deleteMap,
  fetchArchivedMaps,
  fetchFavorites,
  fetchMaps,
  fetchPinnedMaps,
  fetchShareLinks,
  fetchSessions,
  fetchTrash,
  fetchMap,
  login,
  logout,
  revokeSession,
  restoreMap,
  restoreArchivedMap,
  purgeTrashMaps,
  revokeShareToken,
  setFavorite,
  setMapPinned,
  unsetFavorite,
  updateMap,
  fetchShareMap,
  createManagedUser,
  deleteManagedUser,
  listManagedUsers,
  updateManagedUser,
  type AuthUser,
  type ManagedUser,
  type SessionSummary,
  type ShareLinkSummary,
  getAuthMeWithErrorMessage,
  ApiRequestError,
  isApiConnectivityError,
  resolveShareUrl,
} from './lib/api';
import { Library } from './components/Library';
import { LoginPage } from './components/LoginPage';
import { PortfolioLanding } from './components/PortfolioLanding';
import { ShareModal } from './components/ShareModal';
import { ShareViewer } from './components/ShareViewer';
import { Editor } from './components/Editor';
import { MiniPreview } from './components/MiniPreview';
import { resolveToastTone, ToastContainer, type ToastMessage, type ToastTone } from './components/Toast';
import { ConfirmDialog } from './components/ConfirmDialog';
import { AppNavigationSidebar } from './components/AppNavigationSidebar';
import { McpAccessPanel } from './components/McpAccessPanel';
import { useAppearance } from './hooks/useAppearance';
import { buildAppMapPath, getAppMapId, getAppPathSegment, isValidAppMapPath, normalizePath, resolveAppTab } from './lib/appNavigation';
import { getAccessCapabilities } from './lib/permissionPresentation';
import { readLastOpenedMap, rememberLastOpenedMap } from './lib/recentMap';
import {
  ArrowRight,
  BadgeCheck,
  Clock3,
  Crown,
  FolderCog,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  MonitorSmartphone,
  Palette,
  Plus,
  SearchX,
  RefreshCw,
  ShieldCheck,
  Share2,
  Network,
  Star,
  Sun,
  Moon,
  Monitor,
  UserCircle2,
  UserPlus,
  Pencil,
  Trash2,
  Users,
} from 'lucide-react';

interface RouteState {
  pathname: string;
}

type ResourceState = 'idle' | 'loading' | 'ready' | 'stale' | 'error';

interface ResourceStatus {
  state: ResourceState;
  error: string | null;
}

type LocalPersistenceTarget = 'documents' | 'trash' | 'outbox';

function getReadableAuthError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function formatDate(value: string): string {
  try {
    return new Date(value).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return value;
  }
}

function formatTokenLink(token: string): string {
  return resolveShareUrl('', token);
}

function roleText(role: Role): string {
  return role === 'owner' ? 'Superadmin' : 'User';
}

function roleDescription(role: Role): string {
  return role === 'owner'
    ? 'Kelola peta, pengguna, sesi, dan pengaturan di workspace Anda.'
    : 'Kelola peta, lampiran, tautan berbagi, dan Sampah di workspace Anda.';
}

function areAuthUsersEquivalent(a: AuthUser | null, b: AuthUser | null): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }

  return (
    a.userId === b.userId &&
    a.sessionId === b.sessionId &&
    a.userRole === b.userRole &&
    a.email === b.email
  );
}

function TransitionScreen({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <main className="auth-shell">
      <section className="auth-card auth-loading-card">
        <p className="landing-kicker">WORKSPACE</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </section>
    </main>
  );
}

function SessionRecoveryScreen({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <main className="auth-shell">
      <section className="auth-card">
        <p className="landing-kicker">WORKSPACE</p>
        <h1>Gagal memuat sesi</h1>
        <p>Terjadi masalah saat menyiapkan sesi login dan data workspace Anda.</p>
        <p className="auth-error">{message}</p>
        <div className="auth-actions">
          <button className="btn" onClick={onRetry} disabled={retrying}>
            {retrying ? 'Memuat ulang...' : 'Coba Lagi'}
          </button>
        </div>
        <small>Jika berlanjut, periksa koneksi API pada 3200 dan pastikan service web berjalan.</small>
      </section>
    </main>
  );
}

function NotFoundScreen({
  title,
  message,
  onPrimaryAction,
  primaryLabel,
  onSecondaryAction,
  secondaryLabel,
}: {
  title: string;
  message: string;
  onPrimaryAction: () => void;
  primaryLabel: string;
  onSecondaryAction?: (() => void) | undefined;
  secondaryLabel?: string | undefined;
}) {
  return (
    <main className="landing-page not-found-page">
      <header className="landing-nav" aria-label="Navigasi utama">
        <a className="landing-brand" href="/" aria-label="Peta Community, halaman utama">
          <span className="landing-brand-mark" aria-hidden="true"><Network size={19} /></span>
          <span>Peta <b>Community</b></span>
        </a>

        <nav className="landing-nav-actions" aria-label="Aksi cepat">
          <a href="#not-found-routes">Rute valid</a>
          <button className="landing-nav-login" type="button" onClick={onPrimaryAction}>
            {primaryLabel}
          </button>
        </nav>
      </header>

      <section className="landing-hero not-found-hero" aria-labelledby="not-found-title">
        <div className="landing-hero-copy">
          <p className="landing-eyebrow">Halaman tidak tersedia</p>
          <h1 id="not-found-title">{title}</h1>
          <p className="landing-description">{message}</p>

          <div className="landing-actions">
            <button className="landing-primary-action" type="button" onClick={onPrimaryAction}>
              {primaryLabel}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
            {onSecondaryAction && secondaryLabel ? (
              <button className="hero-link" type="button" onClick={onSecondaryAction}>
                {secondaryLabel}
              </button>
            ) : null}
          </div>

          <div className="landing-commitments" aria-label="Status halaman">
            <span>Tautan salah</span>
            <span>Tidak membuat peta baru</span>
            <span>Gunakan navigasi di atas untuk melanjutkan</span>
          </div>
        </div>

        <div className="landing-product-frame" aria-label="Panduan rute yang valid">
          <div className="landing-product-bar">
            <div className="landing-product-identity">
              <span className="landing-product-logo" aria-hidden="true"><SearchX size={15} /></span>
              <span>Rute tidak ditemukan</span>
            </div>
            <span className="landing-product-mode">Bantuan</span>
          </div>

          <div className="landing-map-preview" id="not-found-routes" aria-hidden="true">
            <svg className="landing-map-lines" viewBox="0 0 680 390" preserveAspectRatio="none">
              <path d="M325 193 C260 193 260 108 192 108" />
              <path d="M455 193 C520 193 520 108 588 108" />
              <path d="M325 193 C260 193 260 284 192 284" />
              <path d="M455 193 C520 193 520 284 588 284" />
            </svg>
            <span className="landing-map-node node-root">404</span>
            <span className="landing-map-node node-left-top">Beranda</span>
            <span className="landing-map-node node-right-top">Masuk</span>
            <span className="landing-map-node node-left-bottom">Dashboard</span>
            <span className="landing-map-node node-right-bottom">Share</span>
          </div>

          <div className="landing-product-footer">
            <span>Beranda</span>
            <span>Login</span>
            <span>Dashboard</span>
          </div>
        </div>
      </section>
    </main>
  );
}

export function App() {
  const { mode: appearanceMode, effectiveMode, setMode: setAppearanceMode } = useAppearance();
  const [docs, setDocs] = useState<MapDocument[]>([]);
  const [archivedDocs, setArchivedDocs] = useState<MapDocument[]>([]);
  const [trash, setTrash] = useState<MapDocument[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [nodeNavigation, setNodeNavigation] = useState<{ mapId: string; nodeId: string; requestId: number } | null>(null);
  const [lastOpenedMapId, setLastOpenedMapId] = useState<string | null>(null);
  const nodeNavigationSequenceRef = useRef(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [serverReady, setServerReady] = useState<boolean | null>(null);
  const [mapSyncById, setMapSyncById] = useState<Record<string, {
    state: 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'error';
    error: string | null;
    conflict: boolean;
  }>>({});
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [localPersistenceFailures, setLocalPersistenceFailures] = useState<Partial<Record<LocalPersistenceTarget, string>>>({});
  const [workspaceStatus, setWorkspaceStatus] = useState<ResourceStatus>({ state: 'idle', error: null });
  const [favoritesStatus, setFavoritesStatus] = useState<ResourceStatus>({ state: 'idle', error: null });
  const [shareStatus, setShareStatus] = useState<ResourceStatus>({ state: 'idle', error: null });
  const [sessionsStatus, setSessionsStatus] = useState<ResourceStatus>({ state: 'idle', error: null });

  const [route, setRoute] = useState<RouteState>({ pathname: normalizePath(window.location.pathname) });
  const [routeLoading, setRouteLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionLoadError, setSessionLoadError] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [favoriteBusyMapIds, setFavoriteBusyMapIds] = useState<Set<string>>(() => new Set());
  const [pinnedMapIds, setPinnedMapIds] = useState<string[]>([]);
  const [shareLinks, setShareLinks] = useState<ShareLinkSummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [createUserBusy, setCreateUserBusy] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserBusy, setEditUserBusy] = useState(false);
  const [editUserError, setEditUserError] = useState<string | null>(null);
  const [deletingUser, setDeletingUser] = useState<ManagedUser | null>(null);
  const [deleteUserBusy, setDeleteUserBusy] = useState(false);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [selectedShareMap, setSelectedShareMap] = useState('');
  const [shareDialogMapId, setShareDialogMapId] = useState<string | null>(null);
  const [mapRouteState, setMapRouteState] = useState<{
    mapId: string | null;
    status: 'idle' | 'loading' | 'missing' | 'denied' | 'error' | 'ready';
  }>({ mapId: null, status: 'idle' });
  const [mapRouteRetry, setMapRouteRetry] = useState(0);
  const activeUserRef = useRef<AuthUser | null>(null);
  const favoritesRef = useRef<string[]>([]);
  const shareLinksRef = useRef<ShareLinkSummary[]>([]);
  const shareRefreshRef = useRef(0);
  const sessionsRef = useRef<SessionSummary[]>([]);
  const cacheScopeRef = useRef<string | null>(null);
  const cacheHydratedRef = useRef(false);
  const cacheGenerationRef = useRef(0);
  const syncTimerRef = useRef<Map<string, number>>(new Map());
  const syncRevisionRef = useRef(0);
  const pendingSyncRef = useRef<Map<string, PendingMapSync>>(new Map());
  const verifiedDocumentBasesRef = useRef<Set<string>>(new Set());
  const syncInFlightRef = useRef<Set<string>>(new Set());
  const latestMapRevisionRef = useRef<Record<string, number>>({});
  const latestQueuedRevisionRef = useRef<Record<string, number>>({});
  const activeMapIdRef = useRef<string | null>(null);
  const lastOpenedMapRef = useRef<string | null>(null);

  const navPath = useMemo(() => normalizePath(route.pathname), [route.pathname]);
  const shareMatch = navPath.match(/^\/share\/([^/?#]+)$/);
  const isShareRoute = Boolean(shareMatch);
  const shareToken = shareMatch?.[1] ?? null;
  const isLoginRoute = navPath === '/login';
  const isRootRoute = navPath === '/';
  const isAppRoute =
    navPath === '/app' || navPath === '/app/' || navPath.startsWith('/app/');
  const appPathSegment = isAppRoute ? getAppPathSegment(navPath) : '';
  const isAppTabRoute = isAppRoute && (appPathSegment === '' || ['dashboard', 'favorites', 'share', 'user', 'setting'].includes(appPathSegment));
  const isAppMapRoute = isAppRoute && isValidAppMapPath(navPath);
  const isUnknownRoute = !isShareRoute && !isLoginRoute && !isRootRoute && (!isAppRoute || (!isAppTabRoute && !isAppMapRoute));
  const appDocIdFromPath = isAppMapRoute ? getAppMapId(navPath) : null;

  const activeTab = resolveAppTab(navPath);

  const canRead = user ? can(user.userRole, 'map:read') : false;
  const canWrite = user ? can(user.userRole, 'map:write') : false;
  const canShare = user ? can(user.userRole, 'share:write') : false;
  const canSettings = user ? can(user.userRole, 'settings:write') : false;
  const canPurge = user ? can(user.userRole, 'purge:write') : false;
  const isSuperadmin = user ? user.userRole === 'owner' : false;
  const showToast = (text: string, requestedTone?: ToastTone) => {
    const tone = resolveToastTone(text, requestedTone);
    const id = createId('toast');
    setToasts((prev) => [...prev, { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, tone === 'error' ? 5000 : 3200);
  };

  const acknowledgeLocalWrite = useCallback((target: LocalPersistenceTarget, result: StorageWriteResult) => {
    setLocalPersistenceFailures((previous) => {
      const reason = result.ok ? undefined : result.reason;
      if (previous[target] === reason) return previous;
      const next = { ...previous };
      if (reason) next[target] = reason;
      else delete next[target];
      return next;
    });
    return result;
  }, []);

  const saveDocuments = useCallback((documents: MapDocument[], scope = cacheScopeRef.current) => {
    return acknowledgeLocalWrite('documents', writeDocumentsCache(documents, scope));
  }, [acknowledgeLocalWrite]);

  const saveTrash = useCallback((documents: MapDocument[], scope = cacheScopeRef.current) => {
    return acknowledgeLocalWrite('trash', writeTrashCache(documents, scope));
  }, [acknowledgeLocalWrite]);

  const persistPendingSync = useCallback(() => {
    return acknowledgeLocalWrite('outbox', savePendingSync([...pendingSyncRef.current.values()], cacheScopeRef.current));
  }, [acknowledgeLocalWrite]);

  const localMirrorFailed = Boolean(localPersistenceFailures.documents || localPersistenceFailures.trash);
  const localPersistenceError = localPersistenceFailures.outbox || (localMirrorFailed && pendingSyncRef.current.size > 0)
    ? 'Perubahan terbaru belum dapat disimpan di perangkat ini. Jangan tutup halaman. Unduh draft atau coba simpan lokal lagi.'
    : null;
  const recoveryEntry = [...pendingSyncRef.current.values()].find((entry) => entry.status === 'conflict' && !syncInFlightRef.current.has(entry.doc.mapId));
  const syncRecoveryMessage = recoveryEntry
    ? recoveryEntry.operation === 'create' ? 'Pengiriman peta belum dapat dipastikan. Periksa daftar peta sebelum membuat salinan.' : mapSyncById[recoveryEntry.doc.mapId]?.error ?? 'Draft belum tersinkron. Buka peta untuk menyelesaikan perbedaan dengan server.'
    : null;

  const hydrateLocalCache = useCallback((scope: string | null) => {
    cacheGenerationRef.current += 1;
    for (const timer of syncTimerRef.current.values()) window.clearTimeout(timer);
    syncTimerRef.current.clear();
    syncInFlightRef.current.clear();
    latestMapRevisionRef.current = {};
    setLocalPersistenceFailures({});
    setNodeNavigation(null);
    cacheScopeRef.current = scope;
    const loadedDocs = loadDocuments(scope, { seed: !scope });
    const cachedTrash = loadTrash(scope);
    const loadedPending = loadPendingSync(scope);
    const localCreateIds = new Map(loadedPending.filter((entry) => entry.operation === 'create').map((entry) => [entry.doc.mapId, getAppMapId(buildAppMapPath(entry.doc.mapId)) ?? entry.doc.mapId]));
    const cachedDocs = loadedDocs.map((document) => localCreateIds.has(document.mapId) ? { ...document, mapId: localCreateIds.get(document.mapId)! } : document);
    const pending = loadedPending.map((entry) => localCreateIds.has(entry.doc.mapId) ? { ...entry, doc: { ...entry.doc, mapId: localCreateIds.get(entry.doc.mapId)! } } : entry);
    const rememberedMap = scope ? readLastOpenedMap(scope) : null;
    lastOpenedMapRef.current = rememberedMap ? localCreateIds.get(rememberedMap) ?? rememberedMap : null;
    setLastOpenedMapId(lastOpenedMapRef.current);
    pendingSyncRef.current = new Map(pending.map((entry) => [entry.doc.mapId, entry]));
    verifiedDocumentBasesRef.current = new Set(pending.filter((entry) => entry.operation === 'create' || entry.writerCapability === 'visual-metadata-v3').map((entry) => entry.doc.mapId));
    acknowledgeLocalWrite('outbox', savePendingSync(pending, scope));
    for (const mapId of Object.keys(latestQueuedRevisionRef.current)) {
      delete latestQueuedRevisionRef.current[mapId];
    }
    for (const entry of pending) {
      syncRevisionRef.current = Math.max(syncRevisionRef.current, entry.revision);
      latestQueuedRevisionRef.current[entry.doc.mapId] = entry.revision;
    }
    cacheHydratedRef.current = true;
    setCacheHydrated(true);
    setMapSyncById(Object.fromEntries(pending.map((entry) => [
      entry.doc.mapId,
      entry.status === 'conflict'
        ? {
          state: 'error' as const,
          error: entry.operation === 'create' ? 'Pengiriman peta belum dapat dipastikan. Periksa daftar peta sebelum membuat salinan.' : entry.writerCapability === 'visual-metadata-v3' ? 'Versi server berubah di sesi lain. Draft belum tersinkron ke server.' : 'Asal draft belum terverifikasi. Simpan sebagai salinan atau muat versi server.',
          conflict: true,
        }
        : {
          state: 'dirty' as const,
          error: null,
          conflict: false,
        },
    ])));
    const pendingById = new Map(pending.map((entry) => [entry.doc.mapId, entry.doc]));
    const cachedIds = new Set(cachedDocs.map((document) => document.mapId));
    setDocs([
      ...pending.filter((entry) => !cachedIds.has(entry.doc.mapId)).map((entry) => entry.doc),
      ...cachedDocs.map((document) => pendingById.get(document.mapId) ?? document),
    ]);
    setTrash(cachedTrash);
  }, [acknowledgeLocalWrite]);

  const setMapSyncStatus = useCallback((
    mapId: string,
    state: 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'error',
    error: string | null = null,
    conflict = false,
  ) => {
    setMapSyncById((previous) => ({ ...previous, [mapId]: { state, error, conflict } }));
  }, []);

  useEffect(() => {
    for (const document of [...docs, ...archivedDocs, ...trash]) {
      if (Number.isSafeInteger(document.documentRevision)) {
        latestMapRevisionRef.current[document.mapId] = document.documentRevision!;
      }
    }
  }, [docs, archivedDocs, trash]);

  useEffect(() => {
    favoritesRef.current = favorites;
  }, [favorites]);

  useEffect(() => {
    shareLinksRef.current = shareLinks;
  }, [shareLinks]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const flushMapSync = useCallback(async (targetMapId?: string) => {
    const generation = cacheGenerationRef.current;
    const scope = cacheScopeRef.current;
    const mapIds = targetMapId ? [targetMapId] : [...pendingSyncRef.current.keys()];
    await Promise.all(mapIds.map(async (mapId) => {
      if (syncInFlightRef.current.has(mapId)) return;
      const pending = pendingSyncRef.current.get(mapId);
      if (!pending) return;
      if (pending.status === 'conflict' || (pending.operation !== 'create' && pending.writerCapability !== 'visual-metadata-v3')) {
        pendingSyncRef.current.set(mapId, { ...pending, status: 'conflict' });
        persistPendingSync();
        setMapSyncStatus(
          mapId,
          'error',
          pending.operation === 'create' ? 'Pengiriman peta belum dapat dipastikan. Periksa daftar peta sebelum membuat salinan.' : pending.writerCapability === 'visual-metadata-v3' ? 'Versi server berubah di sesi lain. Draft belum tersinkron ke server.' : 'Asal draft belum terverifikasi. Simpan sebagai salinan atau muat versi server.',
          true,
        );
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setMapSyncStatus(mapId, 'offline');
        return;
      }
      if (pending.operation === 'create') {
        pendingSyncRef.current.set(mapId, { ...pending, status: 'conflict', uncertainCreate: true });
        if (!persistPendingSync().ok) {
          pendingSyncRef.current.set(mapId, pending);
          setMapSyncStatus(mapId, 'error', 'Peta belum dikirim karena draft belum dapat disimpan di perangkat.');
          return;
        }
      }
      syncInFlightRef.current.add(mapId);
      setMapSyncStatus(mapId, 'saving');
      let hasNewerQueuedRevision = false;
      try {
        const response = pending.operation === 'create'
          ? await createMap({ title: pending.doc.title, layout: pending.doc.layout, document: pending.doc })
          : await updateMap(pending.doc, pending.writerCapability === 'visual-metadata-v3' ? { writerCapability: pending.writerCapability } : {});
        if (generation !== cacheGenerationRef.current) return;
        verifiedDocumentBasesRef.current.add(response.map.mapId);
        if (Number.isSafeInteger(response.map.documentRevision)) {
          latestMapRevisionRef.current[response.map.mapId] = Math.max(
            latestMapRevisionRef.current[response.map.mapId] ?? 0,
            response.map.documentRevision!,
          );
        }
        setServerReady(true);
        const queued = pendingSyncRef.current.get(mapId);
        if (pending.operation === 'create') {
          if (activeMapIdRef.current === pending.doc.mapId && response.map.mapId !== pending.doc.mapId) {
            const nextPath = buildAppMapPath(response.map.mapId);
            window.history.replaceState({}, '', nextPath);
            setRoute({ pathname: nextPath });
            setActiveId(response.map.mapId);
          }
          if (scope && lastOpenedMapRef.current) {
            const rememberedMap = lastOpenedMapRef.current === pending.doc.mapId ? response.map.mapId : lastOpenedMapRef.current;
            lastOpenedMapRef.current = rememberedMap;
            rememberLastOpenedMap(scope, rememberedMap);
            setLastOpenedMapId(rememberedMap);
          }
        }
        if (queued?.revision === pending.revision && latestQueuedRevisionRef.current[mapId] === pending.revision) {
          pendingSyncRef.current.delete(mapId);
          persistPendingSync();
          setDocs((previous) => {
            if (generation !== cacheGenerationRef.current) return previous;
            const next = pending.operation === 'create'
              ? [response.map, ...previous.filter((document) => document.mapId !== pending.doc.mapId && document.mapId !== response.map.mapId)]
              : previous.map((document) => document.mapId === response.map.mapId ? response.map : document);
            saveDocuments(next, scope);
            return next;
          });
          setMapSyncStatus(response.map.mapId, 'saved');
        } else if (queued && Number.isSafeInteger(response.map.documentRevision)) {
          hasNewerQueuedRevision = queued.revision > pending.revision;
          const queuedMapId = pending.operation === 'create' ? response.map.mapId : mapId;
          const queuedOperation: 'create' | 'update' = pending.operation === 'create'
            ? 'update'
            : queued.operation ?? 'update';
          if (pending.operation === 'create') pendingSyncRef.current.delete(mapId);
          const rebased = {
            ...queued,
            status: queued.uncertainCreate ? 'queued' as const : queued.status ?? 'queued' as const,
            operation: queuedOperation,
            doc: {
              ...queued.doc,
              mapId: queuedMapId,
              ...(Number.isSafeInteger(response.map.documentRevision)
                ? { documentRevision: Math.max(queued.doc.documentRevision ?? 0, response.map.documentRevision!) }
                : {}),
            },
          };
          delete rebased.uncertainCreate;
          pendingSyncRef.current.set(queuedMapId, rebased);
          latestQueuedRevisionRef.current[queuedMapId] = queued.revision;
          persistPendingSync();
          if (pending.operation === 'create') {
            setDocs((previous) => {
              if (generation !== cacheGenerationRef.current) return previous;
              const next = [rebased.doc, ...previous.filter((document) => document.mapId !== pending.doc.mapId && document.mapId !== queuedMapId)];
              saveDocuments(next, scope);
              return next;
            });
          }
        }
      } catch (error) {
        if (generation !== cacheGenerationRef.current) return;
        const revisionConflict = error instanceof ApiRequestError && (error.status === 409 || error.code === 'DOCUMENT_CLIENT_RELOAD_REQUIRED');
        const uncertainCreate = pending.operation === 'create';
        const connectivityFailure = isApiConnectivityError(error)
          || (typeof navigator !== 'undefined' && !navigator.onLine);
        setServerReady(connectivityFailure ? false : true);
        const durablePending: PendingMapSync = {
          ...pending,
          status: uncertainCreate || revisionConflict ? 'conflict' : pending.status ?? 'queued',
          ...(uncertainCreate ? { uncertainCreate: true as const } : {}),
        };
        if (!pendingSyncRef.current.has(mapId) || pendingSyncRef.current.get(mapId)!.revision <= pending.revision) {
          pendingSyncRef.current.set(mapId, durablePending);
          persistPendingSync();
        }
        if ((revisionConflict || uncertainCreate) && pendingSyncRef.current.has(mapId)) {
          const latest = pendingSyncRef.current.get(mapId)!;
          pendingSyncRef.current.set(mapId, { ...latest, status: 'conflict', ...(uncertainCreate ? { uncertainCreate: true } : {}) });
          persistPendingSync();
        }
        hasNewerQueuedRevision = !revisionConflict && !uncertainCreate && Boolean(
          pendingSyncRef.current.get(mapId)
          && pendingSyncRef.current.get(mapId)!.revision > pending.revision,
        );
        setMapSyncStatus(
          mapId,
          connectivityFailure ? 'offline' : 'error',
          uncertainCreate ? 'Pengiriman peta belum dapat dipastikan. Periksa daftar peta sebelum membuat salinan.' : revisionConflict
            ? 'Versi server berubah di sesi lain. Draft belum tersinkron ke server.'
            : error instanceof Error ? error.message : 'Server tidak merespons',
          revisionConflict || uncertainCreate,
        );
      } finally {
        if (generation === cacheGenerationRef.current) syncInFlightRef.current.delete(mapId);
        if (generation === cacheGenerationRef.current && hasNewerQueuedRevision) {
          void flushMapSync();
        }
      }
    }));
  }, [persistPendingSync, saveDocuments, setMapSyncStatus]);

  const syncMapToServer = useCallback((doc: MapDocument, operation: 'create' | 'update' = 'update') => {
    if (operation === 'create') verifiedDocumentBasesRef.current.add(doc.mapId);
    const revision = ++syncRevisionRef.current;
    const latestRevision = latestMapRevisionRef.current[doc.mapId];
    const existing = pendingSyncRef.current.get(doc.mapId);
    const syncDoc =
      operation === 'update'
      && typeof latestRevision === 'number'
      && Number.isSafeInteger(latestRevision)
      && (doc.documentRevision ?? 0) < latestRevision
        ? { ...doc, documentRevision: latestRevision }
        : doc;
    const trustedWriter = operation === 'create' || existing?.operation === 'create' || existing?.writerCapability === 'visual-metadata-v3' || verifiedDocumentBasesRef.current.has(doc.mapId);
    const creatingInFlight = existing?.uncertainCreate && syncInFlightRef.current.has(doc.mapId);
    if (operation === 'update' && ((existing?.status === 'conflict' && !creatingInFlight) || !trustedWriter)) {
      pendingSyncRef.current.set(doc.mapId, {
        ...existing,
        doc: syncDoc,
        revision,
        queuedAt: new Date().toISOString(),
        status: 'conflict',
        operation: existing?.operation === 'create' ? 'create' : 'update',
      });
      latestQueuedRevisionRef.current[doc.mapId] = revision;
      persistPendingSync();
      setMapSyncStatus(
        doc.mapId,
        'error',
        existing?.operation === 'create' ? 'Pengiriman peta belum dapat dipastikan. Periksa daftar peta sebelum membuat salinan.' : existing?.writerCapability === 'visual-metadata-v3' ? 'Versi server berubah di sesi lain. Draft belum tersinkron ke server.' : 'Asal draft belum terverifikasi. Simpan sebagai salinan atau muat versi server.',
        true,
      );
      return;
    }
    pendingSyncRef.current.set(doc.mapId, {
      doc: syncDoc,
      revision,
      queuedAt: new Date().toISOString(),
      operation: existing?.operation === 'create' ? 'create' : operation,
      status: existing?.uncertainCreate ? 'conflict' : 'queued',
      ...(existing?.uncertainCreate ? { uncertainCreate: true } : {}),
      writerCapability: 'visual-metadata-v3',
    });
    latestQueuedRevisionRef.current[doc.mapId] = revision;
    persistPendingSync();
    setMapSyncStatus(doc.mapId, 'dirty');
    const existingTimer = syncTimerRef.current.get(doc.mapId);
    if (existingTimer !== undefined) window.clearTimeout(existingTimer);
    const timer = window.setTimeout(() => {
      syncTimerRef.current.delete(doc.mapId);
      void flushMapSync(doc.mapId);
    }, 550);
    syncTimerRef.current.set(doc.mapId, timer);
  }, [flushMapSync, persistPendingSync, setMapSyncStatus]);

  const loadServerVersion = useCallback(async (mapId: string) => {
    const generation = cacheGenerationRef.current;
    try {
      const remote = await fetchMap(mapId);
      if (generation !== cacheGenerationRef.current) return false;
      verifiedDocumentBasesRef.current.add(mapId);
      const timer = syncTimerRef.current.get(mapId);
      if (timer !== undefined) window.clearTimeout(timer);
      syncTimerRef.current.delete(mapId);
      pendingSyncRef.current.delete(mapId);
      latestQueuedRevisionRef.current[mapId] = 0;
      persistPendingSync();
      setDocs((previous) => {
        const next = previous.map((document) => document.mapId === mapId ? remote : document);
        saveDocuments(next, cacheScopeRef.current);
        return next;
      });
      latestMapRevisionRef.current[mapId] = remote.documentRevision ?? latestMapRevisionRef.current[mapId] ?? 0;
      setMapSyncStatus(mapId, 'saved');
      setServerReady(true);
      showToast('Versi server dimuat. Draft konflik dilepas.', 'info');
      return true;
    } catch {
      if (generation !== cacheGenerationRef.current) return false;
      showToast('Versi server belum dapat dimuat. Draft masih terbuka; unduh sebelum menutup halaman.', 'error');
      return false;
    }
  }, [persistPendingSync, saveDocuments, setMapSyncStatus]);

  const saveConflictAsCopy = useCallback((mapId: string) => {
    const existingConflict = pendingSyncRef.current.get(mapId);
    const conflicted = existingConflict?.doc ?? docs.find((document) => document.mapId === mapId);
    if (!conflicted) return;
    const copy = cloneDocument(conflicted);
    copy.mapId = createUuid();
    copy.title = `${conflicted.title} (Salinan konflik)`;
    delete copy.documentRevision;
    copy.updatedAt = new Date().toISOString();
    const conflictEntry: PendingMapSync = existingConflict ?? {
      doc: conflicted,
      revision: ++syncRevisionRef.current,
      queuedAt: new Date().toISOString(),
      operation: 'update',
    };
    pendingSyncRef.current.set(mapId, {
      ...conflictEntry,
      doc: conflicted,
      status: 'conflict',
      operation: existingConflict?.operation === 'create' ? 'create' : 'update',
    });
    latestQueuedRevisionRef.current[mapId] = conflictEntry.revision;
    persistPendingSync();
    setDocs((previous) => {
      const next = [copy, ...previous.filter((document) => document.mapId !== copy.mapId)];
      saveDocuments(next, cacheScopeRef.current);
      return next;
    });
    setMapSyncStatus(
      mapId,
      'error',
      'Salinan ditambahkan. Versi asli belum tersinkron ke server.',
      true,
    );
    syncMapToServer(copy, 'create');
    showToast('Draft konflik ditambahkan sebagai salinan baru. Periksa status penyimpanannya.', 'info');
  }, [docs, persistPendingSync, saveDocuments, setMapSyncStatus, syncMapToServer]);

  const retryMapSync = useCallback((mapId?: string) => {
    const targetMapIds = mapId ? [mapId] : [...pendingSyncRef.current.keys()];
    for (const targetMapId of targetMapIds) {
      const timer = syncTimerRef.current.get(targetMapId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        syncTimerRef.current.delete(targetMapId);
      }
    }
    void flushMapSync(mapId);
  }, [flushMapSync]);

  useEffect(() => () => {
    cacheGenerationRef.current += 1;
    for (const timer of syncTimerRef.current.values()) window.clearTimeout(timer);
    syncInFlightRef.current.clear();
  }, []);

  useEffect(() => {
    const onOnline = () => {
      setServerReady(true);
      retryMapSync();
    };
    const onOffline = () => setServerReady(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [retryMapSync]);

  const refreshFavorites = useCallback(async (): Promise<boolean> => {
    const activeUser = activeUserRef.current;
    if (!activeUser) {
      setFavorites([]);
      setFavoriteBusyMapIds(new Set());
      setFavoritesStatus({ state: 'ready', error: null });
      return true;
    }

    setFavoritesStatus({ state: 'loading', error: null });
    try {
      const payload = await fetchFavorites();
      setFavorites(payload.favorites);
      setFavoritesStatus({ state: 'ready', error: null });
      return true;
    } catch (error) {
      setFavoritesStatus({
        state: favoritesRef.current.length > 0 ? 'stale' : 'error',
        error: getReadableAuthError(error, 'Favorit belum dapat dimuat.'),
      });
      return false;
    }
  }, []);

  const refreshShareLinks = useCallback(async (): Promise<boolean> => {
    const activeUser = activeUserRef.current;
    const requestId = ++shareRefreshRef.current;
    const isLatest = () => shareRefreshRef.current === requestId && activeUserRef.current?.userId === activeUser?.userId;
    const activeCanShare = activeUser ? can(activeUser.userRole, 'share:write') : false;
    if (!activeUser || !activeCanShare) {
      setShareLinks([]);
      setShareStatus({ state: 'ready', error: null });
      return true;
    }

    setShareStatus({ state: 'loading', error: null });
    try {
      const payload = await fetchShareLinks();
      if (!isLatest()) return false;
      setShareLinks(payload.links);
      setShareStatus({ state: 'ready', error: null });
      return true;
    } catch (error) {
      if (!isLatest()) return false;
      setShareStatus({
        state: shareLinksRef.current.length > 0 ? 'stale' : 'error',
        error: getReadableAuthError(error, 'Data tautan belum dapat dimuat.'),
      });
      return false;
    }
  }, []);

  const refreshSessions = useCallback(async (): Promise<boolean> => {
    const activeUser = activeUserRef.current;
    if (!activeUser) {
      setSessions([]);
      setSessionsStatus({ state: 'ready', error: null });
      return true;
    }

    setSessionsStatus({ state: 'loading', error: null });
    try {
      const payload = await fetchSessions();
      setSessions(payload.sessions ?? []);
      setSessionsStatus({ state: 'ready', error: null });
      return true;
    } catch (error) {
      setSessionsStatus({
        state: sessionsRef.current.length > 0 ? 'stale' : 'error',
        error: getReadableAuthError(error, 'Data sesi belum dapat dimuat.'),
      });
      return false;
    }
  }, []);

  const refreshManagedUsers = useCallback(async (): Promise<boolean> => {
    const activeUser = activeUserRef.current;
    if (!activeUser || activeUser.userRole !== 'owner') {
      setManagedUsers([]);
      return true;
    }
    try {
      const payload = await listManagedUsers();
      setManagedUsers(payload.users ?? []);
      return true;
    } catch {
      setManagedUsers([]);
      return false;
    }
  }, []);

  const handleCreateUser = useCallback(async (): Promise<void> => {
    if (createUserBusy) return;
    setCreateUserError(null);
    if (!newUserName.trim() || !newUserEmail.trim() || newUserPassword.length < 8) {
      setCreateUserError('Nama, email, dan password minimal 8 karakter wajib diisi.');
      return;
    }
    setCreateUserBusy(true);
    try {
      const result = await createManagedUser({
        email: newUserEmail.trim(),
        displayName: newUserName.trim(),
        password: newUserPassword,
      });
      if (!result.ok) {
        setCreateUserError(result.error ?? 'Gagal menambahkan pengguna.');
        return;
      }
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      showToast(`Pengguna ${result.user?.displayName ?? 'baru'} ditambahkan.`, 'success');
      await refreshManagedUsers();
    } catch (error) {
      setCreateUserError(getReadableAuthError(error, 'Gagal menambahkan pengguna.'));
    } finally {
      setCreateUserBusy(false);
    }
  }, [createUserBusy, newUserEmail, newUserName, newUserPassword, refreshManagedUsers]);

  const beginEditUser = useCallback((target: ManagedUser) => {
    if (target.role === 'owner') return;
    setEditingUser(target);
    setEditUserName(target.displayName);
    setEditUserEmail(target.email);
    setEditUserPassword('');
    setEditUserError(null);
  }, []);

  const cancelEditUser = useCallback(() => {
    setEditingUser(null);
    setEditUserName('');
    setEditUserEmail('');
    setEditUserPassword('');
    setEditUserError(null);
    setEditUserBusy(false);
  }, []);

  const submitEditUser = useCallback(async (): Promise<void> => {
    if (!editingUser || editUserBusy) return;
    const trimmedName = editUserName.trim();
    const trimmedEmail = editUserEmail.trim();
    const password = editUserPassword;
    if (!trimmedName || !trimmedEmail) {
      setEditUserError('Nama dan email wajib diisi.');
      return;
    }
    if (password && password.length < 8) {
      setEditUserError('Password minimal 8 karakter.');
      return;
    }
    setEditUserBusy(true);
    setEditUserError(null);
    try {
      const result = await updateManagedUser(editingUser.userId, {
        displayName: trimmedName,
        email: trimmedEmail,
        ...(password ? { password } : {}),
      });
      if (!result.ok) {
        setEditUserError(result.error ?? 'Gagal memperbarui pengguna.');
        setEditUserBusy(false);
        return;
      }
      showToast(`Pengguna ${result.user?.displayName ?? trimmedName} diperbarui.`, 'success');
      cancelEditUser();
      await refreshManagedUsers();
    } catch (error) {
      setEditUserError(getReadableAuthError(error, 'Gagal memperbarui pengguna.'));
    } finally {
      setEditUserBusy(false);
    }
  }, [cancelEditUser, editUserBusy, editUserEmail, editUserName, editUserPassword, editingUser, refreshManagedUsers]);

  const beginDeleteUser = useCallback((target: ManagedUser) => {
    if (target.role === 'owner') return;
    setDeletingUser(target);
    setDeleteUserError(null);
  }, []);

  const cancelDeleteUser = useCallback(() => {
    setDeletingUser(null);
    setDeleteUserError(null);
    setDeleteUserBusy(false);
  }, []);

  const confirmDeleteUser = useCallback(async (): Promise<void> => {
    if (!deletingUser || deleteUserBusy) return;
    setDeleteUserBusy(true);
    setDeleteUserError(null);
    try {
      const result = await deleteManagedUser(deletingUser.userId);
      if (!result.ok) {
        setDeleteUserError(result.error ?? 'Gagal menghapus pengguna.');
        setDeleteUserBusy(false);
        return;
      }
      showToast(`Pengguna ${deletingUser.displayName} dihapus.`, 'success');
      cancelDeleteUser();
      await refreshManagedUsers();
    } catch (error) {
      setDeleteUserError(getReadableAuthError(error, 'Gagal menghapus pengguna.'));
    } finally {
      setDeleteUserBusy(false);
    }
  }, [cancelDeleteUser, deleteUserBusy, deletingUser, refreshManagedUsers]);

  const refreshWorkspaceData = useCallback(async (): Promise<boolean> => {
    const generation = cacheGenerationRef.current;
    setWorkspaceStatus({ state: 'loading', error: null });
    const [docsResult, archiveResult, trashResult, pinsResult] = await Promise.allSettled([
      fetchMaps(),
      fetchArchivedMaps(),
      fetchTrash(),
      fetchPinnedMaps(),
    ]);
    if (generation !== cacheGenerationRef.current) return false;
    const failures: string[] = [];

    if (docsResult.status === 'fulfilled') {
      for (const document of docsResult.value) {
        const pending = pendingSyncRef.current.get(document.mapId);
        if (!pending || pending.writerCapability === 'visual-metadata-v3') verifiedDocumentBasesRef.current.add(document.mapId);
      }
      const pendingDocs = [...pendingSyncRef.current.values()].map((entry) => entry.doc);
      const pendingById = new Map(pendingDocs.map((document) => [document.mapId, document]));
      const remoteIds = new Set(docsResult.value.map((document) => document.mapId));
      const mergedDocs = [
        ...pendingDocs.filter((document) => !remoteIds.has(document.mapId)),
        ...docsResult.value.map((document) => pendingById.get(document.mapId) ?? document),
      ];
      setDocs(mergedDocs);
      saveDocuments(mergedDocs, cacheScopeRef.current);
    } else {
      failures.push('peta aktif');
    }
    if (archiveResult.status === 'fulfilled') {
      setArchivedDocs(archiveResult.value);
    } else {
      failures.push('arsip');
    }
    if (trashResult.status === 'fulfilled') {
      setTrash(trashResult.value);
      saveTrash(trashResult.value, cacheScopeRef.current);
    } else {
      failures.push('sampah');
    }
    if (pinsResult.status === 'fulfilled') {
      setPinnedMapIds(pinsResult.value.pinnedMapIds);
    } else {
      failures.push('pin');
    }

    const error = failures.length > 0
      ? `Data ${failures.join(', ')} belum diperbarui. Data terakhir tetap ditampilkan.`
      : null;
    setWorkspaceStatus({
      state: failures.length === 0 ? 'ready' : docsResult.status === 'fulfilled' ? 'stale' : 'error',
      error,
    });
    setServerReady(docsResult.status === 'fulfilled');
    return failures.length === 0;
  }, [saveDocuments, saveTrash]);

  const refreshAll = useCallback(async (): Promise<{ ok: boolean; error: string | null }> => {
    const [workspaceOk, favoritesOk, shareOk, sessionsOk] = await Promise.all([
      refreshWorkspaceData(),
      refreshFavorites(),
      refreshShareLinks(),
      refreshSessions(),
    ]);

    const failed = [
      workspaceOk ? null : 'data peta, pin, arsip, dan sampah',
      favoritesOk ? null : 'data favorit',
      shareOk ? null : 'data share',
      sessionsOk ? null : 'data sesi',
    ].filter(Boolean);

    if (failed.length > 0) {
      return {
        ok: false,
        error: `Sebagian data belum diperbarui: ${failed.join(', ')}. Data terakhir tetap ditampilkan.`,
      };
    }

    return { ok: true, error: null };
  }, [refreshFavorites, refreshSessions, refreshShareLinks, refreshWorkspaceData]);

  const fetchAndVerifyAuth = useCallback(async () => {
    setRouteLoading(true);
    setSessionLoadError(null);
    try {
      const auth = await getAuthMeWithErrorMessage();
      if (auth.error) {
        throw new Error(auth.error);
      }
      const nextUser = auth.authenticated ? (auth.user ?? null) : null;
      if (auth.authenticated) {
        activeUserRef.current = nextUser;
        setUser((prev) => (areAuthUsersEquivalent(prev, nextUser) ? prev : nextUser));
        hydrateLocalCache(nextUser?.userId ?? null);
      } else {
        activeUserRef.current = null;
        setUser(null);
        hydrateLocalCache(null);
    }
    if (auth.authenticated) {
      // Auth is ready before secondary workspace resources finish. Render the
      // hydrated snapshot immediately and let each panel expose its own state.
      setRouteLoading(false);
      void refreshAll().then((workspaceResult) => {
        if (!workspaceResult.ok) {
          showToast(workspaceResult.error ?? 'Sebagian data workspace belum diperbarui.', 'info');
        }
      });
      void refreshManagedUsers();
      void flushMapSync();
    } else {
        setFavorites([]);
        setPinnedMapIds([]);
        setArchivedDocs([]);
        setShareLinks([]);
        setSessions([]);
      }
    } catch (error) {
      activeUserRef.current = null;
      setUser(null);
      setSessionLoadError(
        getReadableAuthError(
          error,
          'Gagal memverifikasi sesi. Periksa koneksi ke API lalu klik Coba Lagi.',
        ),
      );
      hydrateLocalCache(null);
      setFavorites([]);
      setPinnedMapIds([]);
      setArchivedDocs([]);
      setShareLinks([]);
      setShareDialogMapId(null);
      setSelectedShareMap('');
      setSessions([]);
      setRouteLoading(false);
    } finally {
      setRouteLoading(false);
    }
  }, [flushMapSync, hydrateLocalCache, refreshAll]);

  useEffect(() => {
    activeUserRef.current = user;
  }, [user]);

  useEffect(() => {
    const onPopState = () => {
      setRoute({ pathname: normalizePath(window.location.pathname) });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    if (isShareRoute) return;
    if (!cacheHydratedRef.current) return;
    saveDocuments(docs, cacheScopeRef.current);
    saveTrash(trash, cacheScopeRef.current);
  }, [cacheHydrated, docs, isShareRoute, saveDocuments, saveTrash, trash]);

  useEffect(() => {
    if (isShareRoute) {
      setSessionLoadError(null);
      setRouteLoading(false);
      return;
    }
    void fetchAndVerifyAuth();
  }, [fetchAndVerifyAuth, isShareRoute]);

  const navigate = useCallback((nextPath: string) => {
    const next = normalizePath(nextPath);
    window.history.pushState({}, '', next);
    setRoute({ pathname: next });
  }, []);

  useEffect(() => {
    if (routeLoading) {
      return;
    }

    if (isShareRoute) {
      return;
    }

    if (isUnknownRoute) {
      return;
    }

    if (user && (isLoginRoute || isRootRoute)) {
      navigate('/app/dashboard');
      return;
    }

    if (!user && isAppRoute && !isShareRoute) {
      navigate('/login');
    }
  }, [isShareRoute, isLoginRoute, isRootRoute, isAppRoute, isUnknownRoute, user, routeLoading, navigate]);

  const activeDoc = useMemo(() => {
    const mapId = appDocIdFromPath ?? activeId;
    if (!mapId) {
      return null;
    }
    return docs.find((d) => d.mapId === mapId) ?? null;
  }, [appDocIdFromPath, activeId, docs]);

  useEffect(() => {
    if (!user?.userId || !canRead || !cacheHydrated || !isAppMapRoute || !activeDoc || cacheScopeRef.current !== user.userId) return;
    lastOpenedMapRef.current = activeDoc.mapId;
    rememberLastOpenedMap(user.userId, activeDoc.mapId);
    setLastOpenedMapId(activeDoc.mapId);
  }, [activeDoc?.mapId, cacheHydrated, canRead, isAppMapRoute, user?.userId]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const sortedFavorites = useMemo(
    () => favorites.map((id) => docs.find((doc) => doc.mapId === id)).filter(Boolean) as MapDocument[],
    [favorites, docs],
  );

  const shareDocs = useMemo(
    () =>
      shareLinks
        .map((item) => ({
          item,
          doc: docs.find((d) => d.mapId === item.mapId),
        }))
        .filter((row) => Boolean(row.doc)),
    [shareLinks, docs],
  );
  const workspaceStats = useMemo(
    () => [
      { label: 'Total Peta', value: docs.length, hint: 'Dokumen aktif dalam workspace' },
      { label: 'Favorit', value: favorites.length, hint: 'Peta yang ditandai untuk akses cepat' },
      { label: 'Share Aktif', value: shareLinks.length, hint: 'Token publik yang masih berjalan' },
      { label: 'Arsip', value: archivedDocs.length, hint: 'Peta nonaktif yang tetap tersimpan' },
      { label: 'Sampah', value: trash.length, hint: canPurge ? 'Peta yang bisa dipulihkan atau dihapus permanen' : 'Peta yang bisa dipulihkan' },
    ],
    [docs.length, favorites.length, shareLinks.length, archivedDocs.length, trash.length, canPurge],
  );
  const currentRole: Role = user?.userRole ?? 'user';
  const accessCapabilities = useMemo(() => getAccessCapabilities(currentRole), [currentRole]);

  const handleLogin = async (email: string, password: string) => {
    setAuthBusy(true);
    try {
      const response = await login(email, password);
      activeUserRef.current = response.user;
      setUser(response.user);
      hydrateLocalCache(response.user.userId);
      setRouteLoading(false);
      void refreshManagedUsers();
      const refreshPromise = refreshAll();
      void flushMapSync();
      void refreshPromise.then((refreshResult) => {
        if (!refreshResult.ok) {
          showToast('Login berhasil, tetapi sebagian data workspace belum diperbarui. Coba muat ulang panel terkait.', 'info');
        }
      });
      setSessionLoadError(null);
      navigate('/app/dashboard');
      showToast(`Masuk sebagai ${response.user.displayName}`, 'success');
      return { ok: true } as const;
    } catch (error) {
      const message = isApiConnectivityError(error)
        ? 'Server tidak dapat dijangkau. Periksa koneksi Anda, lalu coba kembali.'
        : error instanceof ApiRequestError && (error.code === 'AUTH_RATE_LIMITED' || error.status === 429)
          ? 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba kembali.'
        : error instanceof ApiRequestError && error.status && error.status >= 500
          ? 'Layanan login sedang bermasalah. Tunggu sebentar, lalu coba kembali.'
          : 'Email atau kata sandi tidak sesuai. Periksa lalu coba kembali.';
      return { ok: false, message } as const;
    } finally {
      setAuthBusy(false);
    }
  };

  const openMapInEditor = useCallback((id: string, nodeId?: string) => {
    setNodeNavigation(nodeId ? { mapId: id, nodeId, requestId: ++nodeNavigationSequenceRef.current } : null);
    setActiveId(id);
    navigate(buildAppMapPath(id));
  }, [navigate]);

  const clearActiveDocument = useCallback(() => {
    setNodeNavigation(null);
    setActiveId(null);
    navigate('/app/dashboard');
  }, [navigate]);

  useEffect(() => {
    activeMapIdRef.current = appDocIdFromPath ?? activeId;
    if (!isAppRoute || isShareRoute) {
      return;
    }
    if (appDocIdFromPath) {
      if (!docs.length) {
        setActiveId(appDocIdFromPath);
        return;
      }

      if (docs.some((doc) => doc.mapId === appDocIdFromPath)) {
        if (activeId !== appDocIdFromPath) {
          setActiveId(appDocIdFromPath);
        }
      } else if (activeId !== appDocIdFromPath) {
        setActiveId(appDocIdFromPath);
      }
      return;
    }
    if (activeId !== null) {
      setActiveId(null);
    }
  }, [isAppRoute, isShareRoute, appDocIdFromPath, docs, activeId]);

  useEffect(() => {
    if (!isAppMapRoute || isShareRoute || !appDocIdFromPath || !user?.userId || !cacheHydrated) {
      setMapRouteState({ mapId: null, status: 'idle' });
      return;
    }

    if (activeDoc) {
      setMapRouteState({ mapId: appDocIdFromPath, status: 'ready' });
      return;
    }

    const targetMapId = appDocIdFromPath;
    const generation = cacheGenerationRef.current;
    let cancelled = false;
    setMapRouteState({ mapId: targetMapId, status: 'loading' });
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const remoteDoc = await fetchMap(targetMapId);
          if (cancelled || generation !== cacheGenerationRef.current) return;
          setDocs((prev) => {
            if (cancelled || generation !== cacheGenerationRef.current) return prev;
            if (prev.some((doc) => doc.mapId === remoteDoc.mapId) || pendingSyncRef.current.has(remoteDoc.mapId)) return prev;
            verifiedDocumentBasesRef.current.add(remoteDoc.mapId);
            return [remoteDoc, ...prev];
          });
          setActiveId(remoteDoc.mapId);
          setServerReady(true);
          setMapRouteState({ mapId: targetMapId, status: 'ready' });
        } catch (error) {
          if (cancelled || generation !== cacheGenerationRef.current) return;
          const status = error instanceof ApiRequestError && error.status === 404
            ? 'missing'
            : error instanceof ApiRequestError && (error.status === 401 || error.status === 403)
              ? 'denied'
              : 'error';
          setMapRouteState({ mapId: targetMapId, status });
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeDoc, appDocIdFromPath, isAppMapRoute, isShareRoute, user?.userId, cacheHydrated, mapRouteRetry]);

  const handleLogout = async () => {
    try {
      persistPendingSync();
      await logout(true);
      cacheGenerationRef.current += 1;
      for (const timer of syncTimerRef.current.values()) window.clearTimeout(timer);
      syncTimerRef.current.clear();
      pendingSyncRef.current = new Map();
      syncInFlightRef.current.clear();
      setLocalPersistenceFailures({});
      setLastOpenedMapId(null);
      lastOpenedMapRef.current = null;
      setNodeNavigation(null);
      verifiedDocumentBasesRef.current.clear();
      setMapSyncById({});
      cacheScopeRef.current = null;
      cacheHydratedRef.current = false;
      setCacheHydrated(false);
      setUser(null);
      setDocs([]);
      setTrash([]);
      setFavorites([]);
      setFavoriteBusyMapIds(new Set());
      setPinnedMapIds([]);
      setArchivedDocs([]);
      setShareLinks([]);
      setShareDialogMapId(null);
      setSelectedShareMap('');
      setSessions([]);
      setManagedUsers([]);
      setActiveId(null);
      showToast('Berhasil keluar', 'success');
      navigate('/login');
    } catch {
      showToast('Gagal keluar, coba lagi', 'error');
    }
  };

  const queueCreatedDocument = (document: MapDocument): MapDocument => {
    const draft = cloneDocument(document);
    draft.mapId = getAppMapId(buildAppMapPath(draft.mapId)) ?? createUuid();
    delete draft.documentRevision;
    syncMapToServer(draft, 'create');
    setDocs((previous) => {
      const next = [draft, ...previous.filter((cached) => cached.mapId !== draft.mapId)];
      saveDocuments(next, cacheScopeRef.current);
      return next;
    });
    return draft;
  };

  const handleCreate = async (newDoc: MapDocument): Promise<void> => {
    if (!canWrite) {
      showToast('Akun ini hanya bisa melihat. Kontak superadmin untuk akses edit.', 'error');
      throw new Error('Akses tulis diperlukan untuk membuat peta.');
    }

    const draft = queueCreatedDocument(newDoc);
    openMapInEditor(draft.mapId);
    showToast(`Peta "${draft.title}" siap diisi. Periksa status penyimpanan di editor.`, 'info');
  };

  const handleDelete = (id: string) => {
    if (!canWrite) {
      showToast('Tidak dapat menghapus peta (akses write dibutuhkan).', 'error');
      return;
    }

    const archivedTarget = archivedDocs.find((d) => d.mapId === id);
    const target = docs.find((d) => d.mapId === id) ?? archivedTarget;
    if (!target) return;

    void (async () => {
      let updateLocalState = true;
      try {
        await deleteMap(id);
        setServerReady(true);
      } catch (error) {
        const connectivityFailure = isApiConnectivityError(error)
          || (typeof navigator !== 'undefined' && !navigator.onLine);
        setServerReady(!connectivityFailure);
        // A delete has no durable offline queue. Keep the server copy visible
        // until the operation is confirmed, including for network timeouts.
        updateLocalState = false;
        showToast(
          connectivityFailure
            ? 'Server belum dapat dihubungi. Peta tetap aman; coba hapus lagi saat koneksi pulih.'
            : 'Peta belum dipindahkan ke Sampah. Data tetap aman.',
          'error',
        );
      } finally {
        if (updateLocalState) {
          setDocs((prev) => prev.filter((d) => d.mapId !== id));
          setArchivedDocs((prev) => prev.filter((d) => d.mapId !== id));
          setPinnedMapIds((prev) => prev.filter((mapId) => mapId !== id));
          setFavorites((prev) => prev.filter((mapId) => mapId !== id));
          setTrash((prev) => [target, ...prev]);
          if (activeId === id) {
            clearActiveDocument();
          }
        }
      }
    })();
  };

  const handleRestore = (id: string) => {
    if (!canWrite) {
      showToast('Tidak dapat mengembalikan peta (akses write dibutuhkan).', 'error');
      return;
    }
    const target = trash.find((d) => d.mapId === id);
    if (!target) return;
    void (async () => {
      try {
        const response = await restoreMap(id);
        verifiedDocumentBasesRef.current.add(response.map.mapId);
        setTrash((prev) => prev.filter((d) => d.mapId !== id));
        setDocs((prev) => [response.map, ...prev]);
        setServerReady(true);
      } catch (error) {
        const connectivityFailure = isApiConnectivityError(error)
          || (typeof navigator !== 'undefined' && !navigator.onLine);
        setServerReady(!connectivityFailure);
        // Restore has no offline queue either. Keep the item in Trash until
        // the server confirms the mutation so local state cannot diverge.
        showToast(
          connectivityFailure
            ? 'Server belum dapat dihubungi. Peta tetap di Sampah; coba lagi saat koneksi pulih.'
            : 'Peta belum dapat dipulihkan. Data tetap berada di Sampah.',
          'error',
        );
      }
    })();
  };

  const handlePermanentDelete = async (ids: string[]): Promise<void> => {
    if (!canPurge) {
      showToast('Fitur ini khusus superadmin (penghapusan permanen).', 'error');
      throw new Error('Akses purge tidak tersedia');
    }
    const requested = [...new Set(ids)];
    if (requested.length === 0) return;
    try {
      const response = await purgeTrashMaps(requested);
      const purged = new Set(response.purgedIds);
      setTrash((prev) => prev.filter((d) => !purged.has(d.mapId)));
      setServerReady(true);
      if (response.purgedIds.length === 0) {
        throw new Error('Item tidak ditemukan di Sampah');
      }
      showToast(`${response.purgedIds.length} peta dihapus permanen`, 'success');
    } catch (error) {
      setServerReady(false);
      showToast('Penghapusan permanen gagal. Data tetap aman di Sampah.', 'error');
      throw error;
    }
  };

  const handleDuplicate = async (id: string): Promise<void> => {
    if (!canWrite) {
      showToast('Tidak dapat menduplikasi (akses write dibutuhkan).', 'error');
      throw new Error('Akses tulis diperlukan untuk menduplikasi peta.');
    }

    const target = docs.find((d) => d.mapId === id);
    if (!target) return;
    const duplicated = cloneDocument(target);
    duplicated.mapId = createId('map');
    duplicated.title = `${target.title} (Salinan)`;
    duplicated.updatedAt = new Date().toISOString();
    queueCreatedDocument(duplicated);
    showToast(`Salinan "${target.title}" ditambahkan. Periksa status sinkronisasinya.`, 'info');
  };

  const handleRename = async (id: string, newTitle: string): Promise<void> => {
    if (!canWrite) {
      showToast('Tidak dapat mengubah nama (akses write dibutuhkan).', 'error');
      throw new Error('Akses tulis diperlukan untuk mengubah nama.');
    }

    const target = docs.find((document) => document.mapId === id);
    if (!target) return;
    const renamed: MapDocument = { ...target, title: newTitle, updatedAt: new Date().toISOString() };
    setDocs((prev) => prev.map((document) => document.mapId === id ? renamed : document));
    syncMapToServer(renamed);
    showToast('Nama peta diubah. Periksa status sinkronisasinya.', 'info');
  };

  const handleImport = async (importedDoc: MapDocument): Promise<MapDocument> => {
    if (!canWrite) {
      throw new Error('Akses tulis diperlukan untuk mengimpor peta.');
    }

    return queueCreatedDocument({ ...importedDoc, mapId: createId('map') });
  };

  const downloadDraft = (mapId?: string, editorSnapshot?: MapDocument) => {
    const pending = [...pendingSyncRef.current.values()].map((entry) => entry.doc);
    const pendingById = new Map(pending.map((document) => [document.mapId, document]));
    const latestDocuments = [...docs.map((document) => pendingById.get(document.mapId) ?? document), ...pending.filter((document) => !docs.some((cached) => cached.mapId === document.mapId))];
    const snapshot = editorSnapshot && editorSnapshot.mapId === mapId ? editorSnapshot : mapId ? latestDocuments.find((document) => document.mapId === mapId) : latestDocuments;
    if (!snapshot) return;
    const data = JSON.stringify(snapshot, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = mapId ? `peta-draft-${mapId}.json` : `peta-community-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('File draft diunduh.', 'success');
  };

  const handleExportAll = () => downloadDraft();

  const retryLocalPersistence = () => {
    const documents = saveDocuments(docs, cacheScopeRef.current);
    const trashResult = saveTrash(trash, cacheScopeRef.current);
    const outbox = persistPendingSync();
    if (documents.ok && trashResult.ok && outbox.ok) {
      if (cacheScopeRef.current && lastOpenedMapRef.current) rememberLastOpenedMap(cacheScopeRef.current, lastOpenedMapRef.current);
      showToast('Penyimpanan lokal berhasil. Sinkronisasi server dilanjutkan.', 'success');
      retryMapSync();
    } else {
      showToast('Penyimpanan lokal belum berhasil. Unduh draft sebelum menutup halaman.', 'error');
    }
  };

  const handleToggleFavorite = async (mapId: string) => {
    if (!canRead || !user) {
      showToast('Login diperlukan untuk menyimpan favorit.', 'error');
      return;
    }
    if (favoriteBusyMapIds.has(mapId)) return;
    const wasFavorite = favoriteSet.has(mapId);
    setFavoriteBusyMapIds((previous) => new Set(previous).add(mapId));
    setFavorites((previous) => wasFavorite
      ? previous.filter((id) => id !== mapId)
      : [...previous, mapId]);
    try {
      const next = favoriteSet.has(mapId)
        ? await unsetFavorite(mapId)
        : await setFavorite(mapId);
      setFavorites(next.favorites);
    } catch {
      setFavorites((previous) => wasFavorite
        ? [...new Set([...previous, mapId])]
        : previous.filter((id) => id !== mapId));
      showToast('Gagal menyimpan favorit. Coba ulangi.', 'error');
    } finally {
      setFavoriteBusyMapIds((previous) => {
        const next = new Set(previous);
        next.delete(mapId);
        return next;
      });
    }
  };

  const handleTogglePin = async (mapId: string): Promise<void> => {
    if (!canWrite) {
      showToast('Akses edit diperlukan untuk mengubah pin peta.', 'error');
      return;
    }
    const nextPinned = !pinnedMapIds.includes(mapId);
    try {
      const response = await setMapPinned(mapId, nextPinned);
      setPinnedMapIds(response.pinnedMapIds);
      showToast(nextPinned ? 'Peta disematkan di bagian atas' : 'Pin peta dilepas', nextPinned ? 'success' : 'info');
      setServerReady(true);
    } catch {
      showToast('Gagal mengubah pin. Data sebelumnya tetap aman.', 'error');
    }
  };

  const handleArchive = async (mapId: string): Promise<void> => {
    if (!canWrite) {
      showToast('Akses edit diperlukan untuk mengarsipkan peta.', 'error');
      return;
    }
    const target = docs.find((document) => document.mapId === mapId);
    if (!target) return;
    try {
      const response = await archiveMap(mapId);
      setDocs((previous) => previous.filter((document) => document.mapId !== mapId));
      setArchivedDocs((previous) => [response.map, ...previous.filter((document) => document.mapId !== mapId)]);
      setPinnedMapIds((previous) => previous.filter((id) => id !== mapId));
      setFavorites((previous) => previous.filter((id) => id !== mapId));
      setServerReady(true);
      showToast(`Peta "${target.title}" dipindahkan ke Arsip`, 'info');
    } catch {
      showToast('Gagal mengarsipkan peta. Peta tetap berada di dashboard.', 'error');
    }
  };

  const handleRestoreArchive = async (mapId: string): Promise<void> => {
    if (!canWrite) {
      showToast('Akses edit diperlukan untuk memulihkan arsip.', 'error');
      return;
    }
    try {
      const response = await restoreArchivedMap(mapId);
      verifiedDocumentBasesRef.current.add(response.map.mapId);
      setArchivedDocs((previous) => previous.filter((document) => document.mapId !== mapId));
      setDocs((previous) => [response.map, ...previous.filter((document) => document.mapId !== mapId)]);
      await refreshFavorites();
      setServerReady(true);
      showToast(`Peta "${response.map.title}" dipulihkan dari Arsip`, 'success');
    } catch {
      showToast('Gagal memulihkan arsip. Coba lagi setelah koneksi stabil.', 'error');
    }
  };

  const handleRevokeShare = async (token: string) => {
    if (!canShare) return;
    ++shareRefreshRef.current;
    setShareStatus({ state: 'loading', error: null });
    try {
      const result = await revokeShareToken(token);
      if (!result.ok) throw new Error('Revocation was not confirmed');
      setShareLinks((current) => current.filter((link) => link.token !== token));
      showToast('Tautan dicabut.', 'info');
    } catch {
      showToast('Pencabutan tautan belum terkonfirmasi.', 'error');
    } finally {
      await refreshShareLinks();
    }
  };

  const handleOpenShareLink = async (token: string) => {
    try {
      const payload = await fetchShareMap(token);
      if (payload && payload.doc?.mapId) {
        setDocs((prev) => (prev.some((d) => d.mapId === payload.doc.mapId) ? prev : [payload.doc, ...prev]));
        openMapInEditor(payload.doc.mapId);
      }
    } catch {
      showToast('Link tidak bisa dibuka untuk saat ini.', 'error');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    if (!canSettings) {
      showToast('Akses setting belum tersedia untuk akun ini.', 'error');
      return;
    }
    try {
      await revokeSession(sessionId);
      await refreshSessions();
      showToast('Sesi berhasil dicabut', 'success');
    } catch {
      showToast('Gagal mencabut sesi', 'error');
    }
  };

  const openMap = (id: string, nodeId?: string) => {
    openMapInEditor(id, nodeId);
  };

  const renderDashboardTab = () => (
    <Library
      docs={docs}
      archivedDocs={archivedDocs}
      trash={trash}
      favorites={favorites}
      pinnedMapIds={pinnedMapIds}
      lastOpenedMapId={lastOpenedMapId}
      localPersistenceError={localPersistenceError}
      syncRecoveryMessage={syncRecoveryMessage}
      onRetryLocalPersistence={retryLocalPersistence}
      onDownloadDraft={() => downloadDraft()}
      onOpen={openMap}
      onCreate={handleCreate}
      onDelete={handleDelete}
      onRestore={handleRestore}
      onPermanentDelete={handlePermanentDelete}
      onDuplicate={handleDuplicate}
      onRename={handleRename}
      onImport={handleImport}
      onExportAll={handleExportAll}
      onShowToast={showToast}
      onToggleFavorite={handleToggleFavorite}
      onTogglePin={handleTogglePin}
      onArchive={handleArchive}
      onRestoreArchive={handleRestoreArchive}
      serverConnected={serverReady}
      dataLoading={workspaceStatus.state === 'loading'}
      dataError={workspaceStatus.error}
      onRetryData={() => {
        void refreshWorkspaceData();
      }}
      readOnly={!canWrite}
      canPurge={canPurge}
      embedded
    />
  );

  const renderFavoritesTab = () => (
    <div className="app-tab-shell">
      <section className="library-main">
        <div className="page-header">
          <div>
            <p className="eyebrow">FAVORIT</p>
            <h1>Tab Favorit</h1>
            <p className="subtitle">Kumpulan peta favorit untuk akses cepat.</p>
          </div>
          <div className="header-actions">
            <button className="btn" onClick={() => void refreshFavorites()} disabled={!user || favoritesStatus.state === 'loading'}>
              <Clock3 size={14} /> {favoritesStatus.state === 'loading' ? 'Memuat...' : 'Muat ulang'}
            </button>
          </div>
        </div>

        {favoritesStatus.error ? (
          <div className="library-data-banner" role="status">
            <span>{favoritesStatus.error} Data terakhir tetap ditampilkan.</span>
            <button className="btn" type="button" onClick={() => void refreshFavorites()} disabled={favoritesStatus.state === 'loading'}>
              {favoritesStatus.state === 'loading' ? 'Memuat...' : 'Coba lagi'}
            </button>
          </div>
        ) : null}

        <div className="workspace-overview-grid">
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Peta favorit</span>
            <strong>{sortedFavorites.length}</strong>
            <p>Daftar cepat untuk map yang paling sering Anda buka.</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Siap dibuka</span>
            <strong>{sortedFavorites.filter((doc) => doc.nodes.length > 0).length}</strong>
            <p>Semua item favorit tetap mengikuti update terbaru dari dashboard.</p>
          </article>
        </div>

        <div className="toolbar">
          <span>
            Menampilkan {sortedFavorites.length} {sortedFavorites.length === 1 ? 'peta' : 'peta'}
          </span>
        </div>

        {sortedFavorites.length > 0 ? (
          <div className="map-grid">
            {sortedFavorites.map((d) => (
              <article key={d.mapId} className="map-card" aria-labelledby={`favorite-card-title-${d.mapId}`}>
                <div className="card-preview">
                  <MiniPreview doc={d} />
                  <span className="card-chip">{d.layout.toUpperCase()}</span>
                  <div className="card-actions">
                    <button
                      className="card-action-btn"
                      type="button"
                      aria-label={favoriteSet.has(d.mapId) ? `Hapus ${d.title} dari favorit` : `Tambah ${d.title} ke favorit`}
                      aria-pressed={favoriteSet.has(d.mapId)}
                      disabled={favoriteBusyMapIds.has(d.mapId)}
                      title={favoriteSet.has(d.mapId) ? 'Lepas favorit' : 'Tambah favorit'}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleToggleFavorite(d.mapId);
                      }}
                    >
                      {favoriteSet.has(d.mapId) ? '★' : '☆'}
                    </button>
                  </div>
                </div>
                <div className="card-body">
                  <h2 className="card-title" id={`favorite-card-title-${d.mapId}`}>{d.title}</h2>
                  <div className="card-meta">
                    <span>{d.nodes.length} node</span>
                    <span>•</span>
                    <span>{formatDate(d.updatedAt)}</span>
                  </div>
                  <button
                    className="btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      openMap(d.mapId);
                    }}
                  >
                    Buka
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-icon"><Star size={22} aria-hidden="true" /></div>
            <div className="empty-badge">Belum ada favorit</div>
            <h3>Tambahkan favorit dari dashboard</h3>
            <p>Klik ikon bintang di kartu dashboard untuk menandai favorit.</p>
          </div>
        )}
      </section>
    </div>
  );

  const shareDialogMap = docs.find((document) => document.mapId === shareDialogMapId);
  const renderShareTab = () => (
    <div className="app-tab-shell">
      <section className="library-main">
        <div className="page-header">
          <div>
            <p className="eyebrow">{canShare ? 'PUBLISHING DESK' : 'SHARE OVERVIEW'}</p>
            <h1>{canShare ? 'Panel Share Workspace' : 'Tautan Berbagi'}</h1>
            <p className="subtitle">Kelola link publik hanya-baca dan cabut akses saat sesi review selesai.</p>
          </div>
        </div>

        <div className="workspace-overview-grid">
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Link aktif</span>
            <strong>{shareLinks.length}</strong>
            <p>Jumlah token publik yang masih valid.</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Map siap dibagikan</span>
            <strong>{docs.length}</strong>
            <p>Seluruh dokumen aktif bisa diterbitkan dari workspace ini.</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Hak akses</span>
            <strong>{canShare ? 'Dapat membuat link' : 'Hanya melihat'}</strong>
            <p>{canShare ? 'Anda dapat membuat dan mencabut link baru.' : 'Akun ini hanya dapat melihat daftar link yang tersedia.'}</p>
          </article>
        </div>

        <div className="toolbar">
          <span>Total link aktif: {shareLinks.length}</span>
        </div>

        {shareStatus.error ? (
          <div className="library-data-banner" role="status">
            <span>{shareStatus.error} Link terakhir tetap ditampilkan.</span>
            <button className="btn" type="button" onClick={() => void refreshShareLinks()} disabled={shareStatus.state === 'loading'}>
              {shareStatus.state === 'loading' ? 'Memuat...' : 'Coba lagi'}
            </button>
          </div>
        ) : null}

        {canShare ? (
          <div className="workspace-panel-grid workspace-panel-grid-tight">
            <article className="surface-panel">
              <div className="surface-panel-header">
                <div>
                  <h3>Buat tautan berbagi</h3>
                </div>
                <Link2 size={16} />
              </div>
              <div className="share-tab-form">
                <label className="panel-group">
                  <span>Pilih peta</span>
                  <select
                    className="form-select"
                    value={selectedShareMap}
                    onChange={(event) => setSelectedShareMap(event.target.value)}
                  >
                    <option value="">Pilih peta untuk dibagikan</option>
                    {docs.map((doc) => (
                      <option key={doc.mapId} value={doc.mapId}>
                        {doc.title}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="panel-action-row">
                  <button className="btn primary" disabled={!selectedShareMap} onClick={() => setShareDialogMapId(selectedShareMap)}>
                    <Plus size={14} /> Atur tautan baru
                  </button>
                  <button className="btn" onClick={() => void refreshShareLinks()} disabled={shareStatus.state === 'loading'}>
                    <Clock3 size={14} /> {shareStatus.state === 'loading' ? 'Memuat...' : 'Muat ulang'}
                  </button>
                </div>
              </div>
            </article>

            <article className="surface-panel">
              <div className="surface-panel-header">
                <div>
                  <p className="eyebrow">POLICY</p>
                  <h3>Aturan Distribusi</h3>
                </div>
                <ShieldCheck size={16} />
              </div>
              <ul className="bullet-list">
                <li>Siapa pun yang memiliki tautan dapat membaca dan menyalin isi peta, catatan, referensi, serta lampiran.</li>
                <li>Anda dapat menambahkan kata sandi dan masa berlaku, lalu mencabut tautan saat akses perlu dihentikan.</li>
              </ul>
            </article>
          </div>
        ) : null}

        {canShare && shareDialogMap && (
          <ShareModal key={shareDialogMap.mapId} doc={shareDialogMap} onClose={() => setShareDialogMapId(null)}
            onShowToast={showToast} onLinksChanged={() => void refreshShareLinks()} />
        )}

        {shareDocs.length > 0 ? (
          <div className="map-grid" style={{ marginTop: '18px' }}>
            {shareDocs.map(({ item, doc }) => {
              const expiresAt = item.expiresAt;
              const expired = Boolean(expiresAt && Date.parse(expiresAt) <= Date.now());
              const passwordProtected = item.passwordProtected;
              return (
              <article key={item.token} className="map-card">
                <div className="card-preview">
                  <span className="card-chip">{item.role.toUpperCase()}</span>
                </div>
                <div className="card-body">
                  <div className="card-title">{doc?.title ?? 'Peta tidak ditemukan'}</div>
                  <div className="card-meta">
                    <span>{expired ? 'Kedaluwarsa' : 'Tautan publik'}</span>
                    <span>•</span>
                    <span>{item.token.slice(-6).padStart(6, '•')}</span>
                  </div>
                  <div className="card-meta">
                    <span>Dibuat: {formatDate(item.createdAt)}</span>
                  </div>
                  <div className="card-meta share-policy-summary">
                    <span>{expiresAt ? `Berakhir: ${formatDate(expiresAt)}` : 'Tanpa masa kedaluwarsa'}</span>
                    <span>•</span>
                    <span>{passwordProtected ? 'Dengan password' : 'Tanpa password'}</span>
                  </div>
                  <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      className="btn"
                      onClick={() => handleOpenShareLink(item.token)}
                    >
                      <Share2 size={13} />
                      Buka viewer
                    </button>
                    <button
                      className="btn"
                      disabled={expired || shareDialogMap !== undefined || shareStatus.state !== 'ready'}
                      onClick={async () => {
                        if (expiresAt && Date.parse(expiresAt) <= Date.now()) return;
                        try {
                          await navigator.clipboard.writeText(formatTokenLink(item.token));
                          showToast('Tautan tersalin.', 'success');
                        } catch {
                          showToast('Tautan gagal disalin. Coba lagi.', 'error');
                        }
                      }}
                    >
                      Salin
                    </button>
                    {canShare ? (
                      <button
                        className="btn danger-btn"
                        disabled={shareStatus.state === 'loading'}
                        onClick={() => handleRevokeShare(item.token)}
                      >
                        Cabut Link
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-icon">🔗</div>
            <div className="empty-badge">Belum ada link share</div>
            <h3>Belum ada tautan berbagi aktif</h3>
            <p>Buat link dari peta di tab dashboard untuk mulai berbagi.</p>
          </div>
        )}
      </section>
    </div>
  );

  const renderUserTab = () => (
    <div className="app-tab-shell">
      <section className="library-main user-page">
        <div className="page-header">
          <div>
            <p className="eyebrow">AKUN &amp; AKSES</p>
            <h1>{isSuperadmin ? 'Pengguna & akses' : 'Akun saya'}</h1>
            <p className="subtitle">
              {isSuperadmin
                ? 'Ringkasan akun, akses workspace, dan keamanan sesi untuk operator utama.'
                : 'Profil kerja, level akses, dan status penggunaan workspace Anda.'}
            </p>
          </div>
        </div>

        <div className={`role-banner ${isSuperadmin ? 'role-banner-admin' : 'role-banner-user'}`}>
          <div className="role-banner-icon">
            {isSuperadmin ? <Crown size={18} /> : <BadgeCheck size={18} />}
          </div>
          <div>
            <strong>{roleText(currentRole)}</strong>
            <p>{roleDescription(currentRole)}</p>
          </div>
        </div>

        <div className="workspace-overview-grid">
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Role aktif</span>
            <strong>{roleText(currentRole)}</strong>
            <p>{currentRole}</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Sesi aktif</span>
            <strong>{sessions.length}</strong>
            <p>Device yang masih terhubung dengan akun ini.</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Akses share</span>
            <strong>{canShare ? 'Aktif' : 'Tidak aktif'}</strong>
            <p>{canShare ? 'Bisa membuat dan mencabut link.' : 'Hanya dapat melihat workspace.'}</p>
          </article>
        </div>

        <div className="workspace-panel-grid">
          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">IDENTITAS</p>
                <h3>Akun & profil</h3>
              </div>
              <UserCircle2 size={16} />
            </div>
            <dl className="key-value-list">
              <div>
                <dt>Nama tampilan</dt>
                <dd>{user?.displayName || '-'}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{user?.email || '-'}</dd>
              </div>
              <div>
                <dt>Role sistem</dt>
                <dd>{currentRole}</dd>
              </div>
              <div>
                <dt>Terakhir login</dt>
                <dd>{user?.lastSeenAt ? formatDate(user.lastSeenAt) : '-'}</dd>
              </div>
            </dl>
          </article>

          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">AKSES</p>
                <h3>Cakupan akses</h3>
                <p className="permission-intro">Hak akses ditentukan oleh role akun yang sedang aktif.</p>
              </div>
              <ShieldCheck size={16} />
            </div>
            <div className="permission-list" role="list" aria-label="Cakupan akses akun">
              {accessCapabilities.map((item) => (
                <div key={item.label} className={`permission-row ${item.active ? 'active' : 'inactive'}`} role="listitem">
                  <span className="permission-state" aria-hidden="true">{item.active ? '✓' : '–'}</span>
                  <div className="permission-copy">
                    <strong>{item.label}</strong>
                    <p>{item.description}</p>
                  </div>
                  <span className="permission-status">{item.active ? 'Tersedia' : 'Tidak tersedia'}</span>
                </div>
              ))}
            </div>
          </article>
        </div>

        <div className="workspace-panel-grid">
          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">SESI</p>
                <h3>Device & login aktif</h3>
              </div>
              <div className="surface-panel-header-actions">
                <MonitorSmartphone size={16} />
                <button
                  className="icon-btn"
                  type="button"
                  aria-label="Muat ulang sesi"
                  onClick={() => void refreshSessions()}
                  disabled={sessionsStatus.state === 'loading'}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
            {sessionsStatus.error ? (
              <div className="library-data-banner" role="status">
                <span>{sessionsStatus.error} Data terakhir tetap ditampilkan.</span>
                <button className="btn" type="button" onClick={() => void refreshSessions()} disabled={sessionsStatus.state === 'loading'}>
                  {sessionsStatus.state === 'loading' ? 'Memuat...' : 'Coba lagi'}
                </button>
              </div>
            ) : null}
            {sessionsStatus.state === 'loading' && sessions.length === 0 ? (
              <p className="panel-note" role="status">Memuat sesi aktif...</p>
            ) : canSettings && sessions.length > 0 ? (
              <div className="stack-list">
                {sessions.map((item) => (
                  <div key={item.sessionId} className="stack-list-row">
                    <div>
                      <strong title={item.sessionId}>{item.sessionId === user?.sessionId ? 'Sesi saat ini' : `Sesi …${item.sessionId.slice(-8)}`}</strong>
                      <p>{item.email} • aktif {formatDate(item.lastSeenAt)}</p>
                    </div>
                    <button className="btn" onClick={() => handleRevokeSession(item.sessionId)}>
                      Cabut
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="panel-note">
                {canSettings
                  ? 'Belum ada sesi aktif lain yang tercatat.'
                  : 'Kelola sesi tersedia untuk superadmin atau akun dengan izin setting.'}
              </p>
            )}
          </article>

          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">WORKSPACE</p>
                <h3>Ringkasan penggunaan</h3>
              </div>
              <FolderCog size={16} />
            </div>
            <dl className="key-value-list">
              {workspaceStats.map((item) => (
                <div key={item.label}>
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          </article>
        </div>

        {isSuperadmin ? (
          <div className="workspace-panel-grid user-management-grid">
            <article className="surface-panel">
              <div className="surface-panel-header">
                <div>
                  <p className="eyebrow">TAMBAH AKUN</p>
                  <h3>Tambah pengguna</h3>
                </div>
                <UserPlus size={16} />
              </div>
              <div className="panel-group user-create-form">
                <label htmlFor="new-user-name">Nama tampilan</label>
                <input
                  id="new-user-name"
                  className="form-input"
                  value={newUserName}
                  onChange={(event) => setNewUserName(event.target.value)}
                  autoComplete="off"
                />
                <label htmlFor="new-user-email">Email</label>
                <input
                  id="new-user-email"
                  type="email"
                  className="form-input"
                  value={newUserEmail}
                  onChange={(event) => setNewUserEmail(event.target.value)}
                  autoComplete="off"
                />
                <label htmlFor="new-user-password">Password awal (min. 8 karakter)</label>
                <input
                  id="new-user-password"
                  type="password"
                  className="form-input"
                  value={newUserPassword}
                  onChange={(event) => setNewUserPassword(event.target.value)}
                  autoComplete="new-password"
                />
                {createUserError ? <p className="panel-note" role="alert">{createUserError}</p> : null}
                <button
                  type="button"
                  className="btn primary"
                  onClick={handleCreateUser}
                  disabled={createUserBusy}
                >
                  {createUserBusy ? 'Menyimpan…' : 'Tambah pengguna'}
                </button>
                <p className="panel-note">Pengguna mendapat workspace pribadi untuk membuat, mengedit, membagikan, dan menghapus peta.</p>
              </div>
            </article>

            <article className="surface-panel">
              <div className="surface-panel-header">
                <div>
                  <p className="eyebrow">AKUN WORKSPACE</p>
                  <h3>Daftar pengguna <span className="user-list-count">{managedUsers.length}</span></h3>
                </div>
                <Users size={16} />
              </div>
              {managedUsers.length > 0 ? (
                <div className="stack-list">
                  {managedUsers.map((item) => (
                    <div key={item.userId} className="stack-list-row">
                      <div>
                        <strong>{item.displayName}</strong>
                        <p className="user-account-email">{item.email}</p><span className="user-account-role">{item.role === 'owner' ? 'Superadmin' : 'Pengguna'}</span>
                      </div>
                      {item.role === 'owner' ? (
                        <span className="status-pill">Akun owner</span>
                      ) : (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Edit pengguna ${item.displayName}`}
                            onClick={() => beginEditUser(item)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger-btn"
                            aria-label={`Hapus pengguna ${item.displayName}`}
                            onClick={() => beginDeleteUser(item)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-note">Belum ada pengguna tambahan. Tambah pengguna baru akan langsung muncul di daftar ini.</p>
              )}
            </article>
          </div>
        ) : null}
        {editingUser ? (
          <ConfirmDialog
            title={`Edit pengguna ${editingUser.displayName}`}
            description="Ubah nama, email, atau password. Kosongkan password jika tidak ingin mengubahnya."
            confirmLabel={editUserBusy ? 'Menyimpan…' : 'Simpan perubahan'}
            busy={editUserBusy}
            error={editUserError}
            onConfirm={() => {
              void submitEditUser();
            }}
            onClose={cancelEditUser}
          >
            <div className="panel-group">
              <label htmlFor="edit-user-name">Nama tampilan</label>
              <input id="edit-user-name" className="form-input" value={editUserName} onChange={(event) => setEditUserName(event.target.value)} autoComplete="off" disabled={editUserBusy} />
              <label htmlFor="edit-user-email">Email</label>
              <input id="edit-user-email" type="email" className="form-input" value={editUserEmail} onChange={(event) => setEditUserEmail(event.target.value)} autoComplete="off" disabled={editUserBusy} />
              <label htmlFor="edit-user-password">Password baru (opsional, min. 8 karakter)</label>
              <input id="edit-user-password" type="password" className="form-input" value={editUserPassword} onChange={(event) => setEditUserPassword(event.target.value)} autoComplete="new-password" disabled={editUserBusy} />
            </div>
          </ConfirmDialog>
        ) : null}
        {deletingUser ? (
          <ConfirmDialog
            title={`Hapus pengguna ${deletingUser.displayName}?`}
            description="Seluruh workspace, peta, share, dan lampiran milik pengguna ini akan dihapus permanen. Tindakan ini tidak dapat dibatalkan."
            confirmLabel={deleteUserBusy ? 'Menghapus…' : 'Hapus permanen'}
            busy={deleteUserBusy}
            error={deleteUserError}
            onConfirm={() => {
              void confirmDeleteUser();
            }}
            onClose={cancelDeleteUser}
          />
        ) : null}
      </section>
    </div>
  );

  const renderSettingTab = () => (
    <div className="app-tab-shell">
      <section className="library-main settings-page">
        <div className="page-header">
          <div>
            <p className="eyebrow">SETTINGS & OPERATIONS</p>
            <h1>Panel Setting</h1>
            <p className="subtitle">Preferensi tampilan, sinkronisasi workspace, dan operasi keamanan akun.</p>
          </div>
        </div>

        <div className="workspace-panel-grid">
          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">APPEARANCE</p>
                <h3>Tampilan workspace</h3>
              </div>
              <Palette size={16} />
            </div>
            <div className="panel-group">
              <span className="panel-group-label">Mode tampilan</span>
              <div className="appearance-options" role="group" aria-label="Mode tampilan">
                <button
                  type="button"
                  className={`appearance-option ${appearanceMode === 'light' ? 'active' : ''}`}
                  aria-pressed={appearanceMode === 'light'}
                  onClick={() => setAppearanceMode('light')}
                >
                  <Sun size={17} aria-hidden="true" />
                  <span><strong>Light</strong><small>Terang dan bersih</small></span>
                </button>
                <button
                  type="button"
                  className={`appearance-option ${appearanceMode === 'dark' ? 'active' : ''}`}
                  aria-pressed={appearanceMode === 'dark'}
                  onClick={() => setAppearanceMode('dark')}
                >
                  <Moon size={17} aria-hidden="true" />
                  <span><strong>Dark</strong><small>Redup untuk fokus</small></span>
                </button>
                <button
                  type="button"
                  className={`appearance-option ${appearanceMode === 'system' ? 'active' : ''}`}
                  aria-pressed={appearanceMode === 'system'}
                  onClick={() => setAppearanceMode('system')}
                >
                  <Monitor size={17} aria-hidden="true" />
                  <span><strong>Sistem</strong><small>Mengikuti perangkat</small></span>
                </button>
              </div>
            </div>
            <p className="panel-note">Sistem mengikuti pengaturan tampilan perangkat. Tema visual setiap peta tetap diatur dari panel Editor.</p>
          </article>

          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">SECURITY</p>
                <h3>Keamanan & sesi</h3>
              </div>
              <Lock size={16} />
            </div>
            <div className="panel-action-stack">
              <button className="btn" onClick={refreshAll} disabled={!canSettings}>
                <RefreshCw size={14} /> Refresh data akun
              </button>
              <button className="btn danger-btn" onClick={handleLogout}>
                <LogOut size={14} /> Keluar dari akun
              </button>
            </div>
            <p className="panel-note">
              {canSettings
                ? 'Gunakan refresh untuk memuat ulang sesi, favorit, share, dan data workspace terbaru.'
                : 'Operasi sinkronisasi akun penuh hanya tersedia untuk role dengan izin setting.'}
            </p>
          </article>
        </div>

        {user ? <McpAccessPanel key={user.userId} /> : null}

        <div className="workspace-overview-grid settings-overview">
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Tema aktif</span>
            <strong>{appearanceMode === 'system' ? `Sistem (${effectiveMode === 'dark' ? 'Gelap' : 'Terang'})` : appearanceMode === 'dark' ? 'Gelap' : 'Terang'}</strong>
            <p>Mode tampilan aplikasi untuk panel, dashboard, dan kontrol kerja.</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Mode data</span>
            <strong>{serverReady ? 'Synced' : 'Local-first'}</strong>
            <p>{serverReady ? 'Perubahan tersimpan ke service aktif.' : 'Perubahan aman di cache lokal saat server tidak tersedia.'}</p>
          </article>
          <article className="workspace-stat-card">
            <span className="workspace-stat-label">Paket</span>
            <strong>Gratis penuh</strong>
            <p>Tidak ada billing, watermark, atau pembatasan kuota berbayar.</p>
          </article>
        </div>

        <div className="workspace-panel-grid">
          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">OPERATIONS</p>
                <h3>Status workspace</h3>
              </div>
              <FolderCog size={16} />
            </div>
            <dl className="key-value-list">
              <div>
                <dt>Server</dt>
                <dd>{serverReady === null ? 'Memeriksa' : serverReady ? 'Aktif' : 'Offline / lokal'}</dd>
              </div>
              <div>
                <dt>Map aktif</dt>
                <dd>{docs.length}</dd>
              </div>
              <div>
                <dt>Link share</dt>
                <dd>{shareLinks.length}</dd>
              </div>
              <div>
                <dt>Sampah</dt>
                <dd>{trash.length}</dd>
              </div>
            </dl>
          </article>

          <article className="surface-panel">
            <div className="surface-panel-header">
              <div>
                <p className="eyebrow">PAKET</p>
                <h3>Model penggunaan</h3>
              </div>
              <Star size={16} />
            </div>
            <p className="panel-note panel-note-strong">
              Tidak ada biaya berlangganan, mode gratis penuh.
            </p>
            <p className="panel-note">
              Fokus sistem ini adalah self-hosted local-first tanpa kuota berbayar atau watermark.
            </p>
          </article>
        </div>
      </section>
    </div>
  );

  const renderAppContent = () => (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand brand-button" type="button" onClick={() => navigate('/app/dashboard')}>
          <span className="brand-mark">PF</span>
          <span>
            Peta <b>Community</b>
          </span>
        </button>
        <div className="top-actions">
          <span className={`status-pill ${serverReady === null ? 'status-unknown' : serverReady ? 'status-online' : 'status-offline'}`}>
            {serverReady === null ? 'Memeriksa server...' : serverReady ? 'Server aktif' : 'Offline (lokal)'}
          </span>
          <button className="btn soft" onClick={handleLogout}>
            <LogOut size={14} /> Logout
          </button>
          <div className="avatar" title={user?.email}>
            {(user?.displayName ?? user?.email ?? 'U').slice(0, 1).toUpperCase()}
          </div>
        </div>
      </header>

      <div className="app-workspace-shell">
        <AppNavigationSidebar activeTab={activeTab} onNavigate={navigate} appearanceMode={appearanceMode} onAppearanceChange={setAppearanceMode} />

        <div className="app-main-column">
          {activeTab !== 'dashboard' ? (
            <section className="app-context-strip">
              <div>
                <p className="eyebrow">RUANG KERJA</p>
                <h2>{activeTab === 'favorites' ? 'Favorit' : activeTab === 'share' ? 'Bagikan' : activeTab === 'user' ? 'Pengguna' : 'Pengaturan'}</h2>
                <p>
                  {isSuperadmin
                    ? 'Kelola bagian ini sesuai kebutuhan ruang kerja.'
                    : 'Gunakan bagian ini sesuai izin akun Anda.'}
                </p>
              </div>
              <div className="app-context-meta">
                <span className="context-chip"><Users size={13} /> {roleText(currentRole)}</span>
                <span className="context-chip"><LayoutDashboard size={13} /> {docs.length} peta</span>
                <span className="context-chip"><Share2 size={13} /> {shareLinks.length} tautan</span>
              </div>
            </section>
          ) : null}

          <main className="app-content-stage">
            {activeTab === 'dashboard' && renderDashboardTab()}
            {activeTab === 'favorites' && renderFavoritesTab()}
            {activeTab === 'share' && renderShareTab()}
            {activeTab === 'user' && renderUserTab()}
            {activeTab === 'setting' && renderSettingTab()}
          </main>
        </div>
      </div>
    </div>
  );

  if (isShareRoute && shareToken) {
    return <ShareViewer token={shareToken} />;
  }

  if (routeLoading) {
    return (
      <TransitionScreen
        title="Memuat sesi"
        description="Menyiapkan data login dan workspace Anda."
      />
    );
  }

  if (isUnknownRoute) {
    return (
      <NotFoundScreen
        title="Halaman tidak ditemukan"
        message="Tautan yang Anda buka tidak valid atau sudah tidak tersedia."
        onPrimaryAction={() => navigate(isRootRoute ? '/' : user ? '/app/dashboard' : '/login')}
        primaryLabel={user ? 'Ke Dashboard' : 'Ke Login'}
        onSecondaryAction={user ? () => navigate('/') : undefined}
        secondaryLabel={user ? 'Ke Beranda' : undefined}
      />
    );
  }

  if (sessionLoadError && isAppRoute && !isShareRoute) {
    return (
      <SessionRecoveryScreen
        message={sessionLoadError}
        onRetry={() => {
          void fetchAndVerifyAuth();
        }}
        retrying={routeLoading}
      />
    );
  }

  if (!user) {
    if (isLoginRoute) {
      return (
        <LoginPage
          onSubmit={handleLogin}
          isLoading={authBusy}
          onBackHome={() => navigate('/')}
          colorMode={effectiveMode}
          onColorModeChange={setAppearanceMode}
        />
      );
    }

    if (isRootRoute) {
      return <PortfolioLanding onOpenLogin={() => navigate('/login')} colorMode={effectiveMode} onColorModeChange={setAppearanceMode} />;
    }

    return <LoginPage onSubmit={handleLogin} isLoading={authBusy} onBackHome={() => navigate('/')} colorMode={effectiveMode} onColorModeChange={setAppearanceMode} />;
  }

  if ((isLoginRoute || isRootRoute) && !isShareRoute) {
    return (
      <TransitionScreen
        title="Masuk berhasil"
        description="Mengalihkan Anda ke dashboard workspace."
      />
    );
  }

  const activeMapId = appDocIdFromPath ?? activeId;
  if (activeMapId && !isShareRoute) {
    const routeStatus = mapRouteState.mapId === activeMapId ? mapRouteState.status : 'loading';
    if (!activeDoc && routeStatus === 'missing') {
      return (
        <NotFoundScreen
          title="Peta tidak ditemukan"
          message="Peta yang Anda buka tidak ada, sudah dipindahkan, atau tautannya salah."
          onPrimaryAction={() => navigate(user ? '/app/dashboard' : '/')}
          primaryLabel={user ? 'Ke Dashboard' : 'Ke Beranda'}
          onSecondaryAction={user ? () => navigate('/') : () => navigate('/login')}
          secondaryLabel={user ? 'Ke Beranda' : 'Ke Login'}
        />
      );
    }

    if (!activeDoc && (routeStatus === 'error' || routeStatus === 'denied')) {
      return (
        <NotFoundScreen
          title={routeStatus === 'denied' ? 'Peta tidak dapat diakses' : 'Peta belum dapat dimuat'}
          message={routeStatus === 'denied'
            ? 'Akun ini tidak memiliki akses, atau sesi Anda sudah berakhir. Kembali ke dashboard untuk memeriksa akun.'
            : 'Periksa koneksi Anda lalu coba muat ulang peta.'}
          onPrimaryAction={() => setMapRouteRetry((attempt) => attempt + 1)}
          primaryLabel="Coba lagi"
          onSecondaryAction={() => navigate('/app/dashboard')}
          secondaryLabel="Ke Dashboard"
        />
      );
    }

    if (!activeDoc) {
      return (
        <TransitionScreen
          title="Memuat peta"
          description="Menyiapkan mind map yang Anda buka."
        />
      );
    }

    const canEditCurrentDoc = canRead && canWrite;
    return (
      <>
        <Editor
          key={activeDoc.mapId}
          doc={activeDoc}
          {...(nodeNavigation ? { nodeNavigation } : {})}
          localPersistenceError={localPersistenceError}
          onRetryLocalPersistence={retryLocalPersistence}
          onDownloadDraft={(snapshot?: MapDocument) => downloadDraft(activeMapId, snapshot)}
          onBack={clearActiveDocument}
          onChange={(updated) => {
            if (!canEditCurrentDoc) {
              showToast('Akun Anda hanya read-only', 'error');
              return;
            }
            const next = { ...updated, updatedAt: new Date().toISOString() };
            setDocs((prev) => prev.map((d) => d.mapId === updated.mapId ? next : d));
            syncMapToServer(next);
          }}
          onShowToast={showToast}
          onShareLinksChanged={() => void refreshShareLinks()}
          serverConnected={serverReady}
          syncState={mapSyncById[activeMapId]?.state ?? 'idle'}
          syncError={mapSyncById[activeMapId]?.error ?? null}
          syncConflict={mapSyncById[activeMapId]?.conflict ?? false}
          onRetrySync={() => retryMapSync(activeMapId)}
          onLoadServerVersion={() => loadServerVersion(activeMapId)}
          onSaveConflictCopy={() => saveConflictAsCopy(activeMapId)}
          onDocumentRestored={(restored) => {
            verifiedDocumentBasesRef.current.add(restored.mapId);
            const timer = syncTimerRef.current.get(restored.mapId);
            if (timer !== undefined) window.clearTimeout(timer);
            syncTimerRef.current.delete(restored.mapId);
            pendingSyncRef.current.delete(restored.mapId);
            persistPendingSync();
            setDocs((prev) => {
              const next = prev.map((document) => document.mapId === restored.mapId ? restored : document);
              saveDocuments(next, cacheScopeRef.current);
              return next;
            });
            setMapSyncStatus(restored.mapId, 'saved');
            setServerReady(true);
          }}
          readOnly={!canEditCurrentDoc}
          viewportOwnerId={user?.userId}
        />
      </>
    );
  }

  return (
    <>
      {renderAppContent()}
      <ToastContainer toasts={toasts} />
    </>
  );
}
