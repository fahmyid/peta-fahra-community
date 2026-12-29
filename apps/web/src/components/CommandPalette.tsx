import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Brackets, Crosshair, Focus, GitBranch, LayoutPanelTop, Maximize2, Network, Pencil, Plus, Search, X } from 'lucide-react';
import type { MapDocument } from '@peta/document-schema';
import type { OutlineMoveKind } from '@peta/editor-core';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { normalizeSearchText, searchDocumentNodes } from '../lib/mapSearch';

interface CommandPaletteProps {
  doc: MapDocument;
  selectedId: string;
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onFit: () => void;
  onActualSize: () => void;
  onZoomSelection: () => void;
  onAddChild: () => void;
  onAddSibling: () => void;
  onEditNode: () => void;
  onToggleProperties: () => void;
  onToggleCollapse: () => void;
  onAutoLayout: () => void;
  onMoveOutline: (kind: OutlineMoveKind) => void;
  onOpenMoveNode: () => void;
  canMoveOutline: (kind: OutlineMoveKind) => boolean;
  canMoveToNode: boolean;
  isReadOnly: boolean;
  canToggleCollapse: boolean;
}

function orderedOutlineNodes(doc: MapDocument) {
  const nodeById = new Map(doc.nodes.map((node) => [node.id, node]));
  const byParent = new Map<string | null, typeof doc.nodes>();
  const compare = (left: (typeof doc.nodes)[number], right: (typeof doc.nodes)[number]) =>
    left.order - right.order || left.id.localeCompare(right.id);

  for (const node of doc.nodes) {
    const parentKey = node.parentId && nodeById.has(node.parentId) ? node.parentId : null;
    const siblings = byParent.get(parentKey) ?? [];
    siblings.push(node);
    byParent.set(parentKey, siblings);
  }
  byParent.forEach((siblings) => siblings.sort(compare));

  const ordered: Array<{ node: (typeof doc.nodes)[number]; level: number }> = [];
  const visited = new Set<string>();
  const visit = (node: (typeof doc.nodes)[number], level: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push({ node, level });
    for (const child of byParent.get(node.id) ?? []) visit(child, level + 1);
  };

  for (const root of byParent.get(null) ?? []) visit(root, 1);
  for (const remaining of [...doc.nodes].sort(compare)) visit(remaining, 1);
  return ordered;
}

