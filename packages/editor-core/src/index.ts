import type { Connector, Drawing, MapDocument, MapNode, NodeAttachmentRef, NodeLink, NodeStyle, HierarchyLineStyle, VisualRecipeId, Point } from '@peta/document-schema';
import { cloneDocument, computeNodeDimensions, MANUAL_NODE_SIZE_LIMITS, createId, createRoot, isThemeName, normalizeMapDocument, resolveThemeDefinition, resolveThemeNodeStyle, isVisualRecipeId, resolveVisualRecipe, resolveHierarchyLineStyle, NODE_COLOR_SWATCHES } from '@peta/document-schema';

export interface CommandResult { document: MapDocument; selectedId: string; focusId?: string }
export interface SubtreeClipboard { nodes: MapNode[]; connectors: Connector[]; rootIds: string[] }
export type OutlineMoveKind = 'indent' | 'outdent' | 'before' | 'after';
export interface OutlineMoveResult {
  document: MapDocument;
  selectedId: string;
  moved: boolean;
  layoutRootId: string | null;
}
export interface OutlineNodeInput {
  key: string;
  parentKey: string | null;
  label: string;
  notes?: string;
  links?: Array<Omit<NodeLink, 'id'>>;
}
export type NumberedSiblingSuggestion =
  | { status: 'none' }
  | { status: 'collision'; nextLabel: string }
  | { status: 'suggested'; nodeLabel: string; editValue: string };
const node = (doc: MapDocument, id: string) => doc.nodes.find((n) => n.id === id);
const children = (doc: MapDocument, id: string) => doc.nodes
  .filter((n) => n.parentId === id)
  .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));

export const AUTOMATIC_NODE_COLORS = ['teal', 'gold', 'indigo', 'mint', 'lavender', 'amber', 'rose', 'slate'].map((id) => {
  const { color, textColor } = NODE_COLOR_SWATCHES.find((swatch) => swatch.id === id)!;
  return { color, textColor };
});

function nodeDepth(doc: MapDocument, id: string): number {
  let depth = 0;
  let current = node(doc, id);
  const seen = new Set<string>();
  while (current?.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = node(doc, current.parentId);
  }
  return depth;
}

function automaticNodeColor(doc: MapDocument, parent: MapNode, siblingIndex: number) {
  const parentColorIndex = AUTOMATIC_NODE_COLORS.findIndex(
    (entry) => entry.color.toLowerCase() === parent.style.color.toLowerCase(),
  );
  const anchorIndex = parentColorIndex >= 0 ? parentColorIndex : nodeDepth(doc, parent.id);
  const preferredIndex = (anchorIndex + siblingIndex + 1) % AUTOMATIC_NODE_COLORS.length;
  const usedSiblingColors = new Set(
    children(doc, parent.id).map((sibling) => sibling.style.color.toLowerCase()),
  );
  for (let offset = 0; offset < AUTOMATIC_NODE_COLORS.length; offset += 1) {
    const candidate = AUTOMATIC_NODE_COLORS[(preferredIndex + offset) % AUTOMATIC_NODE_COLORS.length]!;
    if (!usedSiblingColors.has(candidate.color.toLowerCase())) return candidate;
  }
  return AUTOMATIC_NODE_COLORS[preferredIndex]!;
}

/** Build one canonical graph from a validated, parent-first outline in O(n). */
export function createDocumentFromOutline(mapId: string, title: string, outline: OutlineNodeInput[]): MapDocument {
  const roots = outline.filter((item) => item.parentKey === null);
  if (roots.length !== 1) throw new Error('An outline must contain exactly one root');
  if (new Set(outline.map((item) => item.key)).size !== outline.length) throw new Error('Outline keys must be unique');

  const rootInput = roots[0]!;
  const document = createRoot(mapId, title);
  const root = document.nodes[0]!;
  root.label = rootInput.label;
  if (rootInput.notes) root.notes = rootInput.notes;
  if (rootInput.links?.length) root.links = rootInput.links.map((link) => ({ ...link, id: createId('link') }));
  const rootDims = computeNodeDimensions(root.label, root.style.fontSize, root.style.shape);
  root.style.width = rootDims.width;
  root.style.minHeight = rootDims.minHeight;

  const idByKey = new Map<string, string>([[rootInput.key, root.id]]);
  const countByParent = new Map<string, number>();
  const usedColorsByParent = new Map<string, Set<string>>();

  for (const item of outline) {
    if (item.key === rootInput.key) continue;
    const parentId = item.parentKey ? idByKey.get(item.parentKey) : undefined;
    const parent = parentId ? node(document, parentId) : undefined;
    if (!parent) throw new Error(`Outline parent missing for ${item.key}`);

    const siblingIndex = countByParent.get(parent.id) ?? 0;
    countByParent.set(parent.id, siblingIndex + 1);
    const parentColorIndex = AUTOMATIC_NODE_COLORS.findIndex(
      (entry) => entry.color.toLowerCase() === parent.style.color.toLowerCase(),
    );
    const anchorIndex = parentColorIndex >= 0 ? parentColorIndex : 0;
    const preferredIndex = (anchorIndex + siblingIndex + 1) % AUTOMATIC_NODE_COLORS.length;
    const usedColors = usedColorsByParent.get(parent.id) ?? new Set<string>();
    let automaticColor = AUTOMATIC_NODE_COLORS[preferredIndex]!;
    for (let offset = 0; offset < AUTOMATIC_NODE_COLORS.length; offset += 1) {
      const candidate = AUTOMATIC_NODE_COLORS[(preferredIndex + offset) % AUTOMATIC_NODE_COLORS.length]!;
      if (!usedColors.has(candidate.color.toLowerCase())) {
        automaticColor = candidate;
        break;
      }
    }
    usedColors.add(automaticColor.color.toLowerCase());
    usedColorsByParent.set(parent.id, usedColors);

    const fontSize = Math.max(14, parent.style.fontSize - 2);
    const dims = computeNodeDimensions(item.label, fontSize, parent.style.shape);
    const id = createId('node');
    document.nodes.push({
      id,
      parentId: parent.id,
      order: siblingIndex,
      label: item.label,
      x: 0,
      y: 0,
      collapsed: false,
      manual: false,
      style: {
        ...parent.style,
        ...automaticColor,
        fontSize,
        width: dims.width,
        minHeight: dims.minHeight,
      },
      ...(item.notes ? { notes: item.notes } : {}),
      ...(item.links?.length ? { links: item.links.map((link) => ({ ...link, id: createId('link') })) } : {}),
    });
    idByKey.set(item.key, id);
  }

  document.updatedAt = new Date().toISOString();
  return document;
}

