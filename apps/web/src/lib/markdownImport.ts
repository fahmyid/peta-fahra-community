import type { MapDocument, MapNode } from '@peta/document-schema';
import { createId } from '@peta/document-schema';
import { createDocumentFromOutline } from '@peta/editor-core';
import { layoutDocument } from '@peta/layout-engine';
import { safeHttpUrl } from '@peta/validation';

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_NODES = 2_000;
const MAX_TITLE_LENGTH = 120;
const MAX_LABEL_LENGTH = 500;

export type ImportSourceFormat = 'markdown' | 'json';

export interface ImportStats {
  nodes: number;
  maxDepth: number;
  notes: number;
  links: number;
  headings: number;
  listItems: number;
}

export interface ImportPreview {
  document: MapDocument;
  fileName: string;
  format: ImportSourceFormat;
  stats: ImportStats;
  warnings: string[];
}

export class WorkflowImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkflowImportError';
  }
}

interface DraftNode {
  key: string;
  parentKey: string | null;
  label: string;
  notes: string[];
  links: Array<{ title?: string; url: string }>;
}

interface InlineContent {
  label: string;
  links: Array<{ title?: string; url: string }>;
}

function trimQuotes(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function fileStem(fileName: string): string {
  const name = fileName.split(/[\\/]/).at(-1) ?? 'Workflow';
  return name.replace(/\.(?:md|markdown|json)$/i, '').trim() || 'Workflow';
}

function boundedLabel(value: string, warnings: string[], kind: 'judul' | 'label'): string {
  const maximum = kind === 'judul' ? MAX_TITLE_LENGTH : MAX_LABEL_LENGTH;
  const fallback = kind === 'judul' ? 'Workflow Impor' : 'Tanpa judul';
  const normalized = value.replace(/\s+/g, ' ').trim() || fallback;
  if (normalized.length <= maximum) return normalized;
  warnings.push(`${kind === 'judul' ? 'Judul' : 'Satu label'} dipotong karena melebihi ${maximum} karakter.`);
  return normalized.slice(0, maximum).trimEnd();
}

function normalizedHttpUrl(value: string): string {
  try {
    return safeHttpUrl(value.replace(/^<|>$/g, ''));
  } catch {
    throw new WorkflowImportError(`Tautan tidak aman atau tidak didukung: ${value}. Hanya HTTP(S) yang dapat diimpor.`);
  }
}

function parseInline(value: string, warnings: string[]): InlineContent {
  const links: InlineContent['links'] = [];
  const addLink = (url: string, title?: string) => {
    const normalized = normalizedHttpUrl(url);
    if (!links.some((item) => item.url === normalized)) {
      links.push({ url: normalized, ...(title?.trim() ? { title: title.trim() } : {}) });
    }
  };

  let text = value;
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+['"][^'"]*['"])?\)/g, (_match, alt: string, url: string) => {
    addLink(url, alt || 'Gambar');
    return alt || 'Gambar';
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+['"][^'"]*['"])?\)/g, (_match, title: string, url: string) => {
    addLink(url, title);
    return /^(?:tautan|link)$/i.test(title.trim()) ? '' : title;
  });
  text = text.replace(/<(https?:\/\/[^>]+)>/g, (_match, url: string) => {
    addLink(url);
    return url;
  });
  text = text
    .replace(/<[^>]*>/g, '')
    .replace(/[`*_~]{1,3}/g, '')
    .replace(/\\(.)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return { label: boundedLabel(text, warnings, 'label'), links };
}

function appendUniqueLinks(target: DraftNode, links: InlineContent['links']) {
  for (const link of links) {
    if (!target.links.some((item) => item.url === link.url)) target.links.push(link);
  }
}

function parseFrontmatter(lines: string[]): { lines: string[]; title?: string; ignored: boolean } {
  if (lines[0]?.trim() !== '---') return { lines, ignored: false };
  const end = lines.slice(1).findIndex((line) => line.trim() === '---');
  if (end < 0) return { lines, ignored: false };
  const block = lines.slice(1, end + 1);
  const titleLine = block.find((line) => /^title\s*:/i.test(line));
  const title = titleLine ? trimQuotes(titleLine.replace(/^title\s*:/i, '')) : undefined;
  return { lines: lines.slice(end + 2), ...(title ? { title } : {}), ignored: block.length > (title ? 1 : 0) };
}

function draftDepths(drafts: DraftNode[]): Map<string, number> {
  const byKey = new Map(drafts.map((item) => [item.key, item]));
  const depths = new Map<string, number>([['root', 0]]);
  for (const draft of drafts.slice(1)) {
    let depth = 0;
    let current: DraftNode | undefined = draft;
    const seen = new Set<string>();
    while (current?.parentKey && !seen.has(current.key)) {
      seen.add(current.key);
      depth += 1;
      current = byKey.get(current.parentKey);
    }
    depths.set(draft.key, depth);
  }
  return depths;
}

function buildDocument(drafts: DraftNode[], title: string): MapDocument {
  const document = createDocumentFromOutline(createId('map'), title, drafts.map((draft) => ({
    key: draft.key,
    parentKey: draft.parentKey,
    label: draft.label,
    ...(draft.notes.some((item) => item.trim())
      ? { notes: draft.notes.map((item) => item.trim()).filter(Boolean).join('\n\n') }
      : {}),
    ...(draft.links.length ? { links: draft.links } : {}),
  })));
  document.title = title;
  return layoutDocument(document, 'mindmap');
}

export function parseMarkdownWorkflow(markdown: string, fileName = 'workflow.md'): ImportPreview {
  if (new TextEncoder().encode(markdown).byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new WorkflowImportError('File Markdown terlalu besar. Batas maksimum adalah 2 MiB.');
  }

  const warnings: string[] = [];
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatter = parseFrontmatter(normalized.split('\n'));
  if (frontmatter.ignored) warnings.push('Metadata frontmatter selain judul diabaikan.');

  let title = boundedLabel(frontmatter.title || fileStem(fileName), warnings, 'judul');
  let hasExplicitTitle = Boolean(frontmatter.title);
  const drafts: DraftNode[] = [{ key: 'root', parentKey: null, label: title, notes: [], links: [] }];
  const draftByKey = new Map<string, DraftNode>([['root', drafts[0]!]]);
  const headingStack: Array<{ level: number; key: string }> = [];
  let listStack: Array<{ indent: number; key: string }> = [];
  let activeHeadingKey = 'root';
  let lastNodeKey = 'root';
  let sequence = 0;
  let headingCount = 0;
  let listItemCount = 0;
  let inCodeFence = false;

  const currentDraft = () => draftByKey.get(lastNodeKey) ?? drafts[0]!;
  const addDraft = (parentKey: string, inline: InlineContent): DraftNode => {
    if (drafts.length >= MAX_IMPORT_NODES) {
      throw new WorkflowImportError(`Terlalu banyak node. Batas import adalah ${MAX_IMPORT_NODES.toLocaleString('id-ID')} node.`);
    }
    const draft: DraftNode = {
      key: `draft_${sequence += 1}`,
      parentKey,
      label: inline.label,
      notes: [],
      links: inline.links,
    };
    drafts.push(draft);
    draftByKey.set(draft.key, draft);
    lastNodeKey = draft.key;
    return draft;
  };

  for (const rawLine of frontmatter.lines) {
    const trimmed = rawLine.trim();
    if (/^```|^~~~/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      currentDraft().notes.push(trimmed);
      continue;
    }
    if (inCodeFence) {
      currentDraft().notes.push(rawLine);
      continue;
    }
    if (!trimmed || /^<!--.*-->$/.test(trimmed) || /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    const heading = rawLine.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      headingCount += 1;
      const level = heading[1]!.length;
      const inline = parseInline(heading[2]!, warnings);
      const headingMatchesTitle = inline.label.localeCompare(title, undefined, { sensitivity: 'base' }) === 0;
      if (level === 1 && drafts.length === 1 && headingStack.length === 0 && (!hasExplicitTitle || headingMatchesTitle)) {
        title = boundedLabel(inline.label, warnings, 'judul');
        drafts[0]!.label = title;
        appendUniqueLinks(drafts[0]!, inline.links);
        hasExplicitTitle = true;
        activeHeadingKey = 'root';
        lastNodeKey = 'root';
        listStack = [];
        continue;
      }
      while (headingStack.at(-1)?.level && headingStack.at(-1)!.level >= level) headingStack.pop();
      const parentKey = headingStack.at(-1)?.key ?? 'root';
      const draft = addDraft(parentKey, inline);
      headingStack.push({ level, key: draft.key });
      activeHeadingKey = draft.key;
      listStack = [];
      continue;
    }

    const listItem = rawLine.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (listItem) {
      listItemCount += 1;
      const indent = listItem[1]!.replace(/\t/g, '    ').length;
      const inline = parseInline(listItem[2]!, warnings);
      const isFirstTopLevelItem = drafts.length === 1 && indent === 0 && headingStack.length === 0;
      const matchesTitle = inline.label.localeCompare(title, undefined, { sensitivity: 'base' }) === 0;
      if (isFirstTopLevelItem && (!hasExplicitTitle || matchesTitle)) {
        if (!hasExplicitTitle) title = boundedLabel(inline.label, warnings, 'judul');
        drafts[0]!.label = inline.label;
        appendUniqueLinks(drafts[0]!, inline.links);
        lastNodeKey = 'root';
        activeHeadingKey = 'root';
        listStack = [{ indent, key: 'root' }];
        continue;
      }
      while (listStack.at(-1) && listStack.at(-1)!.indent >= indent) listStack.pop();
      const parentKey = listStack.at(-1)?.key ?? activeHeadingKey;
      const draft = addDraft(parentKey, inline);
      listStack.push({ indent, key: draft.key });
      continue;
    }

    const noteLine = trimmed.replace(/^>\s?/, '');
    const inline = parseInline(noteLine, warnings);
    const target = currentDraft();
    target.notes.push(inline.label);
    appendUniqueLinks(target, inline.links);
  }

  if (drafts.length === 1 && drafts[0]!.notes.length === 0) {
    throw new WorkflowImportError('Tidak ditemukan heading, daftar, atau catatan yang dapat dijadikan workflow.');
  }
  if (inCodeFence) warnings.push('Code fence terakhir tidak ditutup; isinya tetap dimasukkan sebagai catatan.');

  const document = buildDocument(drafts, title);
  const depths = draftDepths(drafts);
  return {
    document,
    fileName,
    format: 'markdown',
    stats: {
      nodes: drafts.length,
      maxDepth: Math.max(...depths.values()),
      notes: drafts.filter((item) => item.notes.some((note) => note.trim())).length,
      links: drafts.reduce((sum, item) => sum + item.links.length, 0),
      headings: headingCount,
      listItems: listItemCount,
    },
    warnings,
  };
}

