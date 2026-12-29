import { useId } from 'react';
import {
  computeDocumentSceneBounds,
  computeNodeRenderDimensions,
  computeNodeTextLayout,
  resolveEdgeColor,
  resolveFreeConnectorGeometry,
  resolveMapVisualTokens,
  resolveNodeEdgeColor,
  resolveHierarchyConnectorGeometry,
  resolveHierarchyLineStyle,
  hierarchyLineDasharray,
  hierarchyLineHaloWidth,
  HIERARCHY_ARROW_MARKER,
  resolveNodeVisualStyle,
  type MapDocument,
  type MapNode,
} from '@peta/document-schema';
import { StoredDrawingMark, StoredNodeShape } from './StoredSvgRenderer';
import { useMapColorMode, type MapColorMode } from './useMapColorMode';

function previewVisibleNodes(doc: MapDocument): MapNode[] {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  return doc.nodes.filter((node) => {
    const visited = new Set<string>();
    let cursor = node;
    while (cursor.parentId) {
      if (visited.has(cursor.id)) return false;
      visited.add(cursor.id);
      const parent = byId.get(cursor.parentId);
      if (!parent || parent.collapsed) return false;
      cursor = parent;
    }
    return true;
  });
}

export function MiniPreview({ doc, colorMode }: { doc: MapDocument; colorMode?: MapColorMode }) {
  const resolvedColorMode = useMapColorMode(colorMode);
  const tokens = resolveMapVisualTokens(doc.theme, resolvedColorMode);
  const id = useId().replaceAll(':', '');
  const gridId = `mini-grid-${id}`;
  const arrowMarkerId = `mini-arrow-${id}`;
  const hierarchyArrowMarkerId = `mini-hierarchy-arrow-${id}`;
  const nodes = previewVisibleNodes(doc);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const scene = computeDocumentSceneBounds(doc, { visibleOnly: true, includeDrawings: true, includeConnectors: true, padding: 32 });
  const width = Math.max(300, scene.width);
  const height = Math.max(180, scene.height);
  const vx = (scene.minX + scene.maxX - width) / 2;
  const vy = (scene.minY + scene.maxY - height) / 2;

  return (
    <svg
      className={`mini-preview map-theme-${doc.theme || 'minimal'}`}
      data-preview-theme={doc.theme || 'minimal'}
      data-color-mode={resolvedColorMode}
      viewBox={`${vx} ${vy} ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', width: '100%', height: '100%', background: tokens.canvas, pointerEvents: 'none' }}
    >
      <defs>
        <pattern id={gridId} width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill={tokens.grid} opacity="0.2" />
        </pattern>
        <marker id={arrowMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke" />
        </marker>
        <marker id={hierarchyArrowMarkerId} data-hierarchy-marker="" markerWidth={HIERARCHY_ARROW_MARKER.width} markerHeight={HIERARCHY_ARROW_MARKER.height} refX={HIERARCHY_ARROW_MARKER.refX} refY={HIERARCHY_ARROW_MARKER.refY} orient="auto" markerUnits="strokeWidth">
          <path d={HIERARCHY_ARROW_MARKER.path} fill="context-stroke" />
        </marker>
      </defs>
      <rect data-preview-canvas="" x={vx} y={vy} width={width} height={height} fill={tokens.canvas} />
      <rect x={vx} y={vy} width={width} height={height} fill={`url(#${gridId})`} />

      {nodes.map((node) => {
        const parent = node.parentId ? byId.get(node.parentId) : undefined;
        if (!parent) return null;
        const line = resolveHierarchyLineStyle(doc, node);
        const geometry = resolveHierarchyConnectorGeometry(parent, node, doc.layout, line);
        return (
          <g key={`edge-${node.id}`} data-preview-edge={node.id} data-line-path={line.path} data-line-pattern={line.pattern}>
            <path d={geometry.path} fill="none" stroke={tokens.edgeHalo} strokeWidth={hierarchyLineHaloWidth(line)} strokeLinecap="round" strokeLinejoin="round" />
            <path data-hierarchy-line="" data-hierarchy-node-id={node.id} d={geometry.path} fill="none" stroke={resolveNodeEdgeColor(parent, tokens)} strokeWidth={line.width} strokeDasharray={hierarchyLineDasharray(line)} strokeLinecap="round" strokeLinejoin="round" markerEnd={line.arrow ? `url(#${hierarchyArrowMarkerId})` : undefined} />
          </g>
        );
      })}

      {(doc.connectors ?? []).map((connector) => {
        const source = byId.get(connector.sourceId);
        const target = byId.get(connector.targetId);
        if (!source || !target) return null;
        const geometry = resolveFreeConnectorGeometry(source, target);
        return (
          <g key={connector.id}>
            <path d={geometry.path} fill="none" stroke={resolveEdgeColor(connector.color, tokens)} strokeWidth="2.4" strokeDasharray={connector.dashed ? '7 6' : undefined} markerEnd={connector.arrow ? `url(#${arrowMarkerId})` : undefined} />
            {connector.label && <text x={geometry.label.x} y={geometry.label.y} textAnchor="middle" fill={tokens.connectorLabel} fontSize="12">{connector.label}</text>}
          </g>
        );
      })}

      {(doc.drawings ?? []).map((drawing) => <StoredDrawingMark key={drawing.id} surface="viewer" drawing={drawing} arrowMarkerId={arrowMarkerId} />)}

      {nodes.map((node) => {
        const dimensions = computeNodeRenderDimensions(node);
        const text = computeNodeTextLayout(node, { width: dimensions.width, minHeight: dimensions.baseHeight });
        const visual = resolveNodeVisualStyle(node, tokens);
        const attachments = [...(node.attachments ?? [])].sort((first, second) => first.order - second.order);
        const mediaTop = dimensions.baseHeight + 6;
        return (
          <g key={node.id} data-preview-node={node.id} transform={`translate(${node.x - dimensions.width / 2}, ${node.y - dimensions.height / 2})`}>
            <StoredNodeShape
              surface="viewer"
              shape={node.style.shape}
              x={0}
              y={0}
              width={dimensions.width}
              height={dimensions.baseHeight}
              fill={node.style.shape === 'underline' ? 'transparent' : visual.surfaceColor}
              stroke={visual.borderColor}
              strokeWidth={visual.strokeWidth}
            />
            <text x={text.centerX} y={text.firstBaseline} textAnchor="middle" dominantBaseline="central" fontFamily="Plus Jakarta Sans, Inter, Arial, sans-serif" fontSize={text.fontSize} fontWeight={visual.fontWeight} fill={visual.textColor}>
              {text.lines.map((line, index) => <tspan key={index} x={text.centerX} y={text.firstBaseline + index * text.lineHeight}>{line || ' '}</tspan>)}
            </text>
            {attachments.length > 0 && (
              <g>
                <rect y={mediaTop} width={dimensions.width} height="56" rx="8" fill={tokens.attachmentSurface} stroke={tokens.attachmentBorder} />
                <text x="10" y={mediaTop + 21} fontSize="11" fontWeight="700" fill={tokens.text}>{(attachments[0]?.originalName || (attachments[0]?.kind === 'image' ? 'Gambar' : 'Dokumen')).slice(0, 32)}</text>
                <text x="10" y={mediaTop + 39} fontSize="10" fill={tokens.muted}>{attachments.length > 1 ? `${attachments.length} lampiran` : attachments[0]?.mimeType || 'Lampiran'}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