export function descendantIds(doc: MapDocument, id: string): string[] {
  const result: string[] = [];
  const visited = new Set<string>([id]);
  const pending = [...children(doc, id)].reverse();
  while (pending.length > 0) {
    const child = pending.pop()!;
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    result.push(child.id);
    pending.push(...children(doc, child.id).reverse());
  }
  return result;
}
export function canReparent(doc: MapDocument, movingId: string, parentId: string | null): boolean {
  const moving = node(doc, movingId);
  if (!moving) return false;
  if (movingId === parentId) return false;
  if (moving.parentId === parentId) return false;
  if (parentId === null) return false;
  if (!node(doc, parentId)) return false;
  if (moving.parentId === null) return false;
  return !descendantIds(doc, movingId).includes(parentId);
}

type OutlineMovePlan =
  | {
      type: 'reparent';
      sourceParentId: string;
      targetParentId: string;
      targetIndex: number;
      layoutRootId: string;
      expandTarget: boolean;
    }
  | {
      type: 'reorder';
      parentId: string;
      targetIndex: number;
      layoutRootId: string;
    };

function resolveOutlineMovePlan(
  doc: MapDocument,
  id: string,
  kind: OutlineMoveKind,
): OutlineMovePlan | null {
  if (kind !== 'indent' && kind !== 'outdent' && kind !== 'before' && kind !== 'after') return null;
  const moving = node(doc, id);
  if (!moving?.parentId) return null;

  const sourceParentId = moving.parentId;
  const siblings = children(doc, sourceParentId);
  const currentIndex = siblings.findIndex((sibling) => sibling.id === id);
  if (currentIndex < 0) return null;

  if (kind === 'before' || kind === 'after') {
    const targetIndex = currentIndex + (kind === 'before' ? -1 : 1);
    if (targetIndex < 0 || targetIndex >= siblings.length) return null;
    return {
      type: 'reorder',
      parentId: sourceParentId,
      targetIndex,
      layoutRootId: sourceParentId,
    };
  }

  if (kind === 'indent') {
    const previousSibling = siblings[currentIndex - 1];
    if (!previousSibling) return null;
    return {
      type: 'reparent',
      sourceParentId,
      targetParentId: previousSibling.id,
      targetIndex: children(doc, previousSibling.id).length,
      layoutRootId: sourceParentId,
      expandTarget: true,
    };
  }

  const parent = node(doc, sourceParentId);
  if (!parent?.parentId) return null;
  const grandparentId = parent.parentId;
  const parentIndex = children(doc, grandparentId).findIndex((sibling) => sibling.id === parent.id);
  if (parentIndex < 0) return null;
  return {
    type: 'reparent',
    sourceParentId,
    targetParentId: grandparentId,
    targetIndex: parentIndex + 1,
    layoutRootId: grandparentId,
    expandTarget: false,
  };
}

export function canMoveNodeInOutline(
  doc: MapDocument,
  id: string,
  kind: OutlineMoveKind,
): boolean {
  return resolveOutlineMovePlan(doc, id, kind) !== null;
}