function validateJsonDocument(value: unknown): MapDocument {
  if (!value || typeof value !== 'object') throw new WorkflowImportError('JSON tidak berisi dokumen peta.');
  const document = structuredClone(value) as Partial<MapDocument>;
  if (document.schemaVersion !== 1 || !Array.isArray(document.nodes)) {
    throw new WorkflowImportError('Format JSON bukan dokumen Peta Community schema version 1.');
  }
  if (document.nodes.length === 0 || document.nodes.length > MAX_IMPORT_NODES) {
    throw new WorkflowImportError(`Jumlah node JSON harus antara 1 dan ${MAX_IMPORT_NODES.toLocaleString('id-ID')}.`);
  }
  const roots = document.nodes.filter((node) => node.parentId === null);
  if (roots.length !== 1) throw new WorkflowImportError('Dokumen JSON harus memiliki tepat satu node utama.');
  if (!['mindmap', 'org_chart', 'list'].includes(String(document.layout))) {
    throw new WorkflowImportError('Tipe layout JSON tidak didukung.');
  }
  if (typeof document.title !== 'string' || document.title.trim().length === 0 || document.title.length > MAX_TITLE_LENGTH) {
    throw new WorkflowImportError(`Judul JSON harus berisi 1 sampai ${MAX_TITLE_LENGTH} karakter.`);
  }
  const ids = new Set<string>();
  for (const node of document.nodes) {
    if (!node?.id || typeof node.id !== 'string' || ids.has(node.id)) throw new WorkflowImportError('Dokumen JSON memiliki ID node kosong atau duplikat.');
    ids.add(node.id);
    if (
      typeof node.label !== 'string'
      || node.label.length > MAX_LABEL_LENGTH
      || !Number.isFinite(node.x)
      || !Number.isFinite(node.y)
      || !node.style
      || !Number.isFinite(node.style.width)
      || !Number.isFinite(node.style.minHeight)
      || !Number.isFinite(node.style.fontSize)
    ) {
      throw new WorkflowImportError(`Node ${node.id} memiliki data visual yang tidak valid.`);
    }
  }
  for (const node of document.nodes) {
    if (node.parentId !== null && !ids.has(node.parentId)) throw new WorkflowImportError(`Parent untuk node ${node.label || node.id} tidak ditemukan.`);
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    while (parentId) {
      if (seen.has(parentId)) throw new WorkflowImportError('Dokumen JSON mengandung cycle pada hierarki node.');
      seen.add(parentId);
      parentId = document.nodes.find((candidate) => candidate.id === parentId)?.parentId ?? null;
    }
    if (node.link) normalizedHttpUrl(node.link);
    for (const link of node.links ?? []) normalizedHttpUrl(link.url);
  }
  document.connectors = Array.isArray(document.connectors) ? document.connectors : [];
  document.drawings = Array.isArray(document.drawings) ? document.drawings : [];
  for (const connector of document.connectors) {
    if (!ids.has(connector.sourceId) || !ids.has(connector.targetId)) {
      throw new WorkflowImportError('Connector JSON mengarah ke node yang tidak ditemukan.');
    }
  }
  if (!document.mapId || !document.title || !document.layout || !document.theme || !document.updatedAt) {
    throw new WorkflowImportError('Metadata dokumen JSON belum lengkap.');
  }
  return document as MapDocument;
}

