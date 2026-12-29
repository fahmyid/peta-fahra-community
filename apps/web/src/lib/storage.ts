import { normalizeMapDocument, type MapDocument } from '@peta/document-schema';
import { createDocumentFromTemplate } from './templates';

const DOCS_KEY = 'peta-community-documents-v1';
const TRASH_KEY = 'peta-community-trash-v1';
const OUTBOX_KEY = 'peta-community-sync-outbox-v1';

export type StorageWriteResult = { ok: true } | { ok: false; reason: 'quota' | 'unavailable' };

function failedStorageWrite(error: unknown): Extract<StorageWriteResult, { ok: false }> {
  return { ok: false, reason: error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') ? 'quota' : 'unavailable' };
}

function writeStorageValue(key: string, value: string): StorageWriteResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (error) {
    const failure = failedStorageWrite(error);
    if (failure.reason !== 'quota') return failure;
    // The previous mirror can be large enough to block the sync outbox.
    // Drop it when the replacement does not fit, then retry once.
    try {
      localStorage.removeItem(key);
      localStorage.setItem(key, value);
      return { ok: true };
    } catch (retryError) {
      try {
        localStorage.removeItem(key);
      } catch {
        // The oversized value is already gone or storage is blocked entirely.
      }
      return failedStorageWrite(retryError);
    }
  }
}

export interface PendingMapSync {
  doc: MapDocument;
  revision: number;
  queuedAt: string;
  operation?: 'create' | 'update';
  /** A conflict stays durable until the user explicitly resolves it. */
  status?: 'queued' | 'conflict';
  /** Conflict is retained by older readers; this marker explains an unacknowledged POST. */
  uncertainCreate?: true;
  /** Only drafts based on a verified server document or a new document may claim this writer. */
  writerCapability?: 'visual-metadata-v3';
}

function scopedKey(baseKey: string, scope?: string | null): string {
  return scope ? `${baseKey}:${encodeURIComponent(scope)}` : baseKey;
}

function quarantineStorageValue(key: string, raw: string): void {
  try {
    const quarantineKey = `${key}:quarantine:${Date.now()}`;
    localStorage.setItem(quarantineKey, raw);
    localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable or full. Callers still get a safe empty state.
  }
}

function parseDocuments(raw: string | null, key?: string): MapDocument[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      if (key) quarantineStorageValue(key, raw);
      return null;
    }
    const documents: MapDocument[] = [];
    let rejected = false;
    for (const item of parsed) {
      try {
        documents.push(normalizeMapDocument(item, { mode: 'strict' }));
      } catch {
        rejected = true;
      }
    }
    if (rejected && key) quarantineStorageValue(key, raw);
    return documents;
  } catch {
    if (key) quarantineStorageValue(key, raw);
    return null;
  }
}

export function loadDocuments(scope?: string | null, options: { seed?: boolean } = {}): MapDocument[] {
  const shouldSeed = options.seed ?? !scope;
  try {
    const key = scopedKey(DOCS_KEY, scope);
    const parsed = parseDocuments(localStorage.getItem(key), key);
    if (parsed && parsed.length > 0) return parsed;
    if (!shouldSeed) return [];

    const initial = [
      createDocumentFromTemplate('Mind Map'),
      createDocumentFromTemplate('Project Plan'),
      createDocumentFromTemplate('SWOT Analysis'),
    ];
    saveDocuments(initial, scope);
    return initial;
  } catch {
    return shouldSeed ? [createDocumentFromTemplate('Mind Map')] : [];
  }
}

export function saveDocuments(docs: MapDocument[], scope?: string | null): StorageWriteResult {
  return writeStorageValue(scopedKey(DOCS_KEY, scope), JSON.stringify(docs));
}

export function loadTrash(scope?: string | null): MapDocument[] {
  try {
    const key = scopedKey(TRASH_KEY, scope);
    return parseDocuments(localStorage.getItem(key), key) ?? [];
  } catch {
    return [];
  }
}