export function moveNodeInOutline(
  doc: MapDocument,
  id: string,
  kind: OutlineMoveKind,
): OutlineMoveResult {
  const plan = resolveOutlineMovePlan(doc, id, kind);
  if (!plan) {
    return {
      document: cloneDocument(doc),
      selectedId: id,
      moved: false,
      layoutRootId: null,
    };
  }

  const next = cloneDocument(doc);
  const moving = node(next, id)!;

  if (plan.type === 'reorder') {
    const ordered = children(next, plan.parentId);
    const currentIndex = ordered.findIndex((sibling) => sibling.id === id);
    const [removed] = ordered.splice(currentIndex, 1);
    if (!removed) {
      return { document: next, selectedId: id, moved: false, layoutRootId: null };
    }
    ordered.splice(plan.targetIndex, 0, removed);
    ordered.forEach((sibling, order) => { sibling.order = order; });
  } else {
    const sourceSiblings = children(next, plan.sourceParentId).filter((sibling) => sibling.id !== id);
    sourceSiblings.forEach((sibling, order) => { sibling.order = order; });

    const targetSiblings = children(next, plan.targetParentId).filter((sibling) => sibling.id !== id);
    moving.parentId = plan.targetParentId;
    if (plan.expandTarget) node(next, plan.targetParentId)!.collapsed = false;
    targetSiblings.splice(Math.min(plan.targetIndex, targetSiblings.length), 0, moving);
    targetSiblings.forEach((sibling, order) => { sibling.order = order; });
  }

  next.updatedAt = new Date().toISOString();
  return {
    document: next,
    selectedId: id,
    moved: true,
    layoutRootId: plan.layoutRootId,
  };
}

function childPosition(parent: MapNode, order: number): { x: number; y: number } { return { x: parent.x + 300, y: parent.y + (order - 0.5) * 120 } }
export function addChild(doc: MapDocument, selectedId: string): CommandResult {
  const next = cloneDocument(doc); const parent = node(next, selectedId); if (!parent) return { document: next, selectedId };
  parent.collapsed = false;
  const order = children(next, selectedId).length; const id = createId('node'); const pos = childPosition(parent, order);
  const style = resolveThemeDefinition(next.theme).legacy
    ? { ...parent.style, ...automaticNodeColor(next, parent, order), fontSize: Math.max(14, parent.style.fontSize - 2) }
    : resolveThemeNodeStyle(next.theme, parent.parentId === null ? 'branch' : 'leaf');
  const recipeId = inheritedVisualRecipe(next, parent);
  const recipe = recipeId ? resolveVisualRecipe(recipeId) : undefined;
  const hierarchy = parent.parentId === null ? 'branch' : 'leaf';
  const resolvedStyle = recipe ? { ...style, ...recipe.styles[hierarchy] } : style;
  // Fresh nodes use automatic sizing; manual dimensions belong to the source node.
  delete resolvedStyle.sizeMode;
  if (parent.inheritChildColor === true) {
    resolvedStyle.color = parent.style.color;
    resolvedStyle.textColor = parent.style.textColor;
  }
  const dims = computeNodeDimensions('', resolvedStyle.fontSize, resolvedStyle.shape);
  next.nodes.push({ id, parentId: selectedId, order, label: '', x: pos.x, y: pos.y, collapsed: false, manual: false, ...(parent.inheritChildColor === true ? { inheritChildColor: true } : {}), style: { ...resolvedStyle, width: dims.width, minHeight: dims.minHeight }, ...(recipe && recipeId ? { visualRecipe: recipeId, hierarchyLine: { ...recipe.lines[hierarchy] } } : { ...(recipeId === null ? { visualRecipe: null } : {}), ...(parent.hierarchyLine ? { hierarchyLine: { ...parent.hierarchyLine } } : {}) }) });
  next.updatedAt = new Date().toISOString(); return { document: next, selectedId: id, focusId: id };
}
export function suggestNumberedSibling(doc: MapDocument, selectedId: string): NumberedSiblingSuggestion {
  const current = node(doc, selectedId);
  if (!current?.parentId) return { status: 'none' };
  const match = current.label.trimStart().match(/^(\d{1,6})([.)])(?:\s+|$)/);
  if (!match) return { status: 'none' };

  const currentNumber = Number.parseInt(match[1]!, 10);
  if (!Number.isSafeInteger(currentNumber) || currentNumber >= 999_999) return { status: 'none' };
  const nextNumber = currentNumber + 1;
  const nextDigits = String(nextNumber).padStart(match[1]!.length, '0');
  const nextLabel = `${nextDigits}${match[2]!}`;
  const hasCollision = children(doc, current.parentId).some((sibling) => {
    if (sibling.id === current.id) return false;
    const siblingMatch = sibling.label.trimStart().match(/^(\d{1,6})([.)])(?:\s+|$)/);
    return Boolean(
      siblingMatch
      && siblingMatch[2] === match[2]
      && Number.parseInt(siblingMatch[1]!, 10) === nextNumber,
    );
  });
  if (hasCollision) return { status: 'collision', nextLabel };
  return { status: 'suggested', nodeLabel: nextLabel, editValue: `${nextLabel} ` };
}

