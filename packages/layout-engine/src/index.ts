import type { LayoutType, MapDocument, MapNode } from '@peta/document-schema';
import { cloneDocument, computeNodeDimensions, computeNodeRenderDimensions } from '@peta/document-schema';

interface TreeNode {
  node: MapNode;
  children: TreeNode[];
  subtreeHeight: number;
  subtreeWidth: number;
  renderWidth: number;
  renderHeight: number;
}

export function layoutDocument(doc: MapDocument, layout: LayoutType): MapDocument {
  const next = cloneDocument(doc);
  next.layout = layout;
  const root = next.nodes.find((n) => n.parentId === null);
  if (!root) throw new Error('Invalid document: root missing');

  // Build tree hierarchy with measured dimensions
  const buildTree = (nodeId: string): TreeNode => {
    const mapNode = next.nodes.find((n) => n.id === nodeId)!;
    const dims = computeNodeDimensions(
      mapNode.label,
      mapNode.style?.fontSize ?? 16,
      mapNode.style?.shape ?? 'rounded'
    );
    if (mapNode.style.sizeMode !== 'manual') {
      mapNode.style.width = dims.width;
      mapNode.style.minHeight = dims.minHeight;
    }

    const rendered = computeNodeRenderDimensions(mapNode);
    const w = rendered.width;
    const h = rendered.height;

    if (mapNode.collapsed) {
      return { node: mapNode, children: [], subtreeHeight: h + 28, subtreeWidth: w + 40, renderWidth: w, renderHeight: h };
    }

    const childNodes = next.nodes
      .filter((n) => n.parentId === nodeId)
      .sort((a, b) => a.order - b.order);
    const children = childNodes.map((c) => buildTree(c.id));

    if (children.length === 0) {
      return { node: mapNode, children, subtreeHeight: h + 28, subtreeWidth: w + 40, renderWidth: w, renderHeight: h };
    }

    const totalHeight = children.reduce((sum, c) => sum + c.subtreeHeight, 0);
    const totalWidth = children.reduce((sum, c) => sum + c.subtreeWidth, 0);

    return {
      node: mapNode,
      children,
      subtreeHeight: Math.max(h + 28, totalHeight),
      subtreeWidth: Math.max(w + 40, totalWidth),
      renderWidth: w,
      renderHeight: h,
    };
  };

  const treeRoot = buildTree(root.id);

  if (layout === 'mindmap') {
    // Mind map layout: split first-level branches into two readable corridors.
    // Deeper branches keep the side of their first-level ancestor so connectors
    // never have to cross through the root or another branch.
    root.x = 0;
    root.y = 0;
    root.manual = false;

    const layoutChildren = (tNode: TreeNode, parentX: number, startY: number, side: -1 | 1, children = tNode.children) => {
      let currentY = startY;
      const horizontalGap = 84;

      children.forEach((cNode) => {
        const cW = cNode.renderWidth;
        const pW = tNode.renderWidth;

        cNode.node.x = parentX + side * (pW / 2 + horizontalGap + cW / 2);
        cNode.node.y = currentY + cNode.subtreeHeight / 2;
        cNode.node.manual = false;

        layoutChildren(cNode, cNode.node.x, currentY, side);
        currentY += cNode.subtreeHeight;
      });
    };

    // Keep the root centered while distributing first-level branches through a
    // single vertical corridor. Alternating sides still keeps the map compact,
    // while the shared cursor prevents equal-height branches on opposite sides
    // from landing on top of one another.
    const totalHeight = treeRoot.children.reduce((sum, child) => sum + child.subtreeHeight, 0);
    let currentY = -totalHeight / 2;
    const mindmapDirection = next.mindmapDirection ?? 'split';
    treeRoot.children.forEach((child, index) => {
      const side: -1 | 1 = mindmapDirection === 'right' || index % 2 === 0 ? 1 : -1;
      layoutChildren(treeRoot, root.x, currentY, side, [child]);
      currentY += child.subtreeHeight;
    });
  } else if (layout === 'org_chart') {
    // Top-Down Org Chart Layout: Centered children with collision-free horizontal corridors
    root.x = 0;
    root.y = 0;
    root.manual = false;

    const layoutOrgChart = (tNode: TreeNode, startX: number, parentY: number) => {
      let currentX = startX;
      const verticalGap = 80;

      tNode.children.forEach((cNode) => {
        const cH = cNode.renderHeight;
        const pH = tNode.renderHeight;

        cNode.node.x = currentX + cNode.subtreeWidth / 2;
        cNode.node.y = parentY + pH / 2 + verticalGap + cH / 2;
        cNode.node.manual = false;

        layoutOrgChart(cNode, currentX, cNode.node.y);
        currentX += cNode.subtreeWidth;
      });
    };

    const totalWidth = treeRoot.children.reduce((sum, c) => sum + c.subtreeWidth, 0);
    const startX = -totalWidth / 2;
    layoutOrgChart(treeRoot, startX, 0);
  } else if (layout === 'list') {
    // List / Indented Layout: Clean sequential row placement
    root.x = 0;
    root.y = 0;
    root.manual = false;

    let nextRowY = 0;
    const layoutList = (tNode: TreeNode, depth: number) => {
      tNode.node.x = depth * 220;
      tNode.node.y = nextRowY;
      tNode.node.manual = false;
      nextRowY += tNode.renderHeight + 18;

      tNode.children.forEach((cNode) => {
        layoutList(cNode, depth + 1);
      });
    };

    layoutList(treeRoot, 0);
  }

  next.updatedAt = new Date().toISOString();
  return next;
}

