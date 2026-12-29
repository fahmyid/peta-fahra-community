import { useMemo, useState } from 'react';
import { GitBranch, Search } from 'lucide-react';
import type { MapDocument } from '@peta/document-schema';
import { canReparent } from '@peta/editor-core';
import { DialogShell } from './DialogShell';

interface MoveNodeDialogProps {
  doc: MapDocument;
  selectedId: string;
  onClose: () => void;
  onMove: (parentId: string) => void;
}

export function MoveNodeDialog({ doc, selectedId, onClose, onMove }: MoveNodeDialogProps) {
  const [query, setQuery] = useState('');
  const selectedNode = doc.nodes.find((node) => node.id === selectedId);
  const normalizedQuery = query.trim().toLocaleLowerCase('id-ID');
  const candidates = useMemo(() => doc.nodes
    .filter((node) => (
      node.id !== selectedId
      && node.id !== selectedNode?.parentId
      && canReparent(doc, selectedId, node.id)
      && (!normalizedQuery || node.label.toLocaleLowerCase('id-ID').includes(normalizedQuery))
    ))
    .sort((left, right) => left.label.localeCompare(right.label, 'id-ID') || left.id.localeCompare(right.id)),
  [doc, normalizedQuery, selectedId, selectedNode?.parentId]);

  return (
    <DialogShell
      title="Pindahkan cabang"
      className="move-node-dialog"
      descriptionId="move-node-description"
      closeLabel="Tutup pemindahan cabang"
      onClose={onClose}
      footer={<button className="btn" onClick={onClose}>Batal</button>}
    >
      <div className="modal-body">
        <p id="move-node-description" className="modal-description">
          Pilih node yang akan menjadi induk baru untuk <strong>{selectedNode?.label || 'node tanpa judul'}</strong>.
        </p>
        <label className="command-search move-node-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Cari calon induk</span>
          <input
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari node tujuan..."
          />
        </label>
        {candidates.length > 0 ? (
          <div className="move-node-results" aria-label="Calon induk baru">
            {candidates.map((candidate) => {
              const childCount = doc.nodes.filter((node) => node.parentId === candidate.id).length;
              return (
                <button key={candidate.id} type="button" onClick={() => onMove(candidate.id)}>
                  <GitBranch size={16} aria-hidden="true" />
                  <span>
                    <strong>{candidate.label || 'Node tanpa judul'}</strong>
                    <small>{childCount} cabang langsung</small>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="command-empty" role="status">
            {normalizedQuery ? 'Tidak ada node tujuan yang cocok.' : 'Tidak ada induk lain yang aman untuk cabang ini.'}
          </p>
        )}
      </div>
    </DialogShell>
  );
}