export function addSibling(doc: MapDocument, selectedId: string, initialLabel = ''): CommandResult {
  const next = cloneDocument(doc);
  const current = node(next, selectedId);
  if (!current || !current.parentId) return addChild(next, selectedId);

  const siblings = children(next, current.parentId);
  const parent = node(next, current.parentId)!;
  const currentIndex = siblings.findIndex((sibling) => sibling.id === current.id);
  const siblingIndex = Math.max(0, currentIndex + 1);

  // Persisted node order is an integer sequence. Normalize existing siblings
  // while making room for the inserted node so malformed legacy gaps cannot
  // leak into the next autosave payload.
  siblings.forEach((sibling, index) => {
    sibling.order = index >= siblingIndex ? index + 1 : index;
  });

  const id = createId('node');
  const pos = childPosition(parent, siblingIndex);
  const normalizedLabel = initialLabel.trim();
  const style = resolveThemeDefinition(next.theme).legacy
    ? { ...current.style, ...automaticNodeColor(next, parent, siblingIndex) }
    : resolveThemeNodeStyle(next.theme, parent.parentId === null ? 'branch' : 'leaf');
  const recipeId = current.visualRecipe !== undefined ? current.visualRecipe : inheritedVisualRecipe(next, parent);
  const recipe = recipeId ? resolveVisualRecipe(recipeId) : undefined;
  const hierarchy = parent.parentId === null ? 'branch' : 'leaf';
  const resolvedStyle = recipe ? { ...style, ...recipe.styles[hierarchy] } : style;
  // Fresh nodes use automatic sizing; manual dimensions belong to the source node.
  delete resolvedStyle.sizeMode;
  if (parent.inheritChildColor === true) {
    resolvedStyle.color = parent.style.color;
    resolvedStyle.textColor = parent.style.textColor;
  }
  const dims = computeNodeDimensions(normalizedLabel, resolvedStyle.fontSize, resolvedStyle.shape);
  next.nodes.push({ id, parentId: current.parentId, order: siblingIndex, label: normalizedLabel, x: pos.x, y: pos.y + 100, collapsed: false, manual: false, ...(parent.inheritChildColor === true ? { inheritChildColor: true } : {}), style: { ...resolvedStyle, width: dims.width, minHeight: dims.minHeight }, ...(recipe && recipeId ? { visualRecipe: recipeId, hierarchyLine: { ...recipe.lines[hierarchy] } } : { ...(recipeId === null ? { visualRecipe: null } : {}), ...(current.hierarchyLine ? { hierarchyLine: { ...current.hierarchyLine } } : {}) }) });
  next.updatedAt = new Date().toISOString();
  return { document: next, selectedId: id, focusId: id };
}
export function renameNode(doc: MapDocument, id: string, label: string): MapDocument {
  const next = cloneDocument(doc);
  const n = node(next, id);
  if (n) {
    n.label = label.trim();
    if (n.style.sizeMode !== 'manual') {
      const dims = computeNodeDimensions(n.label, n.style.fontSize, n.style.shape);
      n.style.width = dims.width;
      n.style.minHeight = dims.minHeight;
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}
/** Resize is one validated document command; transient pointer previews stay in the UI. */
export function resizeNode(doc: MapDocument, id: string, width: number, minHeight: number): MapDocument {
  if (!node(doc, id)) throw new Error('Node tidak ditemukan');
  const limits = MANUAL_NODE_SIZE_LIMITS;
  if (!Number.isFinite(width) || !Number.isFinite(minHeight) || width < limits.minWidth || width > limits.maxWidth || minHeight < limits.minHeight || minHeight > limits.maxHeight) {
    throw new Error('Ukuran node di luar batas yang diizinkan');
  }
  return applyNodeStyle(doc, [id], { width: Math.round(width), minHeight: Math.round(minHeight), sizeMode: 'manual' });
}

export function resetNodeSize(doc: MapDocument, id: string): MapDocument {
  if (!node(doc, id)) throw new Error('Node tidak ditemukan');
  const next = cloneDocument(doc);
  const item = node(next, id)!;
  delete item.style.sizeMode;
  const dimensions = computeNodeDimensions(item.label, item.style.fontSize, item.style.shape);
  item.style.width = dimensions.width;
  item.style.minHeight = dimensions.minHeight;
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

export function setNodeDimensions(doc: MapDocument, id: string, dimensions: { width: number; minHeight: number }): MapDocument {
  return resizeNode(doc, id, dimensions.width, dimensions.minHeight);
}
export const resetNodeDimensions = resetNodeSize;

export function moveNode(doc: MapDocument, id: string, x: number, y: number): MapDocument {
  const next = cloneDocument(doc);
  const n = node(next, id);
  if (n) {
    n.x = Math.round(x);
    n.y = Math.round(y);
    n.manual = true;
  }
  next.updatedAt = new Date().toISOString();
  return next;
}
export function reparent(doc: MapDocument, movingId: string, parentId: string | null): MapDocument {
  const current = node(doc, movingId);
  if (current?.parentId === parentId) return cloneDocument(doc);
  if (!canReparent(doc, movingId, parentId)) throw new Error('Reparent would create a cycle or detach the root');
  const next = cloneDocument(doc); const n = node(next, movingId);
  if (n && n.parentId !== parentId) {
    const oldParentId = n.parentId;
    n.parentId = parentId;
    n.manual = true;
    if (parentId) node(next, parentId)!.collapsed = false;
    n.order = parentId ? children(next, parentId).filter((child) => child.id !== movingId).length : 0;
    if (oldParentId) children(next, oldParentId).filter((child) => child.id !== movingId).forEach((child, index) => { child.order = index; });
    if (parentId) children(next, parentId).forEach((child, index) => { child.order = index; });
  }
  next.updatedAt = new Date().toISOString(); return next;
}
export function deleteSubtree(doc: MapDocument, id: string): MapDocument { const remove = new Set([id, ...descendantIds(doc, id)]); const next = cloneDocument(doc); next.nodes = next.nodes.filter((n) => !remove.has(n.id)); next.connectors = next.connectors.filter((e) => !remove.has(e.sourceId) && !remove.has(e.targetId)); if (!next.nodes.some((n) => n.parentId === null)) throw new Error('A map must retain a root node'); next.updatedAt = new Date().toISOString(); return next }

function normalizeRoots(doc: MapDocument, ids: string[]): string[] {
  const unique = [...new Set(ids)].filter((id) => Boolean(node(doc, id)));
  return unique.filter((id) => !unique.some((candidate) => candidate !== id && descendantIds(doc, candidate).includes(id)));
}

/** Atomic same-map Cut/Paste. Validates every root before changing any node. */
export function moveSubtrees(doc: MapDocument, ids: string[], parentId: string): CommandResult & { selectedIds: string[]; moved: boolean } {
  const target = node(doc, parentId);
  if (!target) throw new Error('Tujuan pemindahan tidak ditemukan');
  if (!ids.length || ids.some((id) => !node(doc, id))) throw new Error('Sumber pemindahan tidak ditemukan');
  if (ids.some((id) => node(doc, id)!.parentId === null)) throw new Error('Node utama tidak boleh dipotong');
  const rootIds = normalizeRoots(doc, ids);
  for (const id of rootIds) {
    if (id === parentId || descendantIds(doc, id).includes(parentId)) throw new Error('Tujuan tidak boleh berada di dalam cabang yang dipindahkan');
  }
  const movingIds = rootIds.filter((id) => node(doc, id)!.parentId !== parentId);
  const selectedId = rootIds[0]!;
  if (!movingIds.length) return { document: doc, selectedId, selectedIds: rootIds, moved: false };
  const next = cloneDocument(doc);
  const oldParents = new Set(movingIds.map((id) => node(doc, id)!.parentId!));
  const existingChildren = children(next, parentId);
  for (const [index, id] of movingIds.entries()) {
    const item = node(next, id)!;
    item.parentId = parentId;
    item.order = existingChildren.length + index;
    item.manual = true;
  }
  // Normalize the existing target children first, so sparse historic orders cannot
  // interleave a moved branch with siblings already in the destination.
  existingChildren.forEach((item, index) => { item.order = index; });
  for (const oldParent of oldParents) children(next, oldParent).forEach((item, index) => { item.order = index; });
  node(next, parentId)!.collapsed = false;
  next.updatedAt = new Date().toISOString();
  normalizeMapDocument(next, { mode: 'strict' });
  return { document: next, selectedId, selectedIds: rootIds, moved: true };
}

export function copySubtrees(doc: MapDocument, ids: string[]): SubtreeClipboard {
  const rootIds = normalizeRoots(doc, ids);
  const copiedIds = new Set(rootIds.flatMap((id) => [id, ...descendantIds(doc, id)]));
  return {
    rootIds,
    nodes: doc.nodes.filter((item) => copiedIds.has(item.id)).map((item) => structuredClone(item)),
    connectors: doc.connectors.filter((connector) => copiedIds.has(connector.sourceId) && copiedIds.has(connector.targetId)).map((connector) => structuredClone(connector)),
  };
}

export function pasteSubtrees(doc: MapDocument, clipboard: SubtreeClipboard, parentId: string, offset = { x: 48, y: 48 }): CommandResult & { selectedIds: string[] } {
  if (!node(doc, parentId)) throw new Error('Paste target parent not found');
  const next = cloneDocument(doc);
  const idMap = new Map(clipboard.nodes.map((item) => [item.id, createId('node')]));
  const rootSet = new Set(clipboard.rootIds);
  const baseOrder = children(next, parentId).length;
  const copiedNodes = clipboard.nodes.map((item) => {
    const nextId = idMap.get(item.id)!;
    const rootIndex = clipboard.rootIds.indexOf(item.id);
    const copied = {
      ...structuredClone(item),
      id: nextId,
      parentId: rootSet.has(item.id) ? parentId : item.parentId ? (idMap.get(item.parentId) ?? parentId) : parentId,
      order: rootSet.has(item.id) ? baseOrder + Math.max(0, rootIndex) : item.order,
      x: item.x + offset.x,
      y: item.y + offset.y,
      manual: true,
    };
    if (item.attachments) copied.attachments = item.attachments.map((attachment) => ({ ...structuredClone(attachment), id: createId('attachment-ref') }));
    if (item.links) copied.links = item.links.map((link) => ({ ...structuredClone(link), id: createId('link') }));
    return copied;
  });
  next.nodes.push(...copiedNodes);
  if (copiedNodes.length) node(next, parentId)!.collapsed = false;
  next.connectors.push(...clipboard.connectors.map((connector) => ({
    ...structuredClone(connector),
    id: createId('connector'),
    sourceId: idMap.get(connector.sourceId)!,
    targetId: idMap.get(connector.targetId)!,
  })));
  next.updatedAt = new Date().toISOString();
  const selectedIds = clipboard.rootIds.map((id) => idMap.get(id)!).filter(Boolean);
  return { document: next, selectedId: selectedIds[0] ?? parentId, selectedIds };
}

export function duplicateSubtrees(doc: MapDocument, ids: string[]): CommandResult & { selectedIds: string[] } {
  const roots = normalizeRoots(doc, ids).filter((id) => node(doc, id)?.parentId !== null);
  if (roots.length === 0) return { document: cloneDocument(doc), selectedId: ids[0] ?? '', selectedIds: [] };
  let next = cloneDocument(doc);
  const selectedIds: string[] = [];
  for (const rootId of roots) {
    const parentId = node(next, rootId)?.parentId;
    if (!parentId) continue;
    const result = pasteSubtrees(next, copySubtrees(next, [rootId]), parentId, { x: 42, y: 42 });
    next = result.document;
    selectedIds.push(...result.selectedIds);
  }
  return { document: next, selectedId: selectedIds[0] ?? roots[0]!, selectedIds };
}

export function deleteSubtrees(doc: MapDocument, ids: string[]): MapDocument {
  const roots = normalizeRoots(doc, ids);
  if (roots.some((id) => node(doc, id)?.parentId === null)) throw new Error('A map must retain a root node');
  const remove = new Set(roots.flatMap((id) => [id, ...descendantIds(doc, id)]));
  const next = cloneDocument(doc);
  const affectedParents = new Set(next.nodes.filter((item) => remove.has(item.id) && item.parentId).map((item) => item.parentId!));
  next.nodes = next.nodes.filter((item) => !remove.has(item.id));
  next.connectors = next.connectors.filter((connector) => !remove.has(connector.sourceId) && !remove.has(connector.targetId));
  for (const parentId of affectedParents) children(next, parentId).forEach((child, index) => { child.order = index; });
  next.updatedAt = new Date().toISOString();
  return next;
}

export function attachNodeResource(doc: MapDocument, nodeId: string, attachment: NodeAttachmentRef): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Attachment target node not found');
  const current = target.attachments ?? [];
  if (current.some((item) => item.id === attachment.id || item.attachmentId === attachment.attachmentId)) return next;
  target.attachments = [...current, { ...structuredClone(attachment), order: current.length }];
  next.updatedAt = new Date().toISOString();
  return next;
}

export function updateNodeAttachment(doc: MapDocument, nodeId: string, refId: string, patch: Partial<Pick<NodeAttachmentRef, 'caption'|'altText'|'decorative'|'displayMode'>>): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Attachment target node not found');
  target.attachments = (target.attachments ?? []).map((item) => item.id === refId ? { ...item, ...patch } : item);
  next.updatedAt = new Date().toISOString();
  return next;
}

export function reorderNodeAttachment(doc: MapDocument, nodeId: string, refId: string, nextIndex: number): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Attachment target node not found');
  const items = [...(target.attachments ?? [])].sort((a, b) => a.order - b.order);
  const currentIndex = items.findIndex((item) => item.id === refId);
  if (currentIndex < 0) return next;
  const [moved] = items.splice(currentIndex, 1);
  if (!moved) return next;
  items.splice(Math.max(0, Math.min(nextIndex, items.length)), 0, moved);
  target.attachments = items.map((item, order) => ({ ...item, order }));
  next.updatedAt = new Date().toISOString();
  return next;
}

