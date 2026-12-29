import { createElement, type ReactElement } from 'react';
import type { Drawing, NodeShape } from '@peta/document-schema';
import {
  drawingToSvgElement,
  nodeShapeToSvgElement,
  type SafeSvgElement,
} from '@peta/drawing-engine';

const REACT_SVG_ATTRIBUTE: Readonly<Record<string, string>> = {
  class: 'className',
  'dominant-baseline': 'dominantBaseline',
  'font-size': 'fontSize',
  'marker-end': 'markerEnd',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-width': 'strokeWidth',
  'text-anchor': 'textAnchor',
};

function renderSafeSvgElement(element: SafeSvgElement, key = 'root'): ReactElement {
  const properties = Object.fromEntries(
    Object.entries(element.attributes).map(([name, value]) => [REACT_SVG_ATTRIBUTE[name] ?? name, value]),
  );
  const children = element.children?.map((child, index) => renderSafeSvgElement(child, `${key}-${index}`));
  return createElement(element.tag, { ...properties, key }, ...(children ?? (element.text === undefined ? [] : [element.text])));
}

export interface StoredDrawingMarkProps {
  drawing: Drawing;
  arrowMarkerId: string;
  imageHref?: string | null;
  surface: 'editor' | 'viewer';
}

export function StoredDrawingMark({ drawing, arrowMarkerId, imageHref, surface }: StoredDrawingMarkProps) {
  const element = drawingToSvgElement(drawing, {
    arrowMarkerId,
    ...(imageHref ? { imageHref } : {}),
  });
  return (
    <g data-render-surface={surface} data-stored-drawing-id={drawing.id}>
      {renderSafeSvgElement(element)}
    </g>
  );
}

export interface StoredNodeShapeProps {
  shape: NodeShape;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  className?: string;
  surface: 'editor' | 'viewer';
}

export function StoredNodeShape({ surface, ...options }: StoredNodeShapeProps) {
  return (
    <g data-render-surface={surface}>
      {renderSafeSvgElement(nodeShapeToSvgElement(options))}
    </g>
  );
}