export function CommandPalette({
  doc,
  selectedId,
  onClose,
  onSelectNode,
  onFit,
  onActualSize,
  onZoomSelection,
  onAddChild,
  onAddSibling,
  onEditNode,
  onToggleProperties,
  onToggleCollapse,
  onAutoLayout,
  onMoveOutline,
  onOpenMoveNode,
  canMoveOutline,
  canMoveToNode,
  isReadOnly,
  canToggleCollapse,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const restoreFocusRef = useRef(true);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(onClose, restoreFocusRef);
  const listboxId = useId();
  const normalizedQuery = normalizeSearchText(query);
  const commands = useMemo(() => [
    { id: 'add-child', label: 'Tambah node anak', detail: 'Buat node di bawah pilihan', shortcut: 'Tab', icon: Plus, action: onAddChild, disabled: isReadOnly },
    { id: 'add-sibling', label: 'Tambah node saudara', detail: 'Buat node sejajar dengan pilihan', shortcut: 'Enter', icon: Network, action: onAddSibling, disabled: isReadOnly },
    { id: 'edit-node', label: 'Edit label node', detail: 'Ubah teks node terpilih', shortcut: 'F2', icon: Pencil, action: onEditNode, disabled: isReadOnly },
    { id: 'move-to', label: 'Pindahkan ke node…', detail: 'Pilih induk baru tanpa drag', shortcut: '', icon: GitBranch, action: onOpenMoveNode, disabled: isReadOnly || !canMoveToNode },
    { id: 'indent', label: 'Jadikan anak cabang sebelumnya', detail: 'Masukkan pilihan satu tingkat', shortcut: 'Alt+→', icon: ArrowRight, action: () => onMoveOutline('indent'), disabled: isReadOnly || !canMoveOutline('indent') },
    { id: 'outdent', label: 'Naikkan satu tingkat', detail: 'Keluarkan pilihan dari induknya', shortcut: 'Alt+←', icon: ArrowLeft, action: () => onMoveOutline('outdent'), disabled: isReadOnly || !canMoveOutline('outdent') },
    { id: 'move-before', label: 'Pindah sebelum saudara', detail: 'Geser pilihan ke atas dalam urutan', shortcut: 'Alt+↑', icon: ArrowUp, action: () => onMoveOutline('before'), disabled: isReadOnly || !canMoveOutline('before') },
    { id: 'move-after', label: 'Pindah sesudah saudara', detail: 'Geser pilihan ke bawah dalam urutan', shortcut: 'Alt+↓', icon: ArrowDown, action: () => onMoveOutline('after'), disabled: isReadOnly || !canMoveOutline('after') },
    { id: 'properties', label: 'Buka atau tutup properti', detail: 'Ubah gaya, catatan, dan lampiran', shortcut: 'P', icon: LayoutPanelTop, action: onToggleProperties, disabled: false },
    { id: 'collapse', label: 'Sembunyikan atau tampilkan sub-node', detail: 'Atur cabang pilihan', shortcut: '[ / ]', icon: Brackets, action: onToggleCollapse, disabled: !canToggleCollapse || isReadOnly },
    { id: 'layout', label: 'Rapikan peta', detail: 'Susun ulang seluruh peta', shortcut: '⌘ / Ctrl + J', icon: Maximize2, action: onAutoLayout, disabled: isReadOnly },
    { id: 'fit', label: 'Muat seluruh peta', detail: 'Sesuaikan seluruh map ke layar', shortcut: '0', icon: Maximize2, action: onFit, disabled: false },
    { id: 'actual-size', label: 'Zoom 100%', detail: 'Kembalikan ukuran kanvas', shortcut: '', icon: Crosshair, action: onActualSize, disabled: false },
    { id: 'focus-selection', label: 'Fokus node terpilih', detail: 'Pusatkan node pilihan', shortcut: '', icon: Focus, action: onZoomSelection, disabled: false },
  ], [canMoveOutline, canMoveToNode, canToggleCollapse, isReadOnly, onActualSize, onAddChild, onAddSibling, onAutoLayout, onEditNode, onFit, onMoveOutline, onOpenMoveNode, onToggleCollapse, onToggleProperties, onZoomSelection]);
  const matchingCommands = useMemo(() => commands.filter((command) => {
    if (!normalizedQuery) return true;
    return `${command.label} ${command.detail} ${command.shortcut}`.toLocaleLowerCase('id-ID').includes(normalizedQuery);
  }), [commands, normalizedQuery]);
  const nodes = useMemo(() => {
    const matches = new Map(searchDocumentNodes(doc, normalizedQuery).map((match) => [match.nodeId, match]));
    return orderedOutlineNodes(doc)
      .filter(({ node }) => !normalizedQuery || matches.has(node.id))
      .map((entry) => ({ ...entry, match: matches.get(entry.node.id) }));
  }, [doc, normalizedQuery]);

  const paletteItems = useMemo(() => [
    ...matchingCommands.map((command) => ({
      key: `command:${command.id}`,
      disabled: command.disabled,
      action: command.action,
    })),
    ...nodes.map(({ node }) => ({
      key: `node:${node.id}`,
      disabled: false,
      action: () => onSelectNode(node.id),
    })),
  ], [matchingCommands, nodes, onSelectNode]);
  const selectableItems = useMemo(
    () => paletteItems.filter((item) => !item.disabled),
    [paletteItems],
  );
  const resolvedActiveKey = selectableItems.some((item) => item.key === activeKey)
    ? activeKey
    : (selectableItems[0]?.key ?? null);
  const optionIdByKey = useMemo(
    () => new Map(paletteItems.map((item, index) => [item.key, `${listboxId}-option-${index}`])),
    [listboxId, paletteItems],
  );

  useEffect(() => {
    if (activeKey !== resolvedActiveKey) setActiveKey(resolvedActiveKey);
  }, [activeKey, resolvedActiveKey]);

  useEffect(() => {
    if (!resolvedActiveKey) return;
    const activeOption = document.getElementById(optionIdByKey.get(resolvedActiveKey) ?? '');
    activeOption?.scrollIntoView?.({ block: 'nearest' });
  }, [optionIdByKey, resolvedActiveKey]);

  const run = (action: () => void) => {
    restoreFocusRef.current = false;
    action();
    onClose();
  };

  const moveActive = (direction: 1 | -1) => {
    if (selectableItems.length === 0) return;
    const currentIndex = selectableItems.findIndex((item) => item.key === resolvedActiveKey);
    const nextIndex = currentIndex < 0
      ? (direction === 1 ? 0 : selectableItems.length - 1)
      : (currentIndex + direction + selectableItems.length) % selectableItems.length;
    setActiveKey(selectableItems[nextIndex]!.key);
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (
      (event.key === 'Home' || event.key === 'End')
      && (!query || event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault();
      const item = event.key === 'Home' ? selectableItems[0] : selectableItems.at(-1);
      if (item) setActiveKey(item.key);
      return;
    }
    if (event.key === 'Enter') {
      const item = selectableItems.find((candidate) => candidate.key === resolvedActiveKey);
      if (!item) return;
      event.preventDefault();
      run(item.action);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div ref={dialogRef} className="modal-card command-palette" role="dialog" aria-modal="true" aria-labelledby="command-palette-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h3 id="command-palette-title">Cari node dan perintah</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup pencarian"><X size={16} /></button>
        </div>
        <label className="command-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Cari node atau perintah</span>
          <input
            data-autofocus
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={paletteItems.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={resolvedActiveKey ? optionIdByKey.get(resolvedActiveKey) : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Cari node atau perintah..."
          />
        </label>
        <div
          id={listboxId}
          className="command-results"
          role={paletteItems.length > 0 ? 'listbox' : undefined}
          aria-label={paletteItems.length > 0 ? 'Hasil pencarian' : undefined}
        >
          {matchingCommands.length > 0 ? (
            <section className="command-section" role="group" aria-labelledby="command-section-title">
              <h4 id="command-section-title">Perintah</h4>
              {matchingCommands.map((command) => {
                const Icon = command.icon;
                const key = `command:${command.id}`;
                return (
                  <button
                    key={command.id}
                    id={optionIdByKey.get(key)}
                    className="command-result"
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={resolvedActiveKey === key}
                    aria-disabled={command.disabled || undefined}
                    disabled={command.disabled}
                    onPointerMove={() => setActiveKey(key)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => run(command.action)}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span><strong>{command.label}</strong><small>{command.detail}</small></span>
                    {command.shortcut && <kbd>{command.shortcut}</kbd>}
                  </button>
                );
              })}
            </section>
          ) : null}
          {nodes.length > 0 ? (
            <section className="command-section" role="group" aria-labelledby="node-section-title">
              <h4 id="node-section-title">Node</h4>
              {nodes.map(({ node, level, match }) => {
                const key = `node:${node.id}`;
                return (
                  <button
                    key={node.id}
                    id={optionIdByKey.get(key)}
                    className="command-result command-node-result"
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-label={`${node.label || 'Node tanpa judul'}, tingkat ${level}${match && match.field !== 'label' ? `, ${match.excerpt}` : ''}`}
                    aria-describedby={match ? `${optionIdByKey.get(key)}-path` : undefined}
                    aria-selected={resolvedActiveKey === key}
                    aria-current={node.id === selectedId ? 'true' : undefined}
                    style={{ paddingInlineStart: `${Math.min(76, 12 + (level - 1) * 16)}px` }}
                    onPointerMove={() => setActiveKey(key)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => run(() => onSelectNode(node.id))}
                  >
                    <span className="command-node-copy">
                      <strong>{node.label || 'Node tanpa judul'}</strong>
                      {match ? <small id={`${optionIdByKey.get(key)}-path`}>{match.path}</small> : null}
                      {match && match.field !== 'label' ? <small>{match.field === 'notes' ? 'Catatan' : 'Lampiran'}: {match.excerpt}</small> : null}
                    </span><small>Tingkat {level}</small>
                  </button>
                );
              })}
            </section>
          ) : null}
          {paletteItems.length === 0 ? (
            <p className="command-empty" role="status">Tidak ada node atau perintah yang cocok.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