export function saveTrash(trash: MapDocument[], scope?: string | null): StorageWriteResult {
  return writeStorageValue(scopedKey(TRASH_KEY, scope), JSON.stringify(trash));
}

export function loadPendingSync(scope?: string | null): PendingMapSync[] {
  try {
    const key = scopedKey(OUTBOX_KEY, scope);
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      quarantineStorageValue(key, raw);
      return [];
    }
    const entries: PendingMapSync[] = [];
    let rejected = false;
    for (const item of parsed) {
      try {
        if (!item || typeof item !== 'object') throw new Error('invalid entry');
        const candidate = item as Record<string, unknown>;
        if (!Number.isSafeInteger(candidate.revision) || typeof candidate.queuedAt !== 'string') throw new Error('invalid metadata');
        if (candidate.operation !== undefined && candidate.operation !== 'create' && candidate.operation !== 'update') throw new Error('invalid operation');
        if (candidate.status !== undefined && candidate.status !== 'queued' && candidate.status !== 'conflict') throw new Error('invalid status');
        const doc = normalizeMapDocument(candidate.doc, { mode: 'strict' });
        const trustedWriter = candidate.writerCapability === 'visual-metadata-v3';
        const protectedUpdate = candidate.operation !== 'create' && !trustedWriter;
        entries.push({
          doc,
          revision: candidate.revision as number,
          queuedAt: candidate.queuedAt,
          ...(candidate.operation ? { operation: candidate.operation as 'create' | 'update' } : {}),
          ...(protectedUpdate || (candidate.operation === 'create' && candidate.uncertainCreate === true) ? { status: 'conflict' as const } : candidate.status ? { status: candidate.status as 'queued' | 'conflict' } : {}),
          ...(candidate.operation === 'create' && candidate.uncertainCreate === true ? { uncertainCreate: true as const } : {}),
          ...(trustedWriter ? { writerCapability: 'visual-metadata-v3' as const } : {}),
        });
      } catch {
        rejected = true;
      }
    }
    if (rejected) quarantineStorageValue(key, raw);
    return entries;
  } catch {
    return [];
  }
}

export function savePendingSync(entries: PendingMapSync[], scope?: string | null): StorageWriteResult {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(scopedKey(OUTBOX_KEY, scope));
      return { ok: true };
    }
    localStorage.setItem(scopedKey(OUTBOX_KEY, scope), JSON.stringify(entries));
    return { ok: true };
  } catch (error) {
    return failedStorageWrite(error);
  }
}

export function getStorageUsage(): {
  usedBytes: number;
  usedFormatted: string;
  maxBytes: number;
  percent: number;
  isWarning: boolean;
} {
  const quotaRaw = Number.parseInt(import.meta.env.VITE_STORAGE_QUOTA_BYTES ?? '', 10);
  const maxBytes = Number.isFinite(quotaRaw) && quotaRaw > 0 ? quotaRaw : Number.MAX_SAFE_INTEGER;
  try {
    let totalBytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        const val = localStorage.getItem(key) ?? '';
        totalBytes += (key.length + val.length) * 2; // UTF-16 approx
      }
    }
    const percent = maxBytes === Number.MAX_SAFE_INTEGER ? 0 : Math.min(100, Math.round((totalBytes / maxBytes) * 100));
    const usedFormatted =
      totalBytes > 1024 * 1024
        ? `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.round(totalBytes / 1024)} KB`;

    return {
      usedBytes: totalBytes,
      usedFormatted,
      maxBytes,
      percent,
      isWarning: maxBytes !== Number.MAX_SAFE_INTEGER && percent >= 80,
    };
  } catch {
    const maxBytes = Number.MAX_SAFE_INTEGER;
    return {
      usedBytes: 0,
      usedFormatted: '0 KB',
      maxBytes,
      percent: 0,
      isWarning: false,
    };
  }
}