export function layoutBranch(doc: MapDocument, branchRootId: string): MapDocument {
  const branchRoot = doc.nodes.find((node) => node.id === branchRootId);
  if (!branchRoot) return cloneDocument(doc);
  const branchIds = new Set<string>([branchRootId]);
  const collect = (parentId: string) => {
    for (const child of doc.nodes.filter((node) => node.parentId === parentId)) {
      branchIds.add(child.id);
      collect(child.id);
    }
  };
  collect(branchRootId);
  const fullyLaidOut = layoutDocument(doc, doc.layout);
  const laidRoot = fullyLaidOut.nodes.find((node) => node.id === branchRootId)!;
  const offsetX = branchRoot.x - laidRoot.x;
  const offsetY = branchRoot.y - laidRoot.y;
  const next = cloneDocument(doc);
  next.nodes = next.nodes.map((item) => {
    if (!branchIds.has(item.id) || item.id === branchRootId) return item;
    const laid = fullyLaidOut.nodes.find((candidate) => candidate.id === item.id)!;
    return { ...item, x: laid.x + offsetX, y: laid.y + offsetY, manual: false, style: structuredClone(laid.style) };
  });
  next.updatedAt = new Date().toISOString();
  return next;
}

interface BranchBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface SiblingBranch {
  root: MapNode;
  nodeIds: string[];
  bounds: BranchBounds;
  locked: boolean;
}

export interface IncrementalLayoutOptions {
  /**
   * Nodes created by the current local command may move as one branch even
   * when copied metadata still marks them as manual. Existing manual nodes
   * remain fixed obstacles.
   */
  movableNodeIds?: ReadonlySet<string>;
}

function nodeBounds(node: MapNode): BranchBounds {
  const rendered = computeNodeRenderDimensions(node);
  return {
    minX: node.x - rendered.width / 2,
    maxX: node.x + rendered.width / 2,
    minY: node.y - rendered.height / 2,
    maxY: node.y + rendered.height / 2,
  };
}

function mergeBounds(current: BranchBounds, addition: BranchBounds): BranchBounds {
  return {
    minX: Math.min(current.minX, addition.minX),
    maxX: Math.max(current.maxX, addition.maxX),
    minY: Math.min(current.minY, addition.minY),
    maxY: Math.max(current.maxY, addition.maxY),
  };
}

