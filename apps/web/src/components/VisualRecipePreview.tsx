import { useMemo } from 'react';
import { computeNodeDimensions, resolveThemeDefinition, resolveThemeNodeStyle, type MapDocument, type MapNode, type NodeHierarchy, type VisualRecipeId } from '@peta/document-schema';
import { applyVisualRecipe } from '@peta/editor-core';
import { layoutDocument } from '@peta/layout-engine';
import { MiniPreview } from './MiniPreview';
import type { MapColorMode } from './useMapColorMode';

export function createVisualRecipePreviewDocument(recipeId: VisualRecipeId, theme = 'minimal'): MapDocument {
  const items: Array<{ id: string; parentId: string | null; order: number; label: string; hierarchy: NodeHierarchy }> = [
    { id: 'root', parentId: null, order: 0, label: 'Rencana', hierarchy: 'root' },
    { id: 'branch-1', parentId: 'root', order: 0, label: 'Ide', hierarchy: 'branch' },
    { id: 'branch-2', parentId: 'root', order: 1, label: 'Langkah', hierarchy: 'branch' },
    { id: 'leaf', parentId: 'branch-1', order: 0, label: 'Riset', hierarchy: 'leaf' },
  ];
  const nodes = items.map((item): MapNode => {
    const style = resolveThemeNodeStyle(resolveThemeDefinition(theme).legacy ? 'minimal' : theme, item.hierarchy);
    const dimensions = computeNodeDimensions(item.label, style.fontSize, style.shape);
    return {
      id: item.id, parentId: item.parentId, order: item.order, label: item.label,
      x: 0, y: 0, collapsed: false, manual: false,
      style: { ...style, width: dimensions.width, minHeight: dimensions.minHeight },
    };
  });
  const doc: MapDocument = {
    schemaVersion: 1, mapId: `recipe-preview-${recipeId}`, title: 'Contoh template gaya',
    theme, layout: 'mindmap', mindmapDirection: 'right', nodes, connectors: [], drawings: [],
    updatedAt: '2026-10-14T00:00:00.000Z',
  };
  return layoutDocument(applyVisualRecipe(doc, recipeId, nodes.map((node) => node.id), { setAsDefault: true }), 'mindmap');
}

export function VisualRecipePreview({ recipeId, theme = 'minimal', colorMode }: { recipeId: VisualRecipeId; theme?: string; colorMode?: MapColorMode }) {
  const doc = useMemo(() => createVisualRecipePreviewDocument(recipeId, theme), [recipeId, theme]);
  return <MiniPreview doc={doc} {...(colorMode ? { colorMode } : {})} />;
}
