import { useMemo } from 'react';
import {
  computeNodeDimensions,
  resolveThemeDefinition,
  resolveThemeNodeStyle,
  type MapDocument,
  type MapNode,
  type NodeHierarchy,
  type ThemeName,
} from '@peta/document-schema';
import { MiniPreview } from './MiniPreview';
import type { MapColorMode } from './useMapColorMode';

export function createThemePreviewDocument(theme: ThemeName): MapDocument {
  const legacy = resolveThemeDefinition(theme).legacy;
  const items: Array<{ id: string; parentId: string | null; label: string; x: number; y: number; role: NodeHierarchy }> = [
    { id: 'root', parentId: null, label: 'Rencana', x: -220, y: 0, role: 'root' },
    { id: 'branch-1', parentId: 'root', label: 'Ide', x: 20, y: -75, role: 'branch' },
    { id: 'branch-2', parentId: 'root', label: 'Langkah', x: 20, y: 75, role: 'branch' },
    { id: 'leaf', parentId: 'branch-1', label: 'Referensi', x: 260, y: -75, role: 'leaf' },
  ];
  const nodes = items.map((item, order): MapNode => {
    const defaults = legacy ? resolveThemeNodeStyle('minimal', item.role) : resolveThemeNodeStyle(theme, item.role);
    const { fontSize, shape } = defaults;
    const dimensions = computeNodeDimensions(item.label, fontSize, shape);
    return {
      id: item.id, parentId: item.parentId, order, label: item.label, x: item.x, y: item.y,
      collapsed: false, manual: false,
      style: { ...defaults, width: dimensions.width, minHeight: dimensions.minHeight },
    };
  });
  return { schemaVersion: 1, mapId: `theme-preview-${theme}`, title: 'Contoh tema', theme, layout: 'mindmap', nodes, connectors: [], drawings: [], updatedAt: '2026-10-14T00:00:00.000Z' };
}

export function ThemePreview({ theme, colorMode }: { theme: ThemeName; colorMode?: MapColorMode }) {
  const doc = useMemo(() => createThemePreviewDocument(theme), [theme]);
  return <MiniPreview doc={doc} {...(colorMode ? { colorMode } : {})} />;
}
