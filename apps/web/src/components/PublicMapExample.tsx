import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { computeDocumentSceneBounds, computeNodeDimensions, resolveThemeNodeStyle, type MapDocument, type MapNode, type NodeHierarchy, type VisualRecipeId } from '@peta/document-schema';
import { applyVisualRecipe } from '@peta/editor-core';
import { layoutDocument } from '@peta/layout-engine';
import type { ResolvedColorMode } from '../lib/theme';
import { MiniPreview } from './MiniPreview';

const appearances = [
  { id: 'clean', label: 'Clean', theme: 'minimal', recipe: 'capsule', description: 'Kapsul lembut · garis bersudut bulat' },
  { id: 'paper', label: 'Paper', theme: 'paper', recipe: 'editorial', description: 'Cabang bergaris bawah · garis melengkung' },
  { id: 'blueprint', label: 'Blueprint', theme: 'blueprint', recipe: 'technical', description: 'Kartu persegi · garis siku' },
] as const satisfies readonly { id: string; label: string; theme: string; recipe: VisualRecipeId; description: string }[];

type ExampleAppearance = typeof appearances[number]['id'];

function createExampleDocument(appearance: ExampleAppearance, variant: 'full' | 'access' | 'mobile'): MapDocument {
  const selected = appearances.find((item) => item.id === appearance)!;
  const items: Array<{ id: string; parentId: string | null; order: number; label: string; hierarchy: NodeHierarchy }> = variant === 'mobile' ? [
    { id: 'plan', parentId: null, order: 0, label: 'Rencana', hierarchy: 'root' },
    { id: 'research', parentId: 'plan', order: 0, label: 'Riset', hierarchy: 'branch' },
    { id: 'build', parentId: 'plan', order: 1, label: 'Uji alur', hierarchy: 'branch' },
    { id: 'share', parentId: 'build', order: 0, label: 'Bagikan', hierarchy: 'leaf' },
  ] : [
    { id: 'plan', parentId: null, order: 0, label: 'Rencana peluncuran', hierarchy: 'root' },
    { id: 'research', parentId: 'plan', order: 0, label: 'Pahami kebutuhan', hierarchy: 'branch' },
    { id: 'build', parentId: 'plan', order: 1, label: 'Uji alur utama', hierarchy: 'branch' },
    { id: 'share', parentId: 'plan', order: 2, label: 'Bagikan rencana', hierarchy: 'branch' },
    ...(variant === 'full' ? [
      { id: 'interviews', parentId: 'research', order: 0, label: 'Catatan wawancara', hierarchy: 'leaf' as const },
      { id: 'prototype', parentId: 'build', order: 0, label: 'Prototipe awal', hierarchy: 'leaf' as const },
      { id: 'review', parentId: 'share', order: 0, label: 'Tinjauan tim', hierarchy: 'leaf' as const },
    ] : []),
  ];
  if (variant === 'access') {
    const shortLabels = ['Rencana', 'Riset', 'Uji alur', 'Bagikan'];
    items.forEach((item, index) => { item.label = shortLabels[index]!; });
  }
  const colors = ['#00b8a9', '#8aa1f1', '#f6ad55'];
  const nodes = items.map((item): MapNode => {
    const branchOrder = item.hierarchy === 'leaf' ? items.find((parent) => parent.id === item.parentId)!.order : item.order;
    const style = resolveThemeNodeStyle(selected.theme, item.hierarchy);
    const dimensions = computeNodeDimensions(item.label, style.fontSize, style.shape);
    return {
      id: item.id, parentId: item.parentId, order: item.order, label: item.label,
      x: 0, y: 0, collapsed: false, manual: false,
      style: { ...style, color: colors[branchOrder % colors.length]!, textColor: '#10232b', width: dimensions.width, minHeight: dimensions.minHeight },
    };
  });
  const doc: MapDocument = {
    schemaVersion: 1, mapId: 'public-example', title: 'Rencana peluncuran',
    theme: selected.theme, layout: variant === 'mobile' ? 'org_chart' : 'mindmap', mindmapDirection: 'right',
    nodes, connectors: [], drawings: [], updatedAt: '2026-10-16T00:00:00.000Z',
  };
  const laidOut = layoutDocument(applyVisualRecipe(doc, selected.recipe, nodes.map((node) => node.id)), doc.layout);
  return { ...laidOut, updatedAt: doc.updatedAt };
}

export function PublicMapExample({ colorMode, compact = false }: { colorMode?: ResolvedColorMode; compact?: boolean }) {
  const [appearance, setAppearance] = useState<ExampleAppearance>('clean');
  const [smallViewport, setSmallViewport] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 760px)').matches);
  const [narrowCanvas, setNarrowCanvas] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const selected = appearances.find((item) => item.id === appearance)!;
  const doc = useMemo(() => createExampleDocument(appearance, compact ? 'access' : smallViewport || narrowCanvas ? 'mobile' : 'full'), [appearance, compact, smallViewport, narrowCanvas]);
  const scene = useMemo(() => computeDocumentSceneBounds(doc, { visibleOnly: true, includeDrawings: true, includeConnectors: true, padding: 32 }), [doc]);
  const minimumScale = 12 / Math.min(...doc.nodes.map((node) => node.style.fontSize));

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setSmallViewport(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || compact) return;
    const update = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setNarrowCanvas(width < 740);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [compact]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || compact) return;
    const update = () => setIsOverflowing(element.scrollWidth > element.clientWidth + 1);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc, compact]);
  return (
    <figure className={`public-example${compact ? ' public-example-compact' : ''}`}>
      <figcaption className="public-example-heading">
        <div><span className="public-example-label">Contoh peta</span><strong>Rencana peluncuran</strong></div>
        {!compact ? (
          <div className="public-preview-options" role="group" aria-label="Tampilan contoh peta">
            {appearances.map((item) => (
              <button key={item.id} type="button" aria-label={`Gaya ${item.label}`} aria-pressed={appearance === item.id} onClick={() => setAppearance(item.id)}>
                <Check size={14} aria-hidden="true" className={appearance === item.id ? '' : 'public-check-hidden'} />{item.label}
              </button>
            ))}
          </div>
        ) : null}
      </figcaption>
      <div ref={scrollRef} className="public-example-scroll" tabIndex={isOverflowing ? 0 : undefined} role="img" aria-label="Contoh peta rencana peluncuran: pahami kebutuhan, uji alur utama, dan bagikan rencana.">
        <div className="public-example-canvas" style={compact ? undefined : { minWidth: Math.ceil(Math.max(300, scene.width) * minimumScale), minHeight: Math.ceil(Math.max(180, scene.height) * minimumScale) }}><MiniPreview doc={doc} {...(colorMode ? { colorMode } : {})} /></div>
      </div>
      {!compact ? <div className="public-example-caption"><span aria-live="polite">{selected.description}</span>{isOverflowing ? <span className="public-example-scroll-hint">Geser untuk melihat seluruh peta</span> : null}</div> : null}
    </figure>
  );
}
