import { useState } from 'react';
import { Map as MapIcon, X } from 'lucide-react';
import type { MapDocument, Point } from '@peta/document-schema';

interface Bounds { x: number; y: number; width: number; height: number }

export function ReadonlyMapMinimap({ doc, bounds, visibleIds, viewport, pan, onNavigate }: {
  doc: MapDocument;
  bounds: Bounds;
  visibleIds: ReadonlySet<string>;
  viewport: Bounds;
  pan: Point;
  onNavigate: (point: Point) => void;
}) {
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches);
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const step = (x: number, y: number) => onNavigate({ x: pan.x + viewport.width * x, y: pan.y + viewport.height * y });
  return <div className={`readonly-map-minimap ${open ? 'is-open' : ''}`}>
    <button type="button" className="readonly-map-minimap-toggle" aria-label={open ? 'Tutup minimap' : 'Buka minimap'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={18} /> : <MapIcon size={18} />}<span>Minimap</span></button>
    {open && <div className="readonly-map-minimap-body">
      <svg className="readonly-map-minimap-surface" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="168" height="104" role="group" tabIndex={0} aria-label="Navigasi minimap. Klik lokasi atau gunakan tombol panah; Home untuk pusat peta." onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const scale = Math.min(rect.width / bounds.width, rect.height / bounds.height);
        if (scale <= 0) return;
        const offsetX = (rect.width - bounds.width * scale) / 2;
        const offsetY = (rect.height - bounds.height * scale) / 2;
        onNavigate({ x: bounds.x + Math.max(0, Math.min(bounds.width, (event.clientX - rect.left - offsetX) / scale)), y: bounds.y + Math.max(0, Math.min(bounds.height, (event.clientY - rect.top - offsetY) / scale)) });
      }} onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === 'ArrowLeft') step(-0.25, 0);
        else if (event.key === 'ArrowRight') step(0.25, 0);
        else if (event.key === 'ArrowUp') step(0, -0.25);
        else if (event.key === 'ArrowDown') step(0, 0.25);
        else if (event.key === 'Home') onNavigate({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}>
        <rect x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} fill="var(--map-canvas-bg)" />
        {doc.nodes.filter((node) => visibleIds.has(node.id)).map((node) => {
          const parent = node.parentId ? byId.get(node.parentId) : null;
          return <g key={node.id}>{parent && visibleIds.has(parent.id) && <line x1={parent.x} y1={parent.y} x2={node.x} y2={node.y} stroke="var(--text-secondary)" vectorEffect="non-scaling-stroke" />}<circle cx={node.x} cy={node.y} r={Math.max(bounds.width / 100, 8)} fill={node.style.color} /></g>;
        })}
        <rect className="readonly-map-minimap-viewport" x={viewport.x} y={viewport.y} width={viewport.width} height={viewport.height} fill="var(--accent-primary)" fillOpacity="0.12" stroke="var(--border-focus)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <p>Klik untuk berpindah. Tombol panah untuk menggeser.</p>
    </div>}
  </div>;
}
