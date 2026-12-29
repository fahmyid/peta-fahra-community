import type { MapDocument } from '@peta/document-schema';

export const DOCUMENT_CAPABILITY_HEADER = 'x-peta-document-capabilities';
export const VISUAL_METADATA_CAPABILITY = 'visual-metadata-v2';
export const MANUAL_SIZE_CAPABILITY = 'visual-metadata-v3';

/** A capability is a compatibility declaration, never an authorization decision. */
export function supportsVisualMetadata(value: string | null | undefined): boolean {
  return value?.split(',').some((token) => [VISUAL_METADATA_CAPABILITY, MANUAL_SIZE_CAPABILITY].includes(token.trim())) ?? false;
}

export function supportsManualSizing(value: string | null | undefined): boolean {
  return value?.split(',').some((token) => token.trim() === MANUAL_SIZE_CAPABILITY) ?? false;
}

/** Old writers cannot erase the mode or recalculate a retained manual node's requested bounds. */
export function removesManualSizing(current: MapDocument, replacement: MapDocument): boolean {
  const replacements = new Map(replacement.nodes.map((node) => [node.id, node]));
  return current.nodes.some((node) => node.style.sizeMode === 'manual'
    && replacements.has(node.id) && (replacements.get(node.id)!.style.sizeMode !== 'manual'
      || replacements.get(node.id)!.style.width !== node.style.width
      || replacements.get(node.id)!.style.minHeight !== node.style.minHeight));
}

/** Removed nodes are intentional graph edits; retained nodes must not lose unknown fields. */
export function removesVisualMetadata(current: MapDocument, replacement: MapDocument): boolean {
  if (current.hierarchyLine !== undefined && replacement.hierarchyLine === undefined) return true;
  if (current.editorPreferences?.visualRecipe !== undefined && replacement.editorPreferences?.visualRecipe === undefined) return true;
  const replacements = new Map(replacement.nodes.map((node) => [node.id, node]));
  for (const node of current.nodes) {
    const next = replacements.get(node.id);
    if (!next) continue;
    if (node.style.preset !== undefined && next.style.preset === undefined) return true;
    if (node.visualRecipe !== undefined && next.visualRecipe === undefined) return true;
    if (node.hierarchyLine !== undefined && next.hierarchyLine === undefined) return true;
    if (node.inheritChildColor !== undefined && next.inheritChildColor === undefined) return true;
  }
  return false;
}
