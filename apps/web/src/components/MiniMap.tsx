import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, MapPin } from 'lucide-react';
import { computeDocumentSceneBounds } from '@peta/document-schema';
import type { Drawing, MapDocument } from '@peta/document-schema';
import { getReadonlyVisibleNodeIds } from './ReadonlyMapCanvas';
import { resolveViewportWorldRect } from '../lib/editorViewport';

interface MiniMapProps {
  doc: MapDocument;
  pan: { x: number; y: number };
  zoom: number;
  containerWidth: number;
  containerHeight: number;
  onNavigate: (newPan: { x: number; y: number }) => void;
  defaultOpen?: boolean;
  expandedNodeIds?: ReadonlySet<string>;
}

export function MiniMap({
  doc,
  pan,
  zoom,
  containerWidth,
  containerHeight,
  onNavigate,
  defaultOpen = true,
  expandedNodeIds,
}: MiniMapProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  useEffect(() => {
    setIsOpen(defaultOpen);
  }, [defaultOpen]);

  if (doc.nodes.length === 0) return null;

  // Keep minimap bounds aligned with editor Fit and export. Hidden descendants
  // are intentionally omitted so a collapsed branch does not make the radar
  // shrink around content the user cannot currently reach.
  const scene = computeDocumentSceneBounds(doc, {
    visibleOnly: true,
    ...(expandedNodeIds ? { expandedNodeIds } : {}),
    includeDrawings: true,
    includeConnectors: true,
    padding: 80,
  });
  const miniNodeIds = new Set(getReadonlyVisibleNodeIds(doc, expandedNodeIds));
  const miniNodes = doc.nodes.filter((node) => miniNodeIds.has(node.id));
  const worldWidth = Math.max(scene.width, 600);
  const worldHeight = Math.max(scene.height, 400);
  const worldCenterX = (scene.minX + scene.maxX) / 2;
  const worldCenterY = (scene.minY + scene.maxY) / 2;
  const minX = worldCenterX - worldWidth / 2;
  const minY = worldCenterY - worldHeight / 2;

  const mapWidth = 180;
  const mapHeight = 110;

  const scale = Math.min(mapWidth / worldWidth, mapHeight / worldHeight);
  const contentOffsetX = (mapWidth - worldWidth * scale) / 2;
  const contentOffsetY = (mapHeight - worldHeight * scale) / 2;

  // Viewport world coordinates
  const viewport = resolveViewportWorldRect(
    { width: containerWidth || 1000, height: containerHeight || 700 },
    pan,
    zoom,
  );

  // Mini-map coordinates
  const toMiniX = (wx: number) => contentOffsetX + (wx - minX) * scale;
  const toMiniY = (wy: number) => contentOffsetY + (wy - minY) * scale;

  const viewMiniX = Math.max(0, Math.min(mapWidth, toMiniX(viewport.x)));
  const viewMiniY = Math.max(0, Math.min(mapHeight, toMiniY(viewport.y)));
  const viewMiniRight = Math.max(0, Math.min(mapWidth, toMiniX(viewport.x + viewport.width)));
  const viewMiniBottom = Math.max(0, Math.min(mapHeight, toMiniY(viewport.y + viewport.height)));
  const viewMiniW = Math.max(0, viewMiniRight - viewMiniX);
  const viewMiniH = Math.max(0, viewMiniBottom - viewMiniY);
  const displayedViewW = Math.min(mapWidth, Math.max(12, viewMiniW));
  const displayedViewH = Math.min(mapHeight, Math.max(10, viewMiniH));
  const displayedViewX = Math.min(mapWidth - displayedViewW, viewMiniX);
  const displayedViewY = Math.min(mapHeight - displayedViewH, viewMiniY);

  const handleMiniMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    // Convert mini-map click to world target center
    const targetWorldX = (clickX - contentOffsetX) / scale + minX;
    const targetWorldY = (clickY - contentOffsetY) / scale + minY;
    onNavigate({ x: targetWorldX, y: targetWorldY });
  };

  const toMiniPoints = (drawing: Drawing) => (drawing.points ?? [])
    .map((point) => `${toMiniX(point.x)},${toMiniY(point.y)}`)
    .join(' ');

  const panBy = (x: number, y: number) => {
    onNavigate({
      x: pan.x + viewport.width * x,
      y: pan.y + viewport.height * y,
    });
  };

  return (
    <div className={`minimap-hud ${isOpen ? 'open' : 'collapsed'}`}>
      <div className="minimap-header">
        <span className="minimap-title">
          <MapPin size={12} aria-hidden="true" /> Radar Navigasi
        </span>
        <button
          className="minimap-toggle-btn"
          onClick={() => setIsOpen((prev) => !prev)}
          title={isOpen ? 'Sembunyikan MiniMap' : 'Tampilkan MiniMap'}
          aria-label={isOpen ? 'Sembunyikan MiniMap' : 'Tampilkan MiniMap'}
        >
          {isOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
        </button>
      </div>

      {isOpen && (
        <div className="minimap-body">
          <svg
            width={mapWidth}
            height={mapHeight}
            className="minimap-svg"
            onClick={handleMiniMapClick}
          >
            <rect width={mapWidth} height={mapHeight} fill="var(--map-canvas-bg)" rx="6" />

            {/* Render mini connecting lines */}
            {miniNodes
              .filter((n) => n.parentId && miniNodeIds.has(n.parentId))
              .map((n) => {
                const parent = doc.nodes.find((p) => p.id === n.parentId);
                if (!parent) return null;
                return (
                  <line
                    key={`line-${n.id}`}
                    x1={toMiniX(parent.x)}
                    y1={toMiniY(parent.y)}
                    x2={toMiniX(n.x)}
                    y2={toMiniY(n.y)}
                    stroke="var(--border-default)"
                    strokeWidth="1"
                    opacity={0.6}
                  />
                );
              })}

            {doc.connectors
              .filter((connector) => connector.sourceId && connector.targetId && miniNodeIds.has(connector.sourceId) && miniNodeIds.has(connector.targetId))
              .map((connector) => {
                const source = doc.nodes.find((node) => node.id === connector.sourceId);
                const target = doc.nodes.find((node) => node.id === connector.targetId);
                if (!source || !target) return null;
                return (
                  <line
                    key={`connector-${connector.id}`}
                    x1={toMiniX(source.x)}
                    y1={toMiniY(source.y)}
                    x2={toMiniX(target.x)}
                    y2={toMiniY(target.y)}
                    stroke={connector.color || 'var(--accent-primary)'}
                    strokeWidth="1.5"
                    strokeDasharray={connector.dashed ? '3 2' : undefined}
                    opacity={0.8}
                  />
                );
              })}

            {doc.drawings.map((drawing) => {
              const points = toMiniPoints(drawing);
              if ((drawing.type === 'freehand' || drawing.type === 'highlighter') && points) {
                return <polyline key={`drawing-${drawing.id}`} points={points} fill="none" stroke={drawing.color} strokeWidth={drawing.type === 'highlighter' ? 3 : 1.5} opacity={drawing.opacity} strokeLinecap="round" />;
              }
              if (drawing.type === 'line' || drawing.type === 'arrow') {
                return <line key={`drawing-${drawing.id}`} x1={toMiniX(drawing.x)} y1={toMiniY(drawing.y)} x2={toMiniX(drawing.x + drawing.width)} y2={toMiniY(drawing.y + drawing.height)} stroke={drawing.color} strokeWidth="1.5" opacity={drawing.opacity} />;
              }
              if (drawing.type === 'ellipse') {
                return <ellipse key={`drawing-${drawing.id}`} cx={toMiniX(drawing.x + drawing.width / 2)} cy={toMiniY(drawing.y + drawing.height / 2)} rx={Math.max(1, Math.abs(drawing.width * scale / 2))} ry={Math.max(1, Math.abs(drawing.height * scale / 2))} fill={drawing.fill || 'none'} stroke={drawing.color} strokeWidth="1" opacity={drawing.opacity} />;
              }
              return <rect key={`drawing-${drawing.id}`} x={toMiniX(Math.min(drawing.x, drawing.x + drawing.width))} y={toMiniY(Math.min(drawing.y, drawing.y + drawing.height))} width={Math.max(1, Math.abs(drawing.width * scale))} height={Math.max(1, Math.abs(drawing.height * scale))} fill={drawing.fill || 'none'} stroke={drawing.color} strokeWidth="1" opacity={drawing.opacity} />;
            })}

            {/* Render mini nodes */}
            {miniNodes.map((n) => (
              <rect
                key={n.id}
                x={toMiniX(n.x) - 4}
                y={toMiniY(n.y) - 2}
                width={8}
                height={4}
                rx={1}
                fill={n.style?.color ?? 'var(--accent-primary)'}
              />
            ))}

            {/* Active Viewport Rectangle */}
            <rect
              x={displayedViewX}
              y={displayedViewY}
              width={displayedViewW}
              height={displayedViewH}
              fill="var(--accent-primary)"
              fillOpacity="0.15"
              stroke="var(--accent-primary)"
              strokeWidth="1.5"
              rx="2"
              pointerEvents="none"
            />
          </svg>
          <div className="minimap-pan-controls" aria-label="Geser tampilan peta">
            <button type="button" onClick={() => panBy(-0.25, 0)} aria-label="Geser tampilan ke kiri"><ChevronLeft size={14} aria-hidden="true" /></button>
            <button type="button" onClick={() => panBy(0, -0.25)} aria-label="Geser tampilan ke atas"><ChevronUp size={14} aria-hidden="true" /></button>
            <button type="button" onClick={() => panBy(0, 0.25)} aria-label="Geser tampilan ke bawah"><ChevronDown size={14} aria-hidden="true" /></button>
            <button type="button" onClick={() => panBy(0.25, 0)} aria-label="Geser tampilan ke kanan"><ChevronRight size={14} aria-hidden="true" /></button>
          </div>
        </div>
      )}
    </div>
  );
}