export function removeNodeAttachment(doc: MapDocument, nodeId: string, refId: string): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Attachment target node not found');
  target.attachments = (target.attachments ?? []).filter((item) => item.id !== refId).map((item, order) => ({ ...item, order }));
  next.updatedAt = new Date().toISOString();
  return next;
}

export function addNodeLink(doc: MapDocument, nodeId: string, link: NodeLink): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Link target node not found');
  target.links = [...(target.links ?? []), structuredClone(link)];
  next.updatedAt = new Date().toISOString();
  return next;
}

export function updateNodeLink(doc: MapDocument, nodeId: string, linkId: string, patch: Partial<Pick<NodeLink, 'url'|'title'>>): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Link target node not found');
  target.links = (target.links ?? []).map((item) => item.id === linkId ? { ...item, ...patch } : item);
  next.updatedAt = new Date().toISOString();
  return next;
}

export function removeNodeLink(doc: MapDocument, nodeId: string, linkId: string): MapDocument {
  const next = cloneDocument(doc);
  const target = node(next, nodeId);
  if (!target) throw new Error('Link target node not found');
  target.links = (target.links ?? []).filter((item) => item.id !== linkId);
  next.updatedAt = new Date().toISOString();
  return next;
}
export function visibleNodes(doc: MapDocument): MapNode[] { const hidden = new Set<string>(); for (const n of doc.nodes) if (n.collapsed) for (const id of descendantIds(doc, n.id)) hidden.add(id); return doc.nodes.filter((n) => !hidden.has(n.id)); }
export function toggleCollapse(doc: MapDocument, id: string): MapDocument { const next = cloneDocument(doc); const n = next.nodes.find((x) => x.id === id); if (n) n.collapsed = !n.collapsed; next.updatedAt = new Date().toISOString(); return next; }

