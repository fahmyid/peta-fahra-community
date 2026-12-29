import type { Drawing, MapDocument, NodeShape } from '@peta/document-schema';
import {
  NODE_CONNECTOR_PORT_OFFSET,
  HIERARCHY_ARROW_MARKER,
  cloudShapePath,
  resolveFreeConnectorGeometry,
  computeNodeTextLayout,
  computeNodeRenderDimensions,
  computeDocumentSceneBounds,
  normalizeMapDocument,
  resolveMapVisualTokens,
  resolveEdgeColor,
  resolveNodeEdgeColor,
  resolveHierarchyConnectorGeometry,
  resolveHierarchyLineStyle,
  hierarchyLineDasharray,
  hierarchyLineHaloWidth,
  resolveNodeVisualStyle,
} from '@peta/document-schema';

const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const SVG_RENDER_CONTRACT = 'peta-svg-v1';
const SAFE_COLOR = /^#[0-9a-f]{3}(?:[0-9a-f]{1}|[0-9a-f]{3}|[0-9a-f]{5})?$/i;
const SAFE_CSS_VARIABLE = /^var\(--[a-z0-9_-]{1,80}\)$/i;
const SAFE_MARKER_ID = /^[a-z][a-z0-9_-]{0,127}$/i;

export type SafeSvgTag = 'circle' | 'ellipse' | 'g' | 'image' | 'line' | 'path' | 'polygon' | 'polyline' | 'rect' | 'text';

export interface SafeSvgElement {
  tag: SafeSvgTag;
  attributes: Readonly<Record<string, string>>;
  children?: readonly SafeSvgElement[];
  text?: string;
}

export interface DrawingSvgOptions {
  arrowMarkerId?: string;
  imageHref?: string;
}

export interface NodeShapeSvgOptions {
  shape: NodeShape;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  className?: string;
}

export interface DocumentSvgOptions {
  attachmentUrls?: Readonly<Record<string, string>>;
  colorMode?: 'light' | 'dark';
}

function svgNumber(value: unknown, fallback = 0, minimum = -10_000_000, maximum = 10_000_000): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(fallback);
  return String(Number(Math.min(maximum, Math.max(minimum, value)).toFixed(4)));
}

function svgColor(value: unknown, fallback: string, allowNone = false): string {
  return typeof value === 'string' && (SAFE_COLOR.test(value) || SAFE_CSS_VARIABLE.test(value) || (allowNone && (value === 'none' || value === 'transparent')))
    ? value
    : fallback;
}

