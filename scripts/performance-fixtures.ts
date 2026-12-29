import { performance } from 'node:perf_hooks';
import type { MapDocument, MapNode } from '../packages/document-schema/src/index.ts';
import { layoutDocument } from '../packages/layout-engine/src/index.ts';
import { documentToSvg } from '../packages/drawing-engine/src/index.ts';

function fixture(count: number): MapDocument {
  const nodes: MapNode[] = Array.from({ length: count }, (_, index) => ({
    id: `node-${index}`,
    parentId: index === 0 ? null : `node-${Math.floor((index - 1) / 4)}`,
    order: index % 4,
    label: `Topik ${index}`,
    x: 0,
    y: 0,
    collapsed: false,
    manual: false,
    style: { color: '#00b8a9', textColor: '#071014', shape: 'rounded', fontSize: 16, width: 160, minHeight: 48 },
  }));
  return { schemaVersion: 1, mapId: `perf-${count}`, title: `Performance ${count}`, layout: 'mindmap', theme: 'minimal', nodes, connectors: [], drawings: [], updatedAt: new Date().toISOString() };
}

for (const [count, layoutBudget, exportBudget] of [[1000, 2000, 2500], [5000, 8000, 10000]] as const) {
  const document = fixture(count);
  const layoutStart = performance.now();
  const laidOut = layoutDocument(document, 'mindmap');
  const layoutMs = performance.now() - layoutStart;
  const exportStart = performance.now();
  const svg = documentToSvg(laidOut);
  const exportMs = performance.now() - exportStart;
  if (laidOut.nodes.length !== count || !svg.includes('<svg')) throw new Error(`${count} node fixture lost data.`);
  if (layoutMs > layoutBudget) throw new Error(`${count} node layout exceeded ${layoutBudget}ms: ${layoutMs.toFixed(1)}ms.`);
  if (exportMs > exportBudget) throw new Error(`${count} node SVG exceeded ${exportBudget}ms: ${exportMs.toFixed(1)}ms.`);
  console.log(`${count} nodes PASS: layout ${layoutMs.toFixed(1)}ms, SVG ${exportMs.toFixed(1)}ms, output ${(Buffer.byteLength(svg) / 1024 / 1024).toFixed(2)} MiB.`);
}