export function navigateSpatially(doc: MapDocument, currentId: string, direction: 'up'|'down'|'left'|'right'): string {
  const current = node(doc, currentId); if (!current) return currentId; const candidates = visibleNodes(doc).filter((n) => n.id !== currentId).filter((n) => direction === 'right' ? n.x > current.x : direction === 'left' ? n.x < current.x : direction === 'down' ? n.y > current.y : n.y < current.y);
  return candidates.sort((a, b) => { const da = Math.abs(a.x-current.x)+0.35*Math.abs(a.y-current.y); const db = Math.abs(b.x-current.x)+0.35*Math.abs(b.y-current.y); return da-db })[0]?.id ?? currentId;
}
export function appendStroke(doc: MapDocument, points: Point[], type: 'freehand'|'highlighter' = 'freehand'): MapDocument { const next = cloneDocument(doc); if (points.length < 2) return next; const xs = points.map((p) => p.x), ys = points.map((p) => p.y); next.drawings.push({ id: createId('drawing'), type, points, x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs)-Math.min(...xs), height: Math.max(...ys)-Math.min(...ys), rotation: 0, color: type === 'highlighter' ? '#ffd166' : '#f2f7fb', opacity: type === 'highlighter' ? 0.35 : 1 }); next.updatedAt = new Date().toISOString(); return next }