function nodeDepth(document: MapDocument, node: MapNode): number {
  let depth = 0;
  let parentId = node.parentId;
  while (parentId) {
    depth += 1;
    parentId = document.nodes.find((item) => item.id === parentId)?.parentId ?? null;
  }
  return depth;
}

export function parseJsonWorkflow(json: string, fileName = 'peta.json'): ImportPreview {
  if (new TextEncoder().encode(json).byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new WorkflowImportError('File JSON terlalu besar. Batas maksimum import adalah 2 MiB.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new WorkflowImportError('JSON tidak dapat dibaca. Periksa apakah file terpotong atau rusak.');
  }
  const document = validateJsonDocument(parsed);
  const warnings: string[] = [];
  const attachmentCount = document.nodes.reduce((sum, node) => sum + (node.attachments?.length ?? 0), 0);
  if (attachmentCount > 0) warnings.push('Referensi lampiran ikut diimpor, tetapi file binary harus tersedia pada storage yang sama.');
  return {
    document,
    fileName,
    format: 'json',
    stats: {
      nodes: document.nodes.length,
      maxDepth: Math.max(...document.nodes.map((node) => nodeDepth(document, node))),
      notes: document.nodes.filter((node) => Boolean(node.notes?.trim())).length,
      links: document.nodes.reduce((sum, node) => sum + (node.links?.length ?? 0) + (node.link ? 1 : 0), 0),
      headings: 0,
      listItems: 0,
    },
    warnings,
  };
}

export function parseWorkflowImport(text: string, fileName: string): ImportPreview {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) return parseMarkdownWorkflow(text, fileName);
  if (lowerName.endsWith('.json')) return parseJsonWorkflow(text, fileName);
  throw new WorkflowImportError('Jenis file tidak didukung. Pilih file .md, .markdown, atau .json.');
}

export function previewOutline(document: MapDocument, limit = 14): Array<{ id: string; label: string; depth: number }> {
  const root = document.nodes.find((node) => node.parentId === null);
  if (!root) return [];
  const result: Array<{ id: string; label: string; depth: number }> = [];
  const walk = (node: MapNode, depth: number) => {
    if (result.length >= limit) return;
    result.push({ id: node.id, label: node.label || 'Tanpa judul', depth });
    document.nodes
      .filter((item) => item.parentId === node.id)
      .sort((a, b) => a.order - b.order)
      .forEach((child) => walk(child, depth + 1));
  };
  walk(root, 0);
  return result;
}
