// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentFromTemplate } from './templates';
import {
  loadDocuments,
  loadPendingSync,
  loadTrash,
  saveDocuments,
  savePendingSync,
  saveTrash,
} from './storage';

describe('scoped local workspace storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('keeps each authenticated user cache isolated', () => {
    const aliceDoc = createDocumentFromTemplate('Mind Map');
    const bobDoc = createDocumentFromTemplate('Project Plan');

    saveDocuments([aliceDoc], 'user-alice');
    saveTrash([bobDoc], 'user-bob');

    expect(loadDocuments('user-alice', { seed: false })).toEqual([aliceDoc]);
    expect(loadDocuments('user-bob', { seed: false })).toEqual([]);
    expect(loadTrash('user-alice')).toEqual([]);
    expect(loadTrash('user-bob')).toEqual([bobDoc]);
    expect(window.localStorage.getItem('peta-community-documents-v1')).toBeNull();
  });

  it('does not seed authenticated cache when no snapshot exists', () => {
    expect(loadDocuments('new-user', { seed: false })).toEqual([]);
    expect(window.localStorage.getItem('peta-community-documents-v1:new-user')).toBeNull();
  });

  it('restores long labels and notes from cached documents and queued drafts', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    const longText = 'Catatan perjalanan dan rencana usaha. '.repeat(20);
    doc.nodes[0]!.label = longText;
    doc.nodes[0]!.notes = longText;
    saveDocuments([doc], 'long-text');
    savePendingSync([{ doc, revision: 1, queuedAt: new Date().toISOString(), operation: 'update', status: 'queued', writerCapability: 'visual-metadata-v3' }], 'long-text');
    expect(loadDocuments('long-text', { seed: false })).toEqual([doc]);
    expect(loadPendingSync('long-text')[0]?.doc).toEqual(doc);
    expect(Object.keys(window.localStorage).some((key) => key.includes('quarantine'))).toBe(false);
  });

  it('persists pending sync entries per user and clears the queue deliberately', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    savePendingSync([{
      doc,
      revision: 4,
      queuedAt: '2026-09-01T00:00:00.000Z',
      operation: 'update',
    }], 'user-alice');

    expect(loadPendingSync('user-alice')).toMatchObject([{
      revision: 4,
      operation: 'update',
      doc: { mapId: doc.mapId },
    }]);
    expect(loadPendingSync('user-bob')).toEqual([]);

    savePendingSync([], 'user-alice');
    expect(loadPendingSync('user-alice')).toEqual([]);
  });

  it('keeps a conflict entry durable until it is explicitly resolved', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    savePendingSync([{
      doc,
      revision: 9,
      queuedAt: '2026-09-01T00:00:00.000Z',
      operation: 'update',
      status: 'conflict',
    }], 'user-alice');

    expect(loadPendingSync('user-alice')).toMatchObject([{
      revision: 9,
      status: 'conflict',
      doc: { mapId: doc.mapId },
    }]);
  });

  it.each([undefined, 'visual-metadata-v1', 'visual-metadata-v2'])('retains untrusted %s update drafts as conflicts without promoting their writer', (writerCapability) => {
    const doc = createDocumentFromTemplate('Mind Map');
    doc.nodes[0]!.label = 'Draft lama yang belum tersimpan';
    const key = 'peta-community-sync-outbox-v1:user-alice';
    window.localStorage.setItem(key, JSON.stringify([{ doc, revision: 5, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'update', status: 'queued', ...(writerCapability ? { writerCapability } : {}) }]));
    const entries = loadPendingSync('user-alice');
    expect(entries[0]).toMatchObject({ doc, status: 'conflict' });
    expect(entries[0]!.writerCapability).toBeUndefined();
    savePendingSync(entries, 'user-alice');
    expect(loadPendingSync('user-alice')[0]).toMatchObject({ doc, status: 'conflict' });
    expect(window.localStorage.getItem(key)).toContain('Draft lama yang belum tersimpan');
    expect([...Object.keys(window.localStorage)].some((name) => name.includes('quarantine'))).toBe(false);
  });

  it('replays a proven v3 writer marker and keeps legacy creates safe as new documents', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    savePendingSync([{ doc, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'update', status: 'queued', writerCapability: 'visual-metadata-v3' }], 'current');
    expect(loadPendingSync('current')[0]).toMatchObject({ status: 'queued', writerCapability: 'visual-metadata-v3' });
    savePendingSync([{ doc, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'create', status: 'queued' }], 'legacy-create');
    expect(loadPendingSync('legacy-create')[0]).toMatchObject({ operation: 'create', status: 'queued' });
  });

  it.each([saveDocuments, saveTrash])('acknowledges a failed document write without reporting success', (write) => {
    const doc = createDocumentFromTemplate('Mind Map');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(write([doc], 'user-alice')).toEqual({ ok: false, reason: 'quota' });
  });

  it('drops an oversized document mirror so a later outbox draft can still be stored', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    const nativeSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.includes('documents-v1')) throw new DOMException('full', 'QuotaExceededError');
      nativeSet.call(this, key, value);
    });
    expect(saveDocuments([doc], 'user-alice')).toEqual({ ok: false, reason: 'quota' });
    expect(window.localStorage.getItem('peta-community-documents-v1:user-alice')).toBeNull();
    expect(savePendingSync([{
      doc,
      revision: 1,
      queuedAt: '2026-10-18T00:00:00.000Z',
      operation: 'update',
      status: 'queued',
      writerCapability: 'visual-metadata-v3',
    }], 'user-alice')).toEqual({ ok: true });
  });

  it('reports separate outbox set and clear failures while retaining the previous durable draft', () => {
    const doc = createDocumentFromTemplate('Mind Map');
    const entry = { doc, revision: 1, queuedAt: '2026-10-18T00:00:00.000Z', operation: 'create' as const, status: 'conflict' as const, uncertainCreate: true as const };
    expect(savePendingSync([entry], 'user-alice')).toEqual({ ok: true });
    const raw = window.localStorage.getItem('peta-community-sync-outbox-v1:user-alice');
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    expect(savePendingSync([{ ...entry, revision: 2 }], 'user-alice')).toEqual({ ok: false, reason: 'unavailable' });
    expect(window.localStorage.getItem('peta-community-sync-outbox-v1:user-alice')).toBe(raw);
    set.mockRestore();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    expect(savePendingSync([], 'user-alice')).toEqual({ ok: false, reason: 'unavailable' });
    expect(loadPendingSync('user-alice')).toMatchObject([{ status: 'conflict', uncertainCreate: true, operation: 'create', revision: 1 }]);
  });
});