/** Add a persistent drawing through the same immutable command boundary as node edits. */
export function appendDrawing(doc: MapDocument, drawing: Drawing): MapDocument {
  const next = cloneDocument(doc);
  if (next.drawings.some((item) => item.id === drawing.id)) return next;
  next.drawings.push(structuredClone(drawing));
  next.updatedAt = new Date().toISOString();
  return next;
}

export function deleteDrawing(doc: MapDocument, drawingId: string): MapDocument {
  const next = cloneDocument(doc);
  next.drawings = next.drawings.filter((drawing) => drawing.id !== drawingId);
  next.updatedAt = new Date().toISOString();
  return next;
}

export function addConnector(
  doc: MapDocument,
  sourceId: string,
  targetId: string,
  label = '',
  color = '#57b8f4',
  dashed = true,
  arrow = true
): MapDocument {
  if (sourceId === targetId) return doc;
  const next = cloneDocument(doc);
  if (!next.connectors) next.connectors = [];
  const existing = next.connectors.find((c) => (c.sourceId === sourceId && c.targetId === targetId) || (c.sourceId === targetId && c.targetId === sourceId));
  if (existing) return doc;
  next.connectors.push({
    id: createId('connector'),
    sourceId,
    targetId,
    label: label.trim(),
    color,
    dashed,
    arrow,
  });
  next.updatedAt = new Date().toISOString();
  return next;
}

export function deleteConnector(doc: MapDocument, connectorId: string): MapDocument {
  const next = cloneDocument(doc);
  next.connectors = (next.connectors ?? []).filter((c) => c.id !== connectorId);
  next.updatedAt = new Date().toISOString();
  return next;
}