function safeImageHref(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 40_000_000) return undefined;
  if (/^blob:[a-z0-9.+-]+:/i.test(value)) return value;
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  if (/^\/(?!\/)[^\u0000-\u001f]*$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

function serializeSvgElement(element: SafeSvgElement): string {
  const attributes = Object.entries(element.attributes)
    .map(([name, value]) => ` ${name}="${esc(value)}"`)
    .join('');
  const content = `${element.text === undefined ? '' : esc(element.text)}${(element.children ?? []).map(serializeSvgElement).join('')}`;
  return content ? `<${element.tag}${attributes}>${content}</${element.tag}>` : `<${element.tag}${attributes}/>`;
}

export function nodeShapeToSvgElement(options: NodeShapeSvgOptions): SafeSvgElement {
  const shape = ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'].includes(options.shape)
    ? options.shape
    : 'rounded';
  const x = Number(svgNumber(options.x));
  const y = Number(svgNumber(options.y));
  const width = Number(svgNumber(options.width, 1, 0, 1_000_000));
  const height = Number(svgNumber(options.height, 1, 0, 1_000_000));
  const fill = svgColor(options.fill, '#00b8a9', true);
  const stroke = svgColor(options.stroke, '#071014', true);
  const strokeWidth = svgNumber(options.strokeWidth, 0, 0, 1_000);
  const className = typeof options.className === 'string'
    ? options.className.split(/\s+/).filter((token) => /^[a-z0-9_-]{1,80}$/i.test(token)).join(' ')
    : '';
  const right = x + width;
  const bottom = y + height;
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const common: Record<string, string> = {
    ...(className ? { class: className } : {}),
    'data-render-contract': SVG_RENDER_CONTRACT,
    'data-node-shape': shape,
    fill,
    stroke,
    'stroke-width': strokeWidth,
  };

  if (shape === 'diamond') {
    return { tag: 'polygon', attributes: { ...common, points: `${svgNumber(centerX)},${svgNumber(y)} ${svgNumber(right)},${svgNumber(centerY)} ${svgNumber(centerX)},${svgNumber(bottom)} ${svgNumber(x)},${svgNumber(centerY)}` } };
  }
  if (shape === 'circle') {
    return { tag: 'ellipse', attributes: { ...common, cx: svgNumber(centerX), cy: svgNumber(centerY), rx: svgNumber(Math.abs(width / 2)), ry: svgNumber(Math.abs(height / 2)) } };
  }
  if (shape === 'hexagon') {
    const inset = Math.min(28, width * 0.16);
    return { tag: 'polygon', attributes: { ...common, points: `${svgNumber(x + inset)},${svgNumber(y)} ${svgNumber(right - inset)},${svgNumber(y)} ${svgNumber(right)},${svgNumber(centerY)} ${svgNumber(right - inset)},${svgNumber(bottom)} ${svgNumber(x + inset)},${svgNumber(bottom)} ${svgNumber(x)},${svgNumber(centerY)}` } };
  }
  if (shape === 'cloud') {
    const path = cloudShapePath(x, y, width, height);
    return { tag: 'path', attributes: { ...common, d: path } };
  }
  if (shape === 'underline') {
    return { tag: 'g', attributes: common, children: [
      { tag: 'rect', attributes: { x: svgNumber(x), y: svgNumber(y), width: svgNumber(width), height: svgNumber(height), fill: 'transparent', stroke: 'none' } },
      { tag: 'line', attributes: { x1: svgNumber(x), y1: svgNumber(bottom), x2: svgNumber(right), y2: svgNumber(bottom), fill: 'none' } },
    ] };
  }

  const radius = shape === 'rectangle' ? 4 : shape === 'pill' ? height / 2 : 12;
  return { tag: 'rect', attributes: { ...common, x: svgNumber(x), y: svgNumber(y), width: svgNumber(width), height: svgNumber(height), rx: svgNumber(radius) } };
}

export function nodeShapeToSvg(options: NodeShapeSvgOptions): string {
  return serializeSvgElement(nodeShapeToSvgElement(options));
}

export function drawingToSvgElement(d: Drawing, options: DrawingSvgOptions = {}): SafeSvgElement {
  const type = ['freehand', 'highlighter', 'rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'text', 'image'].includes(d.type)
    ? d.type
    : 'rectangle';
  const x = Number(svgNumber(d.x));
  const y = Number(svgNumber(d.y));
  const width = Number(svgNumber(d.width, 0, 0, 1_000_000));
  const height = Number(svgNumber(d.height, 0, 0, 1_000_000));
  const rotation = Number(svgNumber(d.rotation, 0, -360_000, 360_000));
  const opacity = svgNumber(d.opacity, 1, 0, 1);
  const color = svgColor(d.color, '#f2f7fb');
  const fill = svgColor(d.fill, 'none', true);
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const transform: Record<string, string> = rotation
    ? { transform: `rotate(${svgNumber(rotation)} ${svgNumber(centerX)} ${svgNumber(centerY)})` }
    : {};
  const contract: Record<string, string> = {
    'data-render-contract': SVG_RENDER_CONTRACT,
    'data-drawing-id': typeof d.id === 'string' ? cleanTextForSvg(d.id, 256) : '',
    'data-drawing-type': type,
  };

  if (type === 'freehand' || type === 'highlighter') {
    const points = Array.isArray(d.points) ? d.points.slice(0, 20_000) : [];
    const pts = points.map((point) => `${svgNumber(point?.x)},${svgNumber(point?.y)}`).join(' ');
    const pressurePoints = points.filter((point) => typeof point?.pressure === 'number' && Number.isFinite(point.pressure));
    const averagePressure = pressurePoints.length > 0
      ? pressurePoints.reduce((sum, point) => sum + Math.max(0, Math.min(1, point.pressure!)), 0) / pressurePoints.length
      : 0.5;
    const strokeWidth = type === 'highlighter' ? 12 + averagePressure * 12 : 2.5 + averagePressure * 5;
    return { tag: 'polyline', attributes: { ...contract, points: pts, fill: 'none', stroke: color, 'stroke-width': svgNumber(strokeWidth), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity, ...transform } };
  }
  if (type === 'text') {
    return { tag: 'text', attributes: { ...contract, x: svgNumber(x), y: svgNumber(y), fill: color, 'font-size': '16', opacity, ...transform }, text: typeof d.text === 'string' ? cleanTextForSvg(d.text, 100_000) : '' };
  }
  if (type === 'line' || type === 'arrow') {
    const markerId = SAFE_MARKER_ID.test(options.arrowMarkerId ?? '') ? options.arrowMarkerId! : 'peta-drawing-arrow';
    return { tag: 'line', attributes: { ...contract, x1: svgNumber(x), y1: svgNumber(y), x2: svgNumber(x + width), y2: svgNumber(y + height), fill: 'none', stroke: color, 'stroke-width': '3', opacity, ...(type === 'arrow' ? { 'marker-end': `url(#${markerId})` } : {}), ...transform } };
  }
  if (type === 'diamond') {
    return { tag: 'polygon', attributes: { ...contract, points: `${svgNumber(centerX)},${svgNumber(y)} ${svgNumber(x + width)},${svgNumber(centerY)} ${svgNumber(centerX)},${svgNumber(y + height)} ${svgNumber(x)},${svgNumber(centerY)}`, fill, stroke: color, 'stroke-width': '3', opacity, ...transform } };
  }
  if (type === 'ellipse') {
    return { tag: 'ellipse', attributes: { ...contract, cx: svgNumber(centerX), cy: svgNumber(centerY), rx: svgNumber(width / 2), ry: svgNumber(height / 2), fill, stroke: color, 'stroke-width': '3', opacity, ...transform } };
  }
  if (type === 'image') {
    const href = safeImageHref(options.imageHref);
    const image: SafeSvgElement = href
      ? { tag: 'image', attributes: { href, x: svgNumber(x), y: svgNumber(y), width: svgNumber(width), height: svgNumber(height), preserveAspectRatio: 'xMidYMid meet' } }
      : { tag: 'text', attributes: { x: svgNumber(centerX), y: svgNumber(centerY), 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: color, 'font-size': '13' }, text: 'Gambar tidak tersedia' };
    return { tag: 'g', attributes: { ...contract, opacity, ...transform }, children: [
      { tag: 'rect', attributes: { x: svgNumber(x), y: svgNumber(y), width: svgNumber(width), height: svgNumber(height), rx: '4', fill: svgColor(d.fill, '#111923', true), stroke: color, 'stroke-width': '3' } },
      image,
    ] };
  }
  return { tag: 'rect', attributes: { ...contract, x: svgNumber(x), y: svgNumber(y), width: svgNumber(width), height: svgNumber(height), rx: '10', fill, stroke: color, 'stroke-width': '3', opacity, ...transform } };
}

function cleanTextForSvg(value: string, maximum: number): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, maximum);
}

