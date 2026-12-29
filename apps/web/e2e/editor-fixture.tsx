import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { createRoot, type LayoutType, type MapDocument } from '@peta/document-schema';
import { addChild, addSibling, renameNode } from '@peta/editor-core';
import { layoutAfterNodeCreate, layoutAfterNodeGeometryChange, layoutDocument } from '@peta/layout-engine';
import { Editor } from '../src/components/Editor';
import { ToastContainer, type ToastMessage } from '../src/components/Toast';
import '../src/styles.css';

const STORAGE_KEY = 'peta-editor-e2e-fixture';

function buildFixture(layout: LayoutType, preview: boolean): MapDocument {
  const title = preview ? 'Perpustakaan Orbit' : 'UAT Terisolasi';
  const mapId = preview ? 'map_demo_orbit' : 'map_e2e_isolated';
  const labels = preview ? ['Koleksi buku', 'Ruang baca', 'Klub cerita', 'Layanan keliling'] : ['Cabang 1', 'Cabang 2', 'Cabang 3', 'Cabang 4'];
  let document = layoutDocument(createRoot(mapId, title), layout);
  const rootId = document.nodes[0]!.id;
  let previousId = '';
  for (let index = 0; index < labels.length; index += 1) {
    const result = index === 0 ? addChild(document, rootId) : addSibling(document, previousId);
    document = layoutAfterNodeCreate(result.document, result.selectedId);
    document = renameNode(document, result.selectedId, labels[index]!);
    document = layoutAfterNodeGeometryChange(document, result.selectedId);
    previousId = result.selectedId;
  }
  return document;
}

function readFixture(layout: LayoutType, preview: boolean, storageKey: string): MapDocument {
  const params = new URLSearchParams(window.location.search);
  if (params.get('reset') === '1') window.localStorage.removeItem(storageKey);
  const stored = window.localStorage.getItem(storageKey);
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as MapDocument;
      if (parsed.layout === layout) return parsed;
    } catch {
      window.localStorage.removeItem(storageKey);
    }
  }
  return buildFixture(layout, preview);
}

function Fixture() {
  const params = new URLSearchParams(window.location.search);
  const preview = import.meta.env.VITE_LOCAL_PREVIEW === '1' || params.get('preview') === '1';
  const storageKey = preview ? 'peta-community-demo-v1' : STORAGE_KEY;
  const requestedLayout = params.get('layout');
  const layout: LayoutType = requestedLayout === 'org_chart' || requestedLayout === 'list' ? requestedLayout : 'mindmap';
  const [document, setDocument] = useState(() => readFixture(layout, preview, storageKey));
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [storageError, setStorageError] = useState<string | undefined>();
  const showToast = useCallback((text: string) => {
    setToast({ id: String(Date.now()), text, tone: 'info' });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const updateDocument = (nextDocument: MapDocument) => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(nextDocument));
      setStorageError(undefined);
    } catch {
      setStorageError('Penyimpanan browser gagal. Perubahan hanya ada di tab ini.');
    }
    setDocument(nextDocument);
  };

  window.__PETA_EDITOR_E2E__ = {
    getDocument: () => document,
    clear: () => window.localStorage.removeItem(storageKey),
  };

  return (
    <>
      {preview && (
        <div role="note" style={{ position: 'fixed', top: 58, left: 12, zIndex: 100, padding: '6px 12px', borderRadius: 8, background: '#1e293b', color: '#fff', fontSize: 12, pointerEvents: 'none' }}>
          Contoh fiktif
        </div>
      )}
      <Editor
        doc={document}
        localPreview={preview}
        onChange={updateDocument}
        onShowToast={showToast}
        serverConnected={false}
        syncState="idle"
        {...(storageError ? { localPersistenceError: storageError } : {})}
        readOnly={params.get('readOnly') === '1'}
        viewportOwnerId="e2e-fixture"
      />
      <ToastContainer toasts={toast ? [toast] : []} />
    </>
  );
}

declare global {
  interface Window {
    __PETA_EDITOR_E2E__: {
      getDocument: () => MapDocument;
      clear: () => void;
    };
  }
}

createReactRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