function nextFreeStart(
  requestedStart: number,
  size: number,
  gap: number,
  obstacles: Array<{ start: number; end: number }>,
): number {
  let candidate = requestedStart;
  for (const obstacle of [...obstacles].sort((a, b) => a.start - b.start)) {
    if (candidate + size + gap <= obstacle.start) break;
    if (candidate < obstacle.end + gap && candidate + size > obstacle.start - gap) {
      candidate = obstacle.end + gap;
    }
  }
  return candidate;
}

/**
 * Incremental layout used after a node is created or its rendered geometry
 * changes. It rearranges direct sibling branches as units, so descendants keep
 * their internal geometry and nodes outside the parent branch never move. A
 * branch containing any manual node becomes a fixed obstacle instead of losing
 * the user's placement.
 */
export function layoutAfterNodeGeometryChanges(
  doc: MapDocument,
  changedNodeIds: readonly string[],
  options: IncrementalLayoutOptions = {},
): MapDocument {
  const next = cloneDocument(doc);
  if (next.editorPreferences?.autoLayoutOnCreate === false) return next;

  const nodeMap = new Map(next.nodes.map((item) => [item.id, item]));
  const movableNodeIds = options.movableNodeIds ?? new Set<string>();

  const childrenByParent = new Map<string, MapNode[]>();
  for (const item of next.nodes) {
    if (!item.parentId) continue;
    const siblings = childrenByParent.get(item.parentId) ?? [];
    siblings.push(item);
    childrenByParent.set(item.parentId, siblings);
  }
  for (const siblings of childrenByParent.values()) siblings.sort((a, b) => a.order - b.order);

  const collectVisibleBranch = (root: MapNode): string[] => {
    const ids = [root.id];
    if (root.collapsed) return ids;
    for (const child of childrenByParent.get(root.id) ?? []) {
      ids.push(...collectVisibleBranch(child));
    }
    return ids;
  };

  const nodeDepth = (nodeId: string): number => {
    let depth = 0;
    let current = nodeMap.get(nodeId);
    const visited = new Set<string>();
    while (current?.parentId && !visited.has(current.id)) {
      visited.add(current.id);
      depth += 1;
      current = nodeMap.get(current.parentId);
    }
    return depth;
  };

  const mindmapSideForBranch = (branch: MapNode): -1 | 1 => {
    if (next.layout !== 'mindmap') return 1;
    if (next.mindmapDirection === 'right') return 1;
    const root = next.nodes.find((item) => item.parentId === null);
    if (!root || branch.id === root.id) return 1;

    // The side belongs to the first-level branch, not to the immediate
    // parent being reflowed. This keeps every descendant on its branch's
    // corridor even when a nested node triggers an ancestor reflow.
    let firstLevelBranch = branch;
    const seen = new Set<string>();
    while (firstLevelBranch.parentId && firstLevelBranch.parentId !== root.id) {
      if (seen.has(firstLevelBranch.id)) break;
      seen.add(firstLevelBranch.id);
      const parent = nodeMap.get(firstLevelBranch.parentId);
      if (!parent) break;
      firstLevelBranch = parent;
    }

    if (firstLevelBranch.parentId === root.id) {
      const siblings = childrenByParent.get(root.id) ?? [];
      const index = siblings.findIndex((item) => item.id === firstLevelBranch.id);
      if (index >= 0) return index % 2 === 1 ? -1 : 1;
    }

    // Keep a safe fallback for malformed/disconnected input without changing
    // the established behaviour for documents outside the normal hierarchy.
    return branch.x < root.x ? -1 : 1;
  };

  const affectedParentIds = new Set<string>();
  for (const changedNodeId of changedNodeIds) {
    // A resized parent changes its children's corridor even when it is the root.
    if (childrenByParent.has(changedNodeId)) affectedParentIds.add(changedNodeId);
    let current = nodeMap.get(changedNodeId);
    const visited = new Set<string>();
    while (current?.parentId && !visited.has(current.id)) {
      visited.add(current.id);
      affectedParentIds.add(current.parentId);
      current = nodeMap.get(current.parentId);
    }
  }

  const reflowChildren = (parentId: string) => {
    const parent = nodeMap.get(parentId);
    if (!parent) return;
    const siblingBranches: SiblingBranch[] = (childrenByParent.get(parent.id) ?? []).map((root) => {
      const nodeIds = collectVisibleBranch(root);
      const firstBounds = nodeBounds(root);
      const bounds = nodeIds.slice(1).reduce((current, id) => {
        const item = nodeMap.get(id);
        return item ? mergeBounds(current, nodeBounds(item)) : current;
      }, firstBounds);
      return {
        root,
        nodeIds,
        bounds,
        locked: nodeIds.some((id) => nodeMap.get(id)?.manual === true && !movableNodeIds.has(id)),
      };
    });
    if (siblingBranches.length === 0) return;

    const isHorizontalStack = next.layout === 'org_chart';
    const gap = next.layout === 'org_chart' ? 40 : next.layout === 'list' ? 18 : 28;
    const axisStart = (branch: SiblingBranch) => isHorizontalStack ? branch.bounds.minX : branch.bounds.minY;
    const axisEnd = (branch: SiblingBranch) => isHorizontalStack ? branch.bounds.maxX : branch.bounds.maxY;
    const axisSize = (branch: SiblingBranch) => axisEnd(branch) - axisStart(branch);
    const parentAxis = isHorizontalStack ? parent.x : parent.y;
    const totalSpan = siblingBranches.reduce((sum, branch) => sum + axisSize(branch), 0)
      + gap * Math.max(0, siblingBranches.length - 1);
    let cursor = parentAxis - totalSpan / 2;
    const lockedIntervals = siblingBranches
      .filter((branch) => branch.locked)
      .map((branch) => ({ start: axisStart(branch), end: axisEnd(branch) }));

    const parentRender = computeNodeRenderDimensions(parent);
    for (const branch of siblingBranches) {
      const size = axisSize(branch);
      if (branch.locked) {
        cursor = Math.max(cursor, axisEnd(branch) + gap);
        continue;
      }

      const placedStart = nextFreeStart(cursor, size, gap, lockedIntervals);
      const axisDelta = placedStart - axisStart(branch);
      const rootRender = computeNodeRenderDimensions(branch.root);
      const mindmapSide = mindmapSideForBranch(branch.root);
      const targetCross = next.layout === 'org_chart'
        ? parent.y + parentRender.height / 2 + 80 + rootRender.height / 2
        : next.layout === 'list'
          ? parent.x + 220
          : parent.x + mindmapSide * (parentRender.width / 2 + 84 + rootRender.width / 2);
      const crossDelta = targetCross - (isHorizontalStack ? branch.root.y : branch.root.x);

      for (const id of branch.nodeIds) {
        const item = nodeMap.get(id);
        if (!item) continue;
        item.x = Math.round(item.x + (isHorizontalStack ? axisDelta : crossDelta));
        item.y = Math.round(item.y + (isHorizontalStack ? crossDelta : axisDelta));
      }
      cursor = placedStart + size + gap;
    }
  };

  // A changed descendant can enlarge every ancestor branch. Reflow bottom-up
  // so each parent sees the final bounds of its affected children exactly once.
  [...affectedParentIds]
    .sort((a, b) => nodeDepth(b) - nodeDepth(a) || a.localeCompare(b))
    .forEach(reflowChildren);

  next.updatedAt = new Date().toISOString();
  return next;
}

export function layoutAfterNodeGeometryChange(doc: MapDocument, changedNodeId: string): MapDocument {
  return layoutAfterNodeGeometryChanges(doc, [changedNodeId]);
}

/** Backward-compatible name for create call sites and external consumers. */
export function layoutAfterNodeCreate(doc: MapDocument, createdNodeId: string): MapDocument {
  return layoutAfterNodeGeometryChanges(doc, [createdNodeId], { movableNodeIds: new Set([createdNodeId]) });
}

/** Layout multiple inserted branches in one deterministic operation. */
export function layoutAfterNodesCreate(
  doc: MapDocument,
  createdRootIds: readonly string[],
  movableNodeIds: ReadonlySet<string> = new Set(createdRootIds),
): MapDocument {
  return layoutAfterNodeGeometryChanges(doc, createdRootIds, { movableNodeIds });
}