export function drawingToSvg(d: Drawing, options: DrawingSvgOptions = {}): string {
  return serializeSvgElement(drawingToSvgElement(d, options));
}

export function documentToSvg(doc: MapDocument, options: DocumentSvgOptions = {}): string {
  doc = normalizeMapDocument(doc, { mode: 'legacy' });
  const mapVisualTokens = resolveMapVisualTokens(doc.theme, options.colorMode ?? 'dark');
  const scene = computeDocumentSceneBounds(doc, {
    includeDrawings: true,
    includeConnectors: true,
    padding: 100,
  });
  const minX = Math.min(0, scene.minX);
  const minY = Math.min(0, scene.minY);
  const maxX = Math.max(800, scene.maxX);
  const maxY = Math.max(600, scene.maxY);

  const edges = doc.nodes
    .filter((n) => n.parentId)
    .map((n) => {
      const p = doc.nodes.find((x) => x.id === n.parentId);
      if (!p) return '';
      const line = resolveHierarchyLineStyle(doc, n);
      const geometry = resolveHierarchyConnectorGeometry(p, n, doc.layout, line);
      const stroke = resolveNodeEdgeColor(p, mapVisualTokens);
      const dash = hierarchyLineDasharray(line);
      const marker = line.arrow ? ' marker-end="url(#peta-hierarchy-arrow)"' : '';
      return `<path d="${geometry.path}" fill="none" stroke="${esc(mapVisualTokens.edgeHalo)}" stroke-width="${hierarchyLineHaloWidth(line)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.78"/><path data-hierarchy-node-id="${esc(n.id)}" d="${geometry.path}" fill="none" stroke="${esc(stroke)}" stroke-width="${line.width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round" opacity="0.88"${marker}/>`;
    })
    .join('');

  const customConnectors = (doc.connectors ?? [])
    .map((c) => {
      const s = doc.nodes.find((n) => n.id === c.sourceId);
      const t = doc.nodes.find((n) => n.id === c.targetId);
      if (!s || !t) return '';
      const geometry = resolveFreeConnectorGeometry(s, t);
      const strokeDash = c.dashed ? 'stroke-dasharray="5,5"' : '';
      const marker = c.arrow ? ' marker-end="url(#peta-drawing-arrow)"' : '';
      const label = c.label?.trim()
        ? `<text x="${svgNumber(geometry.label.x)}" y="${svgNumber(geometry.label.y)}" text-anchor="middle" font-family="Inter, Arial" font-size="11" fill="${esc(mapVisualTokens.connectorLabel)}">${esc(c.label.trim())}</text>`
        : '';
      return `<path d="${geometry.path}" fill="none" stroke="${esc(resolveEdgeColor(c.color, mapVisualTokens))}" stroke-width="2" ${strokeDash} stroke-linecap="round"${marker}/>${label}`;
    })
    .join('');

  const nodes = doc.nodes
    .map((n) => {
      const rendered = computeNodeRenderDimensions(n);
      const textLayout = computeNodeTextLayout(n, { width: rendered.width, minHeight: rendered.baseHeight });
      const w = rendered.width;
      const h = rendered.height;
      const top = n.y - h / 2;
      const fontSize = textLayout.fontSize;
      const lineHeight = textLayout.lineHeight;
      const labelCenterY = top + textLayout.contentBox.y + textLayout.contentBox.height / 2;
      const startY = top + textLayout.firstBaseline;
      const visualStyle = resolveNodeVisualStyle(n, mapVisualTokens);
      const isRoot = n.parentId === null;
      const mediaTop = top + rendered.baseHeight + 6;

      const tspans = textLayout.lines
        .map((line, idx) => `<tspan x="${n.x - w / 2 + textLayout.centerX}" y="${startY + idx * lineHeight}">${esc(line || ' ')}</tspan>`)
        .join('');

      const attachments = [...(n.attachments ?? [])].sort((a, b) => a.order - b.order);
      const media = attachments.length > 0
        ? `<g><rect x="${n.x - w / 2}" y="${mediaTop}" width="${w}" height="56" rx="8" fill="${esc(mapVisualTokens.attachmentSurface)}" stroke="${esc(mapVisualTokens.attachmentBorder)}"/><text x="${n.x - w / 2 + 10}" y="${mediaTop + 21}" font-family="Inter, Arial" font-size="11" font-weight="700" fill="${esc(mapVisualTokens.text)}">${esc((attachments[0]?.originalName || (attachments[0]?.kind === 'image' ? 'Gambar' : 'Dokumen')).slice(0, 26))}</text><text x="${n.x - w / 2 + 10}" y="${mediaTop + 37}" font-family="Inter, Arial" font-size="9" fill="${esc(mapVisualTokens.muted)}">${attachments.length > 1 ? esc(`+${attachments.length - 1} lampiran lain`) : esc(attachments[0]?.mimeType || attachments[0]?.kind || 'file')}</text></g>`
        : '';
      const parent = n.parentId ? doc.nodes.find((candidate) => candidate.id === n.parentId) : null;
      const incomingSide = parent && n.x < parent.x ? 1 : -1;
      const portX = n.x + incomingSide * (w / 2 + NODE_CONNECTOR_PORT_OFFSET);
      const portY = n.y + rendered.labelCenterOffsetY;
      const incomingPort = isRoot
        ? ''
        : `<circle cx="${portX}" cy="${portY}" r="4.5" fill="${esc(mapVisualTokens.portBackground)}" stroke="${esc(resolveNodeEdgeColor(n, mapVisualTokens))}" stroke-width="2"/>`;
      const shape = nodeShapeToSvg({
        shape: n.style.shape,
        x: n.x - w / 2,
        y: top,
        width: w,
        height: rendered.baseHeight,
        fill: n.style.shape === 'underline' ? 'transparent' : visualStyle.surfaceColor,
        stroke: visualStyle.borderColor,
        strokeWidth: visualStyle.strokeWidth,
      });
      return `<g data-node-id="${esc(n.id)}">${shape}${incomingPort}<text x="${n.x}" y="${labelCenterY}" dominant-baseline="central" text-anchor="middle" font-family="Plus Jakarta Sans, Inter, Arial" font-size="${fontSize}" font-weight="${visualStyle.fontWeight}" fill="${esc(visualStyle.textColor)}">${tspans}</text>${media}</g>`;
    })
    .join('');

  const drawings = doc.drawings.map((drawing) => drawingToSvg(drawing, {
    arrowMarkerId: 'peta-drawing-arrow',
    ...(drawing.attachmentId && options.attachmentUrls?.[drawing.attachmentId]
      ? { imageHref: options.attachmentUrls[drawing.attachmentId] }
      : {}),
  })).join('');
  const defs = `<defs><marker id="peta-drawing-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth"><path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke"/></marker><marker id="peta-hierarchy-arrow" markerWidth="${HIERARCHY_ARROW_MARKER.width}" markerHeight="${HIERARCHY_ARROW_MARKER.height}" refX="${HIERARCHY_ARROW_MARKER.refX}" refY="${HIERARCHY_ARROW_MARKER.refY}" orient="auto" markerUnits="strokeWidth"><path d="${HIERARCHY_ARROW_MARKER.path}" fill="context-stroke"/></marker></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX - minX}" height="${maxY - minY}" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}">${defs}<rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" fill="${esc(mapVisualTokens.canvas)}"/>${edges}${customConnectors}${nodes}${drawings}</svg>`;
}