/** One document transaction; scope is explicit and never expands the supplied IDs. */
export function applyNodeStyle(doc: MapDocument, ids: readonly string[], patch: Partial<NodeStyle>): MapDocument {
  const next = cloneDocument(doc);
  const selected = new Set(ids);
  for (const item of next.nodes) {
    if (!selected.has(item.id)) continue;
    item.style = { ...item.style, ...patch };
    if (item.style.sizeMode !== 'manual' && (patch.shape !== undefined || patch.fontSize !== undefined)) {
      const dimensions = computeNodeDimensions(item.label, item.style.fontSize, item.style.shape);
      item.style.width = dimensions.width;
      item.style.minHeight = dimensions.minHeight;
    }
  }
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

export function setChildColorInheritance(doc: MapDocument, ids: readonly string[], enabled: boolean): MapDocument {
  if (typeof enabled !== 'boolean') throw new Error('Pewarisan warna harus berupa boolean');
  const next = cloneDocument(doc);
  const selected = new Set(ids);
  for (const item of next.nodes) if (selected.has(item.id)) item.inheritChildColor = enabled;
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

export function resetNodeColors(doc: MapDocument, ids: readonly string[]): MapDocument {
  const next = cloneDocument(doc);
  const selected = new Set(ids);
  const byId = new Map(next.nodes.map((item) => [item.id, item]));
  for (const item of next.nodes) {
    if (!selected.has(item.id)) continue;
    const hierarchy = item.parentId === null ? 'root'
      : byId.get(item.parentId)?.parentId === null ? 'branch' : 'leaf';
    const { color, textColor } = resolveThemeNodeStyle(next.theme, hierarchy);
    item.style = { ...item.style, color, textColor };
  }
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

/** Reset is an explicit user action. Stored colors are never guessed to be defaults. */
export function resetNodeStylesToTheme(doc: MapDocument, ids: readonly string[]): MapDocument {
  const next = cloneDocument(doc);
  const selected = new Set(ids);
  const allSelected = next.nodes.every((item) => selected.has(item.id));
  const byId = new Map(next.nodes.map((item) => [item.id, item]));
  for (const item of next.nodes) {
    if (!selected.has(item.id)) continue;
    const hierarchy = item.parentId === null ? 'root'
      : byId.get(item.parentId)?.parentId === null ? 'branch' : 'leaf';
    item.style = resolveThemeNodeStyle(next.theme, hierarchy);
    if (allSelected) delete item.visualRecipe;
    else item.visualRecipe = null;
    delete item.hierarchyLine;
    delete item.inheritChildColor;
    const dimensions = computeNodeDimensions(item.label, item.style.fontSize, item.style.shape);
    item.style.width = dimensions.width;
    item.style.minHeight = dimensions.minHeight;
  }
  if (allSelected && next.editorPreferences) delete next.editorPreferences.visualRecipe;
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

export interface ApplyMapThemeOptions {
  resetStyles?: boolean;
  nodeIds?: readonly string[];
}

export function applyMapTheme(doc: MapDocument, themeId: string, options: ApplyMapThemeOptions = {}): MapDocument {
  if (!isThemeName(themeId)) throw new Error('Tema tidak dikenal');
  const next = cloneDocument(doc);
  next.theme = themeId;
  next.updatedAt = new Date().toISOString();
  return options.resetStyles
    ? resetNodeStylesToTheme(next, options.nodeIds ?? next.nodes.map((item) => item.id))
    : next;
}

export function updateConnector(doc: MapDocument, connectorId: string, patch: Partial<Pick<Connector, 'label' | 'color' | 'dashed' | 'arrow'>>): MapDocument {
  const next = cloneDocument(doc);
  const connector = next.connectors.find((item) => item.id === connectorId);
  if (connector) {
    if (patch.label !== undefined) connector.label = patch.label;
    if (patch.color !== undefined) connector.color = patch.color;
    if (patch.dashed !== undefined) connector.dashed = patch.dashed;
    if (patch.arrow !== undefined) connector.arrow = patch.arrow;
  }
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}


function inheritedVisualRecipe(doc: MapDocument, parent: MapNode): VisualRecipeId | null | undefined {
  const seen = new Set<string>();
  let current: MapNode | undefined = parent;
  while (current && !seen.has(current.id)) {
    if (current.visualRecipe === null) return null;
    if (current.visualRecipe) return current.visualRecipe;
    seen.add(current.id);
    current = current.parentId ? node(doc, current.parentId) : undefined;
  }
  return doc.editorPreferences?.visualRecipe;
}

export interface ApplyVisualRecipeOptions { setAsDefault?: boolean }

/** Shape/line composition is independent of color theme and scope is never expanded. */
export function applyVisualRecipe(doc: MapDocument, recipeId: VisualRecipeId, nodeIds: readonly string[], options: ApplyVisualRecipeOptions = {}): MapDocument {
  if (!isVisualRecipeId(recipeId)) throw new Error('Resep visual tidak dikenal');
  const recipe = resolveVisualRecipe(recipeId);
  const selected = new Set(nodeIds);
  if (options.setAsDefault && !doc.nodes.every((item) => selected.has(item.id))) throw new Error('Default resep hanya dapat diubah untuk seluruh peta');
  const next = cloneDocument(doc);
  const byId = new Map(next.nodes.map((item) => [item.id, item]));
  for (const item of next.nodes) {
    if (!selected.has(item.id)) continue;
    const hierarchy = item.parentId === null ? 'root' : byId.get(item.parentId)?.parentId === null ? 'branch' : 'leaf';
    item.style = { ...item.style, ...recipe.styles[hierarchy] };
    if (item.style.sizeMode !== 'manual') {
      const dimensions = computeNodeDimensions(item.label, item.style.fontSize, item.style.shape);
      item.style.width = dimensions.width;
      item.style.minHeight = dimensions.minHeight;
    }
    item.visualRecipe = recipeId;
    if (hierarchy !== 'root') item.hierarchyLine = { ...recipe.lines[hierarchy] };
  }
  if (options.setAsDefault) next.editorPreferences = { ...next.editorPreferences, visualRecipe: recipeId };
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}

export function applyHierarchyLineStyle(doc: MapDocument, nodeIds: readonly string[], patch: Partial<HierarchyLineStyle>): MapDocument {
  const next = cloneDocument(doc);
  const selected = new Set(nodeIds);
  for (const item of next.nodes) {
    if (!item.parentId || !selected.has(item.id)) continue;
    item.hierarchyLine = { ...resolveHierarchyLineStyle(next, item), ...patch };
  }
  next.updatedAt = new Date().toISOString();
  return normalizeMapDocument(next, { mode: 'strict' });
}