export function documentToText(doc: MapDocument): string {
  const root = doc.nodes.find((n) => !n.parentId);
  if (!root) return '';
  const walk = (id: string, depth: number): string => {
    const n = doc.nodes.find((x) => x.id === id)!;
    const kids = doc.nodes.filter((x) => x.parentId === id).sort((a, b) => a.order - b.order);
    return `${'  '.repeat(depth)}- ${n.label || 'Tanpa judul'}${n.notes ? `\n${'  '.repeat(depth + 1)}${n.notes}` : ''}\n${kids.map((k) => walk(k.id, depth + 1)).join('')}`;
  };
  return walk(root.id, 0);
}

export function documentToMarkdown(doc: MapDocument): string {
  const root = doc.nodes.find((n) => !n.parentId);
  if (!root) return `# ${doc.title || 'Peta Konsep'}\n`;
  let md = `# ${doc.title || 'Peta Konsep'}\n\n`;
  const walk = (id: string, depth: number): string => {
    const n = doc.nodes.find((x) => x.id === id)!;
    const kids = doc.nodes.filter((x) => x.parentId === id).sort((a, b) => a.order - b.order);
    const indent = '  '.repeat(depth);
    let line = `${indent}- **${n.label || 'Tanpa judul'}**`;
    if (n.notes) {
      line += `\n${indent}  > ${n.notes.replace(/\n/g, `\n${indent}  > `)}`;
    }
    if (n.link) {
      line += ` [Tautan](${n.link})`;
    }
    line += '\n';
    return line + kids.map((k) => walk(k.id, depth + 1)).join('');
  };
  return md + walk(root.id, 0);
}
