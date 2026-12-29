export type LayoutType = 'mindmap' | 'org_chart' | 'list';
export type MindmapDirection = 'right' | 'split';
export type NodeShape = 'rounded' | 'rectangle' | 'pill' | 'diamond' | 'circle' | 'hexagon' | 'underline' | 'cloud';
export type DrawingType = 'freehand' | 'highlighter' | 'rectangle' | 'diamond' | 'ellipse' | 'line' | 'arrow' | 'text' | 'image';

export interface Point { x: number; y: number; pressure?: number; t?: number }
export type NodeStylePreset = 'solid' | 'outline' | 'soft' | 'text';
export const NODE_STYLE_PRESETS: readonly { id: NodeStylePreset; label: string; description: string }[] = [
  { id: 'solid', label: 'Solid', description: 'Isi warna penuh untuk penekanan.' },
  { id: 'outline', label: 'Outline', description: 'Garis warna dengan isi mengikuti kanvas.' },
  { id: 'soft', label: 'Lembut', description: 'Isi warna ringan untuk kelompok informasi.' },
  { id: 'text', label: 'Teks', description: 'Label tanpa kartu untuk rincian ringkas.' },
];
export interface NodeStyle { color: string; textColor: string; shape: NodeShape; fontSize: number; width: number; minHeight: number; preset?: NodeStylePreset; sizeMode?: 'manual' }

export const NODE_COLOR_SWATCHES = [
  { id: 'teal', label: 'Teal', color: '#00b8a9', textColor: '#071014' },
  { id: 'gold', label: 'Gold', color: '#ffd166', textColor: '#071014' },
  { id: 'sky', label: 'Sky', color: '#57b8f4', textColor: '#071014' },
  { id: 'mint', label: 'Mint', color: '#7ee787', textColor: '#071014' },
  { id: 'coral', label: 'Coral', color: '#f97316', textColor: '#ffffff' },
  { id: 'lavender', label: 'Lavender', color: '#c084fc', textColor: '#071014' },
  { id: 'ruby', label: 'Ruby', color: '#ef4444', textColor: '#ffffff' },
  { id: 'slate', label: 'Slate', color: '#334155', textColor: '#f8fafc' },
  { id: 'indigo', label: 'Indigo', color: '#8aa1f1', textColor: '#071014' },
  { id: 'amber', label: 'Amber', color: '#f6ad55', textColor: '#071014' },
  { id: 'rose', label: 'Rose', color: '#ff6b6b', textColor: '#071014' },
] as const;

export type HierarchyLinePath = 'curved' | 'straight' | 'elbow' | 'rounded';
export type HierarchyLinePattern = 'solid' | 'dashed' | 'dotted';
export interface HierarchyLineStyle {
  path: HierarchyLinePath;
  pattern: HierarchyLinePattern;
  width: number;
  arrow?: boolean;
}
export const DEFAULT_HIERARCHY_LINE: Readonly<Required<HierarchyLineStyle>> = { path: 'curved', pattern: 'solid', width: 2.8, arrow: false };
export const HIERARCHY_ARROW_MARKER = { width: 6, height: 6, refX: 6, refY: 3, path: 'M 0 0 L 6 3 L 0 6 Z' } as const;
export const VISUAL_RECIPE_IDS = ['editorial', 'technical', 'orbit', 'decision', 'notebook', 'signal', 'cloud', 'flow', 'trace', 'capsule'] as const;
export type VisualRecipeId = typeof VISUAL_RECIPE_IDS[number];
export interface VisualRecipeNodeStyle { shape: NodeShape; preset: NodeStylePreset; fontSize: number }
export interface VisualRecipe {
  id: VisualRecipeId;
  label: string;
  description: string;
  styles: Readonly<Record<'root' | 'branch' | 'leaf', VisualRecipeNodeStyle>>;
  lines: Readonly<Record<'branch' | 'leaf', HierarchyLineStyle>>;
}

const recipeNode = (shape: NodeShape, preset: NodeStylePreset, fontSize: number): VisualRecipeNodeStyle => ({ shape, preset, fontSize });
const recipeLine = (path: HierarchyLinePath, pattern: HierarchyLinePattern, width: number, arrow = false): HierarchyLineStyle => ({ path, pattern, width, arrow });

export const VISUAL_RECIPES: readonly VisualRecipe[] = [
  { id: 'editorial', label: 'Editorial', description: 'Judul tegas, cabang garis bawah, dan rincian ringan.', styles: { root: recipeNode('rounded', 'solid', 24), branch: recipeNode('underline', 'outline', 20), leaf: recipeNode('underline', 'outline', 14) }, lines: { branch: recipeLine('curved', 'solid', 2), leaf: recipeLine('curved', 'solid', 1) } },
  { id: 'technical', label: 'Technical', description: 'Kartu persegi dan garis siku untuk struktur teknis.', styles: { root: recipeNode('rectangle', 'solid', 24), branch: recipeNode('rectangle', 'outline', 16), leaf: recipeNode('rounded', 'text', 14) }, lines: { branch: recipeLine('elbow', 'solid', 2.5), leaf: recipeLine('elbow', 'solid', 1.5) } },
  { id: 'orbit', label: 'Orbit', description: 'Elips utama dan kapsul ringan dengan garis melengkung.', styles: { root: recipeNode('circle', 'solid', 24), branch: recipeNode('pill', 'soft', 16), leaf: recipeNode('circle', 'outline', 14) }, lines: { branch: recipeLine('curved', 'solid', 3), leaf: recipeLine('curved', 'dotted', 1.5) } },
  { id: 'decision', label: 'Decision', description: 'Belah ketupat, segi enam, dan arah garis yang jelas.', styles: { root: recipeNode('diamond', 'solid', 24), branch: recipeNode('hexagon', 'outline', 16), leaf: recipeNode('rounded', 'soft', 14) }, lines: { branch: recipeLine('straight', 'solid', 2.5, true), leaf: recipeLine('straight', 'solid', 1.5, true) } },
  { id: 'notebook', label: 'Notebook', description: 'Kapsul outline dan kartu catatan dengan garis putus-putus.', styles: { root: recipeNode('pill', 'outline', 24), branch: recipeNode('rounded', 'soft', 16), leaf: recipeNode('underline', 'outline', 14) }, lines: { branch: recipeLine('curved', 'dashed', 2), leaf: recipeLine('curved', 'dashed', 1) } },
  { id: 'signal', label: 'Signal', description: 'Root solid, cabang persegi, dan daun segi enam.', styles: { root: recipeNode('rounded', 'solid', 24), branch: recipeNode('rectangle', 'outline', 16), leaf: recipeNode('hexagon', 'outline', 14) }, lines: { branch: recipeLine('straight', 'solid', 3), leaf: recipeLine('straight', 'dotted', 1.5) } },
  { id: 'cloud', label: 'Cloud', description: 'Awan lembut dan sudut garis bulat untuk eksplorasi ide.', styles: { root: recipeNode('cloud', 'soft', 24), branch: recipeNode('pill', 'soft', 16), leaf: recipeNode('cloud', 'outline', 14) }, lines: { branch: recipeLine('rounded', 'solid', 2), leaf: recipeLine('rounded', 'dotted', 1) } },
  { id: 'flow', label: 'Flow', description: 'Kapsul berurutan dengan garis siku berpanah.', styles: { root: recipeNode('pill', 'solid', 24), branch: recipeNode('pill', 'outline', 16), leaf: recipeNode('rectangle', 'text', 14) }, lines: { branch: recipeLine('elbow', 'solid', 2, true), leaf: recipeLine('elbow', 'dashed', 1.5, true) } },
  { id: 'trace', label: 'Trace', description: 'Kartu outline, garis tipis, dan rincian tanpa isi kartu.', styles: { root: recipeNode('rectangle', 'outline', 24), branch: recipeNode('underline', 'outline', 16), leaf: recipeNode('rectangle', 'text', 14) }, lines: { branch: recipeLine('straight', 'solid', 1.5), leaf: recipeLine('straight', 'dotted', 1) } },
  { id: 'capsule', label: 'Capsule', description: 'Kapsul solid, cabang lembut, dan garis dengan sudut bulat.', styles: { root: recipeNode('pill', 'solid', 24), branch: recipeNode('pill', 'soft', 16), leaf: recipeNode('rounded', 'outline', 14) }, lines: { branch: recipeLine('rounded', 'dashed', 2.5), leaf: recipeLine('rounded', 'solid', 1.5) } },
];

export function isVisualRecipeId(value: unknown): value is VisualRecipeId {
  return typeof value === 'string' && (VISUAL_RECIPE_IDS as readonly string[]).includes(value);
}

export function resolveVisualRecipe(id: VisualRecipeId): VisualRecipe {
  const recipe = VISUAL_RECIPES.find((item) => item.id === id);
  if (!recipe) throw new Error('Resep visual tidak dikenal');
  return recipe;
}

export interface ThemePalette {
  canvas: string;
  panel: string;
  text: string;
  muted: string;
  accent: string;
  grid: string;
}

export const THEMES = {
  minimal: { canvas: '#0b0f14', panel: '#111923', text: '#e9f0f7', muted: '#8ca0b3', accent: '#00b8a9', grid: '#17222d' },
  forest: { canvas: '#08130f', panel: '#10231b', text: '#eef9f0', muted: '#8ab29a', accent: '#63d38a', grid: '#18372a' },
  ocean: { canvas: '#08121e', panel: '#10243a', text: '#eaf6ff', muted: '#8eafc9', accent: '#57b8f4', grid: '#18334b' },
  sunset: { canvas: '#1b1113', panel: '#2b181b', text: '#fff2eb', muted: '#caa39a', accent: '#ff9c67', grid: '#48252a' },
  paper: { canvas: '#191613', panel: '#27221d', text: '#f6eee3', muted: '#bfad98', accent: '#ddaa78', grid: '#3c3228' },
  ink: { canvas: '#10151d', panel: '#1d2530', text: '#edf1f7', muted: '#a5b1c2', accent: '#a9bfdb', grid: '#293747' },
  studio: { canvas: '#191523', panel: '#292137', text: '#f4edff', muted: '#baaaca', accent: '#c2a0ee', grid: '#3d2f52' },
  blueprint: { canvas: '#091b2b', panel: '#102a40', text: '#e9f5ff', muted: '#94b8d5', accent: '#79c7f2', grid: '#224967' },
  mono: { canvas: '#141414', panel: '#242424', text: '#f1f1f1', muted: '#b2b2b2', accent: '#c4c4c4', grid: '#373737' },
} as const;

export type ThemeName = keyof typeof THEMES;
export type NodeHierarchy = 'root' | 'branch' | 'leaf';

export interface ThemeDefinition {
  id: ThemeName;
  label: string;
  description: string;
  legacy: boolean;
  light: ThemePalette;
  dark: ThemePalette;
  nodeDefaults: Readonly<Record<NodeHierarchy, NodeStyle>>;
}

const light = (canvas: string, accent: string, grid: string): ThemePalette => ({
  canvas, accent, grid, panel: '#ffffff', text: '#14212b', muted: '#526575',
});

function defaults(color: string, branchPreset: NodeStylePreset = 'solid', leafPreset: NodeStylePreset = branchPreset, shape: NodeStyle['shape'] = 'rounded'): ThemeDefinition['nodeDefaults'] {
  const base = { color, textColor: '#071014', shape, width: 160, minHeight: 52 };
  return {
    root: { ...base, preset: 'solid', fontSize: 22 },
    branch: { ...base, preset: branchPreset, fontSize: 16 },
    leaf: { ...base, preset: leafPreset, fontSize: 14 },
  };
}

export const THEME_CATALOG: readonly ThemeDefinition[] = [
  { id: 'minimal', label: 'Minimal', description: 'Netral dan fokus untuk pekerjaan harian.', legacy: true, light: light('#f5f7f9', '#007e73', '#526575'), dark: THEMES.minimal, nodeDefaults: defaults('#00b8a9') },
  { id: 'forest', label: 'Forest', description: 'Tenang untuk planning bertahap dan refleksi.', legacy: true, light: light('#f0f8f2', '#237947', '#18693b'), dark: THEMES.forest, nodeDefaults: defaults('#63d38a') },
  { id: 'ocean', label: 'Ocean', description: 'Jernih untuk strategi, riset, dan keputusan.', legacy: true, light: light('#f0f7fc', '#246b98', '#195f89'), dark: THEMES.ocean, nodeDefaults: defaults('#57b8f4') },
  { id: 'sunset', label: 'Sunset', description: 'Hangat untuk ide dan sesi kolaborasi.', legacy: true, light: light('#fff5f0', '#a4502e', '#994423'), dark: THEMES.sunset, nodeDefaults: defaults('#ff9c67') },
  { id: 'paper', label: 'Paper', description: 'Kanvas hangat dan cabang ringan untuk catatan panjang.', legacy: false, light: { ...light('#faf6ed', '#8c532b', '#9d876e'), panel: '#fffcf5' }, dark: THEMES.paper, nodeDefaults: defaults('#b77946', 'outline', 'text') },
  { id: 'ink', label: 'Ink', description: 'Hierarki tegas dengan warna terbatas untuk peta padat.', legacy: false, light: light('#f3f5f8', '#334155', '#718096'), dark: THEMES.ink, nodeDefaults: defaults('#475569', 'outline', 'text') },
  { id: 'studio', label: 'Studio', description: 'Kartu lembut untuk ide, gambar, dan referensi visual.', legacy: false, light: light('#f8f5fc', '#7952a8', '#967fb2'), dark: THEMES.studio, nodeDefaults: defaults('#a67bd2', 'soft', 'outline') },
  { id: 'blueprint', label: 'Blueprint', description: 'Garis teratur untuk alur teknis dan keputusan.', legacy: false, light: light('#edf6fc', '#236a9b', '#5785a6'), dark: THEMES.blueprint, nodeDefaults: defaults('#3688bc', 'outline', 'text', 'rectangle') },
  { id: 'mono', label: 'Mono', description: 'Bobot dan outline membedakan hierarki tanpa warna.', legacy: false, light: { ...light('#f6f6f6', '#3f3f3f', '#808080'), text: '#191919', muted: '#555555' }, dark: THEMES.mono, nodeDefaults: defaults('#525252', 'outline', 'text') },
];

export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEMES, value);
}

/** Unknown identifiers survive document reads; all presentation surfaces use this fallback. */
export function resolveThemeName(theme: string | undefined): ThemeName {
  return isThemeName(theme) ? theme : 'minimal';
}

export function resolveThemeDefinition(theme: string | undefined): ThemeDefinition {
  return THEME_CATALOG.find((item) => item.id === resolveThemeName(theme))!;
}

/** Materialize defaults only for creation or an explicitly requested reset. */
export function resolveThemeNodeStyle(theme: string | undefined, hierarchy: NodeHierarchy): NodeStyle {
  return { ...resolveThemeDefinition(theme).nodeDefaults[hierarchy] };
}


export interface NodeLink { id: string; url: string; title?: string }
export interface NodeAttachmentRef {
  id: string;
  attachmentId: string;
  kind: 'image' | 'file';
  order: number;
  originalName?: string;
  mimeType?: string;
  sizeBytes?: number;
  caption?: string;
  altText?: string;
  decorative?: boolean;
  displayMode?: 'list' | 'thumbnail';
}
export interface MapNode {
  id: string; parentId: string | null; order: number; label: string; x: number; y: number;
  collapsed: boolean; manual: boolean; style: NodeStyle; notes?: string; icon?: string; link?: string;
  links?: NodeLink[]; attachments?: NodeAttachmentRef[];
  /** The style of this node's incoming hierarchy edge; root has no incoming edge. */
  hierarchyLine?: HierarchyLineStyle;
  visualRecipe?: VisualRecipeId | null;
  inheritChildColor?: boolean;
}
export interface Connector { id: string; sourceId: string; targetId: string; label?: string; color: string; dashed: boolean; arrow: boolean }
export interface Drawing { id: string; type: DrawingType; points?: Point[]; x: number; y: number; width: number; height: number; rotation: number; color: string; fill?: string; opacity: number; text?: string; attachmentId?: string }
export interface EditorPreferences { autoLayoutOnCreate?: boolean; visualRecipe?: VisualRecipeId }
export interface MapDocument {
  schemaVersion: 1; mapId: string; title: string; layout: LayoutType; mindmapDirection?: MindmapDirection; theme: string; nodes: MapNode[]; connectors: Connector[]; drawings: Drawing[]; editorPreferences?: EditorPreferences; updatedAt: string; documentRevision?: number;
  hierarchyLine?: HierarchyLineStyle;
}

export const DOCUMENT_LIMITS = {
  id: 256,
  title: 220,
  label: 10_000,
  notes: 100_000,
  url: 2_048,
  metadata: 500,
  nodes: 2_000,
  connectors: 10_000,
  drawings: 10_000,
  pointsPerDrawing: 20_000,
  totalDrawingPoints: 200_000,
  attachmentsPerNode: 100,
  linksPerNode: 100,
  coordinate: 10_000_000,
  dimension: 1_000_000,
} as const;

export class DocumentValidationError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.path = path;
    this.name = 'DocumentValidationError';
  }
}

export interface NormalizeMapDocumentOptions {
  /** Strict mode rejects malformed requests. Legacy mode repairs bounded defaults while reading stored v1 data. */
  mode?: 'strict' | 'legacy';
  mapId?: string;
  updatedAt?: string;
}
export interface NodeVisualStyle {
  surfaceColor: string;
  borderColor: string;
  textColor: string;
  placeholderTextColor: string;
  accentColor: string;
  selectionRingColor: string;
  focusRingColor: string;
  strokeWidth: number;
  fontWeight: number;
  shadow: boolean;
}
export interface NodeConnectorGeometry {
  path: string;
  source: Point;
  target: Point;
  orientation: 'horizontal' | 'vertical';
  sourceSide: -1 | 0 | 1;
  targetSide: -1 | 0 | 1;
}
/** Shared presentation tokens used by the editor, readonly viewer, and exports. */
export interface MapVisualTokens {
  canvas: string;
  panel: string;
  text: string;
  muted: string;
  accent: string;
  grid: string;
  edgeHalo: string;
  connectorLabel: string;
  attachmentSurface: string;
  attachmentBorder: string;
  portBackground: string;
  selectionRing: string;
  focusRing: string;
}
export const NODE_COMFORT_RING = '#00b8a9';
export const NODE_TEXT_ON_LIGHT = '#071014';
export const NODE_TEXT_ON_DARK = '#f8fafc';
export const NODE_CANVAS_SURFACE = '#090d12';
export const NODE_CONNECTOR_PORT_OFFSET = 16;
/**
 * Keep a small, deterministic bridge visible when adjacent node surfaces are
 * closer than the normal port spacing.  Without this clamp the two endpoint
 * offsets can overlap and the entire connector is painted underneath nodes.
 */
export const NODE_CONNECTOR_MIN_VISIBLE_GAP = 8;
export const NODE_CONNECTOR_CURVE_MIN = 46;
export const NODE_CONNECTOR_CURVE_MAX = 170;
function parseHexColor(value: string): [number, number, number] | null {
  const hex = value.trim();
  const full = /^#([0-9a-f]{6})$/i.exec(hex);
  if (full) {
    const raw = full[1]!;
    return [
      Number.parseInt(raw.slice(0, 2), 16),
      Number.parseInt(raw.slice(2, 4), 16),
      Number.parseInt(raw.slice(4, 6), 16),
    ];
  }
  const short = /^#([0-9a-f]{3})$/i.exec(hex);
  if (!short) return null;
  return short[1]!.split('').map((channel) => Number.parseInt(channel + channel, 16)) as [number, number, number];
}

function channelLuminance(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.03928
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number | null {
  const rgb = parseHexColor(hex);
  if (!rgb) return null;
  return (
    0.2126 * channelLuminance(rgb[0])
    + 0.7152 * channelLuminance(rgb[1])
    + 0.0722 * channelLuminance(rgb[2])
  );
}

function blendHexColors(base: string, target: string, ratio: number): string | null {
  const baseRgb = parseHexColor(base);
  const targetRgb = parseHexColor(target);
  if (!baseRgb || !targetRgb) return null;

  const mixChannel = (index: number) => Math.round(baseRgb[index]! * (1 - ratio) + targetRgb[index]! * ratio);
  return `#${[0, 1, 2].map((index) => mixChannel(index).toString(16).padStart(2, '0')).join('')}`;
}

export function contrastRatio(foreground: string, background: string): number | null {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  if (first === null || second === null) return null;
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function contrastSafeColor(preferred: string, background: string, minimum = 3): string {
  if ((contrastRatio(preferred, background) ?? 0) >= minimum) return preferred;
  const backgroundLuminance = relativeLuminance(background) ?? 0;
  const target = backgroundLuminance > 0.5 ? NODE_TEXT_ON_LIGHT : NODE_TEXT_ON_DARK;
  for (const ratio of [0.2, 0.35, 0.5, 0.65, 0.8, 1]) {
    const candidate = blendHexColors(preferred, target, ratio);
    if (candidate && (contrastRatio(candidate, background) ?? 0) >= minimum) return candidate;
  }
  return target;
}

/**
 * Resolve map presentation tokens for the document theme and app color mode.
 * The returned colors are concrete values so they are safe for SVG/PDF export.
 */
export function resolveMapVisualTokens(theme: string | undefined, colorMode: 'dark' | 'light' = 'dark'): MapVisualTokens {
  const definition = resolveThemeDefinition(theme);
  const light = colorMode === 'light';
  const base = light ? definition.light : definition.dark;
  const canvas = base.canvas;
  const grid = base.grid;
  const connectorLabel = light ? '#14212b' : '#e9f0f7';
  const edgeHalo = canvas;
  const attachmentSurface = light ? '#ffffff' : base.panel;
  const attachmentBorder = light ? '#7f929f' : '#3b4d60';
  const portBackground = canvas;
  const ring = contrastSafeColor(light ? '#006e64' : base.accent, canvas, 3);
  return {
    canvas,
    panel: base.panel,
    text: base.text,
    muted: base.muted,
    accent: contrastSafeColor(base.accent, canvas, 3),
    grid,
    edgeHalo,
    connectorLabel,
    attachmentSurface,
    attachmentBorder,
    portBackground,
    selectionRing: ring,
    focusRing: ring,
  };
}

/** Resolve a parent branch color that remains visible against this map canvas. */
export function resolveNodeEdgeColor(node: MapNode, tokens: MapVisualTokens): string {
  return contrastSafeColor(node.style.color, tokens.canvas, 3);
}

export function resolveEdgeColor(color: string | undefined, tokens: MapVisualTokens): string {
  return contrastSafeColor(color || tokens.accent, tokens.canvas, 3);
}

function readableTextColor(background: string, preferred: string): string {
  const preferredRatio = contrastRatio(preferred, background);
  if (preferredRatio !== null && preferredRatio >= 4.5) return preferred;

  const darkRatio = contrastRatio(NODE_TEXT_ON_LIGHT, background) ?? 0;
  const lightRatio = contrastRatio(NODE_TEXT_ON_DARK, background) ?? 0;
  return darkRatio >= lightRatio ? NODE_TEXT_ON_LIGHT : NODE_TEXT_ON_DARK;
}

function branchBorderColor(surfaceColor: string, textColor: string): string {
  const luminance = relativeLuminance(surfaceColor);
  if (luminance !== null && luminance < 0.38) {
    return blendHexColors(surfaceColor, NODE_TEXT_ON_DARK, 0.16) ?? textColor;
  }

  return blendHexColors(surfaceColor, NODE_CANVAS_SURFACE, 0.16) ?? textColor;
}

export function resolveNodeVisualStyle(node: MapNode, tokens?: MapVisualTokens): NodeVisualStyle {
  const isRoot = node.parentId === null;
  const preset = node.style.preset ?? 'solid';
  const canvas = tokens?.canvas ?? NODE_CANVAS_SURFACE;
  const underline = node.style.shape === 'underline';
  const surfaceColor = preset === 'text' || underline ? 'transparent' : preset === 'outline' ? canvas
    : preset === 'soft' ? blendHexColors(canvas, node.style.color, 0.18) ?? canvas
      : node.style.color;
  const background = preset === 'text' || underline ? canvas : surfaceColor;
  const textColor = preset === 'text' ? contrastSafeColor(node.style.color, canvas, 4.5)
    : readableTextColor(background, node.style.textColor);
  const borderColor = preset === 'text' ? 'transparent'
    : preset === 'outline' || underline ? contrastSafeColor(node.style.color, canvas, 3)
      : preset === 'soft' ? contrastSafeColor(node.style.color, surfaceColor, 3)
        : isRoot ? 'transparent' : branchBorderColor(surfaceColor, textColor);
  return {
    surfaceColor,
    borderColor,
    textColor,
    placeholderTextColor: textColor,
    accentColor: node.style.color,
    selectionRingColor: tokens?.selectionRing ?? NODE_COMFORT_RING,
    focusRingColor: tokens?.focusRing ?? NODE_COMFORT_RING,
    strokeWidth: preset === 'text' ? 0 : preset === 'outline' || underline ? 2 : isRoot && preset === 'solid' ? 0 : 1.5,
    fontWeight: node.style.preset ? isRoot ? 700 : 600 : 700,
    shadow: preset === 'solid' && !underline,
  };
}

export function wrapText(text: string, maxCharsPerLine = 28): string[] {
  if (!text) return [''];
  const rawLines = text.split('\n');
  const result: string[] = [];

  for (const line of rawLines) {
    if (line.length <= maxCharsPerLine) {
      result.push(line);
      continue;
    }
    const words = line.trim().split(/\s+/);
    let current = '';
    for (const w of words) {
      if (w.length > maxCharsPerLine) {
        if (current) {
          result.push(current);
          current = '';
        }
        for (let start = 0; start < w.length; start += maxCharsPerLine) {
          result.push(w.slice(start, start + maxCharsPerLine));
        }
        continue;
      }
      if ((current + (current ? ' ' : '') + w).length <= maxCharsPerLine) {
        current = current + (current ? ' ' : '') + w;
      } else {
        if (current) result.push(current);
        current = w;
      }
    }
    if (current) result.push(current);
  }
  return result.length > 0 ? result : [''];
}

export interface NodeContentBox { x: number; y: number; width: number; height: number }
export interface NodeTextLayout {
  lines: string[];
  contentBox: NodeContentBox;
  lineHeight: number;
  firstBaseline: number;
  centerX: number;
  fontSize: number;
  truncated: boolean;
}

/** Coordinates are relative to the top-left of the label shape, excluding media. */
export function computeNodeContentBox(shape: NodeShape, width: number, height: number): NodeContentBox {
  const horizontalPadding = Math.min(width / 4, 14);
  const verticalPadding = Math.min(height / 4, 11);
  let safeWidth = width - horizontalPadding * 2;
  let safeHeight = height - verticalPadding * 2;
  let centerY = height / 2;
  if (shape === 'diamond') {
    safeWidth = width * 0.48;
    safeHeight = height * 0.48;
  } else if (shape === 'circle') {
    safeWidth = width * 0.68;
    safeHeight = height * 0.68;
  } else if (shape === 'cloud') {
    safeWidth = width * 0.64;
    safeHeight = height * 0.5;
    centerY = height * 0.53;
  } else if (shape === 'hexagon') {
    safeWidth = width - 2 * Math.min(28, width * 0.16) - 12;
  } else if (shape === 'pill') {
    safeWidth = width - Math.min(width * 0.5, Math.max(28, height * 0.35));
    safeHeight = height * 0.7;
  }
  return {
    x: (width - safeWidth) / 2,
    y: centerY - safeHeight / 2,
    width: Math.max(1, safeWidth),
    height: Math.max(1, safeHeight),
  };
}

export function measureNodeTextWidth(text: string, fontSize: number): number {
  // Conservative envelopes for Jakarta 600/700 and common fallback glyphs.
  return [...text].reduce((width, char) => width + (/\s/u.test(char) ? 0.4
    : /[ilIj.,'!:;|]/u.test(char) ? 0.4
      : /[MWmw@%&]/u.test(char) ? 1.1
        : /[A-Z]/u.test(char) ? 0.95
          : /[0-9]/u.test(char) ? 0.8
            : /\p{Extended_Pictographic}/u.test(char) ? 1.25
              : char.codePointAt(0)! > 0x7f ? 1.15 : 0.72) * fontSize, 0);
}

function wrapNodeText(text: string, maxWidth: number, fontSize: number): string[] {
  const result: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (!rawLine.trim()) { result.push(''); continue; }
    let current = '';
    for (const word of rawLine.trim().split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureNodeTextWidth(candidate, fontSize) <= maxWidth) { current = candidate; continue; }
      if (current) { result.push(current); current = ''; }
      for (const char of word) {
        if (current && measureNodeTextWidth(current + char, fontSize) > maxWidth) {
          result.push(current);
          current = '';
        }
        current += char;
      }
    }
    result.push(current);
  }
  return result.length ? result : [''];
}

export function computeNodeDimensions(label: string, fontSize = 16, shape: NodeShape = 'rounded'): { width: number; minHeight: number; lines: string[] } {
  const maxChars = fontSize >= 24 ? 18 : fontSize >= 18 ? 22 : 28;
  const text = (label || '').trim();
  const textWidthBudget = maxChars * fontSize * 0.6;
  const lines = wrapNodeText(text, textWidthBudget, fontSize);
  const legacyWidth = Math.max(...wrapText(text, maxChars).map((line) => line.length * fontSize * 0.6));
  const estimatedTextWidth = Math.ceil(Math.max(fontSize * 3.6, legacyWidth, ...lines.map((line) => measureNodeTextWidth(line, fontSize))));
  const lineHeight = Math.round(fontSize * 1.35);
  const textHeight = lines.length * lineHeight;
  const horizontalPadding = shape === 'pill' ? Math.max(38, fontSize * 2.2) : shape === 'circle' ? Math.max(36, fontSize * 2) : Math.max(28, fontSize * 1.8);
  let width = Math.max(140, Math.ceil(fontSize * 7.5), estimatedTextWidth + Math.round(horizontalPadding));
  let minHeight = Math.max(42, textHeight + Math.max(22, Math.round(fontSize * 1.4)));
  if (shape === 'diamond') {
    width = Math.max(width, Math.ceil((estimatedTextWidth + 8) / 0.48));
    minHeight = Math.max(minHeight, Math.ceil((textHeight + 8) / 0.48));
  } else if (shape === 'circle') {
    width = Math.max(width, Math.ceil((estimatedTextWidth + 8) / 0.68));
    minHeight = Math.max(minHeight, Math.ceil((textHeight + 8) / 0.68));
  } else if (shape === 'cloud') {
    width = Math.max(width, Math.ceil((estimatedTextWidth + 8) / 0.64));
    minHeight = Math.max(minHeight, Math.ceil((textHeight + 8) / 0.5));
  } else if (shape === 'hexagon') {
    width = Math.max(width, estimatedTextWidth + 68);
  } else if (shape === 'pill') {
    minHeight = Math.max(minHeight, Math.ceil((textHeight + 8) / 0.7));
    width = Math.max(width, Math.ceil(estimatedTextWidth + minHeight * 0.35 + 8));
  }
  return { width, minHeight, lines };
}

/** User dimensions are minimum bounds; text keeps its font size and can grow vertically. */
export const MANUAL_NODE_SIZE_LIMITS = { minWidth: 80, maxWidth: 2000, minHeight: 42, maxHeight: 2000 } as const;

export function computeNodeSizing(node: MapNode, label = node.label): { width: number; minHeight: number; lines: string[] } {
  if (node.style.sizeMode !== 'manual') return computeNodeDimensions(label, node.style.fontSize, node.style.shape);
  const { fontSize, shape } = node.style;
  // At least one full glyph must fit in the narrowest supported shape.
  const width = Math.max(node.style.width, MANUAL_NODE_SIZE_LIMITS.minWidth, Math.ceil(fontSize * 1.25 / 0.48));
  let minHeight = Math.max(node.style.minHeight, MANUAL_NODE_SIZE_LIMITS.minHeight);
  let lines: string[] = [];
  // Content widths can depend on height (pill); the capped inset converges after growth.
  for (let step = 0; step < 12; step += 1) {
    const box = computeNodeContentBox(shape, width, minHeight);
    lines = wrapNodeText(label, box.width, fontSize);
    const required = Math.max(1, lines.length) * Math.round(fontSize * 1.35);
    if (box.height >= required) break;
    const ratio = shape === 'diamond' ? 0.48 : shape === 'circle' ? 0.68 : shape === 'cloud' ? 0.5 : shape === 'pill' ? 0.7 : 1;
    minHeight = Math.max(minHeight + 1, Math.ceil(required / ratio) + (ratio === 1 ? 22 : 1));
  }
  return { width, minHeight, lines };
}

export function computeNodeTextLayout(node: MapNode, base: { width: number; minHeight: number } = node.style): NodeTextLayout {
  if (node.style.sizeMode === 'manual' && base === node.style) base = computeNodeSizing(node);
  const contentBox = computeNodeContentBox(node.style.shape, base.width, base.minHeight);
  let fontSize = Math.min(node.style.fontSize, contentBox.width / 1.05, contentBox.height / 1.35);
  let lines = wrapNodeText(node.label || '', contentBox.width, fontSize);
  const minimum = Math.min(fontSize, 10);
  while (lines.length * Math.round(fontSize * 1.35) > contentBox.height && fontSize > minimum) {
    fontSize = Math.max(minimum, fontSize - 1);
    lines = wrapNodeText(node.label || '', contentBox.width, fontSize);
  }
  const lineHeight = Math.max(1, Math.round(fontSize * 1.35));
  const maximumLines = Math.max(1, Math.floor(contentBox.height / lineHeight));
  const truncated = lines.length > maximumLines;
  if (truncated) {
    lines = lines.slice(0, maximumLines);
    let last = lines[lines.length - 1]!;
    while (last && measureNodeTextWidth(`${last}…`, fontSize) > contentBox.width) last = [...last].slice(0, -1).join('');
    lines[lines.length - 1] = `${last}…`;
  }
  return {
    lines,
    contentBox,
    lineHeight,
    firstBaseline: contentBox.y + contentBox.height / 2 - (lines.length - 1) * lineHeight / 2,
    centerX: contentBox.x + contentBox.width / 2,
    fontSize,
    truncated,
  };
}

export interface NodeRenderDimensions {
  width: number;
  height: number;
  baseHeight: number;
  mediaHeight: number;
  labelCenterOffsetY: number;
}

/**
 * Canonical visual bounds used by layout, hit testing, previews, and export.
 * Attachment metadata stays a reference; binary content never enters the document.
 */
export function computeNodeRenderDimensions(
  node: MapNode,
  base: { width: number; minHeight: number } = node.style,
): NodeRenderDimensions {
  if (node.style.sizeMode === 'manual' && base === node.style) base = computeNodeSizing(node);
  const attachmentCount = node.attachments?.length ?? 0;
  const linkCount = node.links?.length ?? (node.link ? 1 : 0);
  const resourceCount = attachmentCount + linkCount;
  const mediaHeight = resourceCount > 0 ? 132 : 0;
  return {
    width: resourceCount > 0 ? Math.max(260, base.width) : base.width,
    height: base.minHeight + mediaHeight,
    baseHeight: base.minHeight,
    mediaHeight,
    labelCenterOffsetY: -mediaHeight / 2,
  };
}

export interface DocumentSceneBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface DocumentSceneBoundsOptions {
  /** Ignore descendants hidden by a collapsed node when calculating the scene. */
  visibleOnly?: boolean;
  /** Treat these collapsed nodes as temporarily expanded for read-only navigation. */
  expandedNodeIds?: ReadonlySet<string>;
  includeDrawings?: boolean;
  includeConnectors?: boolean;
  padding?: number;
}

function rotatedDrawingBounds(drawing: Drawing): { minX: number; minY: number; maxX: number; maxY: number } {
  const width = Math.abs(drawing.width);
  const height = Math.abs(drawing.height);
  const centerX = drawing.x + drawing.width / 2;
  const centerY = drawing.y + drawing.height / 2;
  const radians = (drawing.rotation * Math.PI) / 180;
  const extentX = Math.abs(width / 2 * Math.cos(radians)) + Math.abs(height / 2 * Math.sin(radians));
  const extentY = Math.abs(width / 2 * Math.sin(radians)) + Math.abs(height / 2 * Math.cos(radians));
  return {
    minX: centerX - extentX,
    minY: centerY - extentY,
    maxX: centerX + extentX,
    maxY: centerY + extentY,
  };
}

/**
 * Returns the single scene rectangle used by fit-to-view, the minimap, and
 * export consumers. Keeping this in the document contract prevents each
 * surface from silently choosing a different coordinate system.
 */
export function computeDocumentSceneBounds(
  document: MapDocument,
  options: DocumentSceneBoundsOptions = {},
): DocumentSceneBounds {
  const visibleOnly = options.visibleOnly ?? false;
  const includeDrawings = options.includeDrawings ?? true;
  const includeConnectors = options.includeConnectors ?? true;
  const expandedNodeIds = options.expandedNodeIds ?? new Set<string>();
  const padding = Math.max(0, Number.isFinite(options.padding) ? options.padding! : 0);
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]));
  const hidden = new Set<string>();

  if (visibleOnly) {
    const childrenByParent = new Map<string, string[]>();
    for (const node of document.nodes) {
      if (!node.parentId) continue;
      const siblings = childrenByParent.get(node.parentId) ?? [];
      siblings.push(node.id);
      childrenByParent.set(node.parentId, siblings);
    }
    const pending = document.nodes
      .filter((node) => node.collapsed && !expandedNodeIds.has(node.id))
      .map((node) => node.id);
    while (pending.length > 0) {
      const parentId = pending.pop()!;
      for (const childId of childrenByParent.get(parentId) ?? []) {
        if (hidden.has(childId)) continue;
        hidden.add(childId);
        pending.push(childId);
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const addBounds = (bounds: { minX: number; minY: number; maxX: number; maxY: number }) => {
    if (![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)) return;
    minX = Math.min(minX, bounds.minX);
    minY = Math.min(minY, bounds.minY);
    maxX = Math.max(maxX, bounds.maxX);
    maxY = Math.max(maxY, bounds.maxY);
  };

  for (const node of document.nodes) {
    if (hidden.has(node.id)) continue;
    const rendered = computeNodeRenderDimensions(node);
    addBounds({
      minX: node.x - rendered.width / 2,
      minY: node.y - rendered.height / 2,
      maxX: node.x + rendered.width / 2,
      maxY: node.y + rendered.height / 2,
    });
  }

  if (includeDrawings) {
    for (const drawing of document.drawings ?? []) {
      const points = drawing.points ?? [];
      if (points.length > 0) {
        const xs = points.map((point) => point.x).filter(Number.isFinite);
        const ys = points.map((point) => point.y).filter(Number.isFinite);
        if (xs.length > 0 && ys.length > 0) {
          const strokePadding = drawing.type === 'highlighter' ? 10 : 4;
          addBounds({
            minX: Math.min(...xs) - strokePadding,
            minY: Math.min(...ys) - strokePadding,
            maxX: Math.max(...xs) + strokePadding,
            maxY: Math.max(...ys) + strokePadding,
          });
          continue;
        }
      }
      addBounds(rotatedDrawingBounds(drawing));
    }
  }

  if (includeConnectors) {
    for (const connector of document.connectors ?? []) {
      const source = nodeById.get(connector.sourceId);
      const target = nodeById.get(connector.targetId);
      if (!source || !target || hidden.has(source.id) || hidden.has(target.id)) continue;
      addBounds({
        minX: Math.min(source.x, target.x) - 16,
        minY: Math.min(source.y, target.y) - 16,
        maxX: Math.max(source.x, target.x) + 16,
        maxY: Math.max(source.y, target.y) + 16,
      });
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }

  minX -= padding;
  minY -= padding;
  maxX += padding;
  maxY += padding;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function formatCoord(value: number): number {
  return Number(value.toFixed(2));
}

function boundedConnectorCurve(distance: number): number {
  return Math.min(NODE_CONNECTOR_CURVE_MAX, Math.max(NODE_CONNECTOR_CURVE_MIN, distance * 0.45));
}

function connectorPortOffset(
  parent: MapNode,
  node: MapNode,
  layout: LayoutType,
  parentRendered: ReturnType<typeof computeNodeRenderDimensions>,
  nodeRendered: ReturnType<typeof computeNodeRenderDimensions>,
): number {
  const centerDistance = layout === 'org_chart'
    ? Math.abs(node.y - parent.y)
    : Math.abs(node.x - parent.x);
  const surfaceSpan = layout === 'org_chart'
    ? (parentRendered.height + nodeRendered.height) / 2
    : (parentRendered.width + nodeRendered.width) / 2;
  const availableGap = centerDistance - surfaceSpan;
  if (availableGap >= (NODE_CONNECTOR_PORT_OFFSET * 2) + NODE_CONNECTOR_MIN_VISIBLE_GAP) {
    return NODE_CONNECTOR_PORT_OFFSET;
  }
  return Math.max(0, Math.min(
    NODE_CONNECTOR_PORT_OFFSET,
    (availableGap - NODE_CONNECTOR_MIN_VISIBLE_GAP) / 2,
  ));
}

export function resolveNodeConnectorGeometry(parent: MapNode, node: MapNode, layout: LayoutType): NodeConnectorGeometry {
  const parentRendered = computeNodeRenderDimensions(parent);
  const nodeRendered = computeNodeRenderDimensions(node);
  const portOffset = connectorPortOffset(parent, node, layout, parentRendered, nodeRendered);

  if (layout === 'org_chart') {
    const source = {
      x: formatCoord(parent.x),
      y: formatCoord(parent.y + parentRendered.height / 2 + portOffset),
    };
    const target = {
      x: formatCoord(node.x),
      y: formatCoord(node.y - nodeRendered.height / 2 - portOffset),
    };
    const curve = boundedConnectorCurve(Math.abs(target.y - source.y));
    return {
      path: `M ${source.x} ${source.y} C ${source.x} ${formatCoord(source.y + curve)}, ${target.x} ${formatCoord(target.y - curve)}, ${target.x} ${target.y}`,
      source,
      target,
      orientation: 'vertical',
      sourceSide: 0,
      targetSide: 0,
    };
  }

  const side: -1 | 1 = node.x >= parent.x ? 1 : -1;
  const source = {
    x: formatCoord(parent.x + side * (parentRendered.width / 2 + portOffset)),
    y: formatCoord(parent.y + parentRendered.labelCenterOffsetY),
  };
  const target = {
    x: formatCoord(node.x - side * (nodeRendered.width / 2 + portOffset)),
    y: formatCoord(node.y + nodeRendered.labelCenterOffsetY),
  };
  const curve = boundedConnectorCurve(Math.abs(target.x - source.x));

  return {
    path: `M ${source.x} ${source.y} C ${formatCoord(source.x + side * curve)} ${source.y}, ${formatCoord(target.x - side * curve)} ${target.y}, ${target.x} ${target.y}`,
    source,
    target,
    orientation: 'horizontal',
    sourceSide: side,
    targetSide: (side * -1) as -1 | 1,
  };
}

export function resolveHierarchyLineStyle(doc: MapDocument, node: MapNode): Required<HierarchyLineStyle> {
  const source = node.hierarchyLine ?? doc.hierarchyLine;
  return {
    path: source && ['curved', 'straight', 'elbow', 'rounded'].includes(source.path) ? source.path : 'curved',
    pattern: source && ['solid', 'dashed', 'dotted'].includes(source.pattern) ? source.pattern : 'solid',
    width: source && Number.isFinite(source.width) ? Math.min(6, Math.max(1, source.width)) : 2.8,
    arrow: source?.arrow === true,
  };
}

export function hierarchyLineDasharray(style: HierarchyLineStyle): string | undefined {
  if (style.pattern === 'dashed') return `${formatCoord(style.width * 3)},${formatCoord(style.width * 2)}`;
  if (style.pattern === 'dotted') return `0,${formatCoord(style.width * 2.6)}`;
  return undefined;
}

export function hierarchyLineHaloWidth(style: HierarchyLineStyle): number {
  return formatCoord(style.width + 4.2);
}

function roundedHierarchyPolyline(points: Point[]): string {
  let path = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]!;
    const corner = points[index]!;
    const next = points[index + 1]!;
    const before = Math.hypot(corner.x - previous.x, corner.y - previous.y);
    const after = Math.hypot(next.x - corner.x, next.y - corner.y);
    const radius = Math.min(12, before / 2, after / 2);
    if (radius === 0) { path += ` L ${corner.x} ${corner.y}`; continue; }
    const start = { x: formatCoord(corner.x - (corner.x - previous.x) * radius / before), y: formatCoord(corner.y - (corner.y - previous.y) * radius / before) };
    const end = { x: formatCoord(corner.x + (next.x - corner.x) * radius / after), y: formatCoord(corner.y + (next.y - corner.y) * radius / after) };
    path += ` L ${start.x} ${start.y} Q ${corner.x} ${corner.y} ${end.x} ${end.y}`;
  }
  const target = points[points.length - 1]!;
  return `${path} L ${target.x} ${target.y}`;
}

/** Hierarchy ports stay compatible; arrow tips finish on the target card boundary. */
export function resolveHierarchyConnectorGeometry(parent: MapNode, node: MapNode, layout: LayoutType, style: HierarchyLineStyle = DEFAULT_HIERARCHY_LINE): NodeConnectorGeometry {
  const original = resolveNodeConnectorGeometry(parent, node, layout);
  if (style.path === 'curved' && !style.arrow) return original;
  const parentRendered = computeNodeRenderDimensions(parent);
  const rendered = computeNodeRenderDimensions(node);
  const portOffset = connectorPortOffset(parent, node, layout, parentRendered, rendered);
  const vertical = original.orientation === 'vertical';
  const side = vertical ? node.y >= parent.y ? 1 : -1 : original.sourceSide;
  const source = vertical && side === -1
    ? { x: formatCoord(parent.x), y: formatCoord(parent.y - parentRendered.height / 2 - portOffset) }
    : original.source;
  let target = vertical && side === -1
    ? { x: formatCoord(node.x), y: formatCoord(node.y + rendered.height / 2 + portOffset) }
    : original.target;
  if (style.arrow) {
    const centerY = node.y + rendered.labelCenterOffsetY;
    target = resolveNodeBoundaryPoint(node, vertical
      ? { x: node.x, y: centerY - side * (rendered.baseHeight + 1) }
      : { x: node.x - side * (rendered.width + 1), y: centerY });
    target = { x: formatCoord(target.x), y: formatCoord(target.y) };
  }
  let path: string;
  if (style.path === 'straight') {
    path = `M ${source.x} ${source.y} L ${target.x} ${target.y}`;
  } else if (style.path === 'elbow' || style.path === 'rounded') {
    const midpoint = formatCoord(vertical ? (source.y + target.y) / 2 : (source.x + target.x) / 2);
    const points = vertical
      ? [source, { x: source.x, y: midpoint }, { x: target.x, y: midpoint }, target]
      : [source, { x: midpoint, y: source.y }, { x: midpoint, y: target.y }, target];
    path = style.path === 'rounded' ? roundedHierarchyPolyline(points)
      : `M ${source.x} ${source.y}${points.slice(1).map((point) => ` L ${point.x} ${point.y}`).join('')}`;
  } else {
    const delta = vertical ? target.y - source.y : target.x - source.x;
    const curve = Math.sign(delta) * Math.min(Math.abs(delta), boundedConnectorCurve(Math.abs(delta)));
    path = vertical
      ? `M ${source.x} ${source.y} C ${source.x} ${formatCoord(source.y + curve)}, ${target.x} ${formatCoord(target.y - curve)}, ${target.x} ${target.y}`
      : `M ${source.x} ${source.y} C ${formatCoord(source.x + curve)} ${source.y}, ${formatCoord(target.x - curve)} ${target.y}, ${target.x} ${target.y}`;
  }
  return { ...original, source, target, path };
}

/** Cryptographic UUIDs also work on HTTP LAN previews, where randomUUID is unavailable. */
export function createUuid(): string {
  const random = globalThis.crypto;
  if (typeof random?.randomUUID === 'function') return random.randomUUID();
  if (typeof random?.getRandomValues !== 'function') throw new Error('Sumber acak aman tidak tersedia untuk membuat ID.');
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function createId(prefix = 'id'): string { return `${prefix}_${createUuid()}` }
export function createRoot(mapId = createId('map'), title = 'Peta Baru', theme = 'minimal'): MapDocument {
  const normalizedTitle = title.trim() || 'Peta Baru';
  const definition = resolveThemeDefinition(theme);
  const rootStyle: NodeStyle = definition.legacy
    ? { color: '#00b8a9', textColor: '#071014', shape: 'rounded', fontSize: 20, width: 160, minHeight: 52 }
    : resolveThemeNodeStyle(theme, 'root');
  const rootDims = computeNodeDimensions(normalizedTitle, rootStyle.fontSize, rootStyle.shape);
  const root: MapNode = { id: createId('node'), parentId: null, order: 0, label: normalizedTitle, x: 0, y: 0, collapsed: false, manual: false, style: { ...rootStyle, width: rootDims.width, minHeight: rootDims.minHeight } };
  return { schemaVersion: 1, mapId, title: normalizedTitle, layout: 'mindmap', mindmapDirection: 'right', theme, nodes: [root], connectors: [], drawings: [], editorPreferences: { autoLayoutOnCreate: true }, updatedAt: new Date().toISOString() };
}
export function cloneDocument(doc: MapDocument): MapDocument { return structuredClone(doc) }

type UnknownRecord = Record<string, unknown>;

function recordAt(value: unknown, path: string, mode: 'strict' | 'legacy'): UnknownRecord {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as UnknownRecord;
  if (mode === 'legacy') return {};
  throw new DocumentValidationError(path, 'harus berupa object');
}

function cleanText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

function stringAt(
  value: unknown,
  path: string,
  maximum: number,
  mode: 'strict' | 'legacy',
  fallback = '',
): string {
  if (typeof value !== 'string') {
    if (mode === 'legacy') return fallback;
    throw new DocumentValidationError(path, 'harus berupa teks');
  }
  const cleaned = cleanText(value);
  if (mode === 'strict' && cleaned !== value) throw new DocumentValidationError(path, 'memuat karakter kontrol');
  if (mode === 'strict' && cleaned.length > maximum) throw new DocumentValidationError(path, `maksimal ${maximum} karakter`);
  return cleaned.slice(0, maximum);
}

function optionalStringAt(
  value: unknown,
  path: string,
  maximum: number,
  mode: 'strict' | 'legacy',
): string | undefined {
  if (value === undefined || value === null) return undefined;
  const result = stringAt(value, path, maximum, mode);
  return result || undefined;
}

function numberAt(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
  mode: 'strict' | 'legacy',
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    if (mode === 'legacy') return fallback;
    throw new DocumentValidationError(path, 'harus berupa angka finite');
  }
  if (mode === 'strict' && (value < minimum || value > maximum)) {
    throw new DocumentValidationError(path, `harus berada di antara ${minimum} dan ${maximum}`);
  }
  return Math.min(maximum, Math.max(minimum, value));
}

function integerAt(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
  mode: 'strict' | 'legacy',
  fallback: number,
): number {
  const result = numberAt(value, path, minimum, maximum, mode, fallback);
  if (!Number.isInteger(result)) {
    if (mode === 'strict') throw new DocumentValidationError(path, 'harus berupa bilangan bulat');
    return Math.round(result);
  }
  return result;
}

function booleanAt(value: unknown, path: string, mode: 'strict' | 'legacy', fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (mode === 'legacy') return fallback;
  throw new DocumentValidationError(path, 'harus berupa boolean');
}

function enumAt<T extends string>(
  value: unknown,
  path: string,
  allowed: readonly T[],
  mode: 'strict' | 'legacy',
  fallback: T,
): T {
  if (typeof value === 'string' && allowed.includes(value as T)) return value as T;
  if (mode === 'legacy') return fallback;
  throw new DocumentValidationError(path, `nilai tidak didukung`);
}

function arrayAt(value: unknown, path: string, maximum: number, mode: 'strict' | 'legacy'): unknown[] {
  if (!Array.isArray(value)) {
    if (mode === 'legacy') return [];
    throw new DocumentValidationError(path, 'harus berupa array');
  }
  if (mode === 'strict' && value.length > maximum) {
    throw new DocumentValidationError(path, `maksimal ${maximum} item`);
  }
  return value.slice(0, maximum);
}

const HEX_COLOR = /^#[0-9a-f]{3}(?:[0-9a-f]{1}|[0-9a-f]{3}|[0-9a-f]{5})?$/i;

function colorAt(
  value: unknown,
  path: string,
  mode: 'strict' | 'legacy',
  fallback: string,
  allowNone = false,
): string {
  if (typeof value === 'string' && (HEX_COLOR.test(value) || (allowNone && (value === 'none' || value === 'transparent')))) {
    return value;
  }
  if (mode === 'legacy') return fallback;
  throw new DocumentValidationError(path, 'harus berupa warna hex yang aman');
}

function httpUrlAt(value: unknown, path: string, mode: 'strict' | 'legacy'): string | undefined {
  const raw = optionalStringAt(value, path, DOCUMENT_LIMITS.url, mode);
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return raw;
  } catch {
    // Handled by the common invalid-value branch below.
  }
  if (mode === 'legacy') return undefined;
  throw new DocumentValidationError(path, 'harus berupa URL http atau https');
}

function optionalVisualRecipe(value: unknown, path: string, mode: 'strict' | 'legacy'): VisualRecipeId | undefined {
  if (value === undefined) return undefined;
  if (isVisualRecipeId(value)) return value;
  if (mode === 'legacy') return undefined;
  throw new DocumentValidationError(path, 'resep visual tidak didukung');
}

function nodeVisualRecipeAt(value: unknown, path: string, mode: 'strict' | 'legacy'): VisualRecipeId | null | undefined {
  return value === null ? null : optionalVisualRecipe(value, path, mode);
}

function normalizeHierarchyLine(value: unknown, path: string, mode: 'strict' | 'legacy'): HierarchyLineStyle {
  const source = recordAt(value, path, mode);
  return {
    path: enumAt(source.path, `${path}.path`, ['curved', 'straight', 'elbow', 'rounded'] as const, mode, 'curved'),
    pattern: enumAt(source.pattern, `${path}.pattern`, ['solid', 'dashed', 'dotted'] as const, mode, 'solid'),
    width: numberAt(source.width, `${path}.width`, 1, 6, mode, 2.8),
    ...(source.arrow === undefined ? {} : { arrow: booleanAt(source.arrow, `${path}.arrow`, mode, false) }),
  };
}

function normalizeNode(
  value: unknown,
  index: number,
  mode: 'strict' | 'legacy',
): MapNode {
  const path = `nodes[${index}]`;
  const source = recordAt(value, path, mode);
  const styleSource = recordAt(source.style, `${path}.style`, mode);
  const id = stringAt(source.id, `${path}.id`, DOCUMENT_LIMITS.id, mode, `legacy-node-${index}`);
  if (!id && mode === 'strict') throw new DocumentValidationError(`${path}.id`, 'tidak boleh kosong');
  const parentId = source.parentId === null || source.parentId === undefined
    ? null
    : stringAt(source.parentId, `${path}.parentId`, DOCUMENT_LIMITS.id, mode);
  const shape = enumAt(
    styleSource.shape,
    `${path}.style.shape`,
    ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'] as const,
    mode,
    'rounded',
  );
  const fontSize = numberAt(styleSource.fontSize, `${path}.style.fontSize`, 8, 256, mode, 16);
  const width = numberAt(styleSource.width, `${path}.style.width`, 1, DOCUMENT_LIMITS.dimension, mode, 160);
  const minHeight = numberAt(styleSource.minHeight, `${path}.style.minHeight`, 1, DOCUMENT_LIMITS.dimension, mode, 52);
  const links = arrayAt(source.links ?? [], `${path}.links`, DOCUMENT_LIMITS.linksPerNode, mode)
    .map((item, linkIndex): NodeLink | null => {
      const linkPath = `${path}.links[${linkIndex}]`;
      const link = recordAt(item, linkPath, mode);
      const url = httpUrlAt(link.url, `${linkPath}.url`, mode);
      if (!url) return null;
      const title = optionalStringAt(link.title, `${linkPath}.title`, DOCUMENT_LIMITS.metadata, mode);
      return {
        id: stringAt(link.id, `${linkPath}.id`, DOCUMENT_LIMITS.id, mode, `legacy-link-${index}-${linkIndex}`),
        url,
        ...(title ? { title } : {}),
      };
    })
    .filter((item): item is NodeLink => item !== null);
  const attachments = arrayAt(source.attachments ?? [], `${path}.attachments`, DOCUMENT_LIMITS.attachmentsPerNode, mode)
    .map((item, attachmentIndex): NodeAttachmentRef => {
      const attachmentPath = `${path}.attachments[${attachmentIndex}]`;
      const attachment = recordAt(item, attachmentPath, mode);
      const originalName = optionalStringAt(attachment.originalName, `${attachmentPath}.originalName`, DOCUMENT_LIMITS.metadata, mode);
      const mimeType = optionalStringAt(attachment.mimeType, `${attachmentPath}.mimeType`, 200, mode);
      const caption = optionalStringAt(attachment.caption, `${attachmentPath}.caption`, DOCUMENT_LIMITS.metadata, mode);
      const altText = optionalStringAt(attachment.altText, `${attachmentPath}.altText`, DOCUMENT_LIMITS.metadata, mode);
      return {
        id: stringAt(attachment.id, `${attachmentPath}.id`, DOCUMENT_LIMITS.id, mode, `legacy-ref-${index}-${attachmentIndex}`),
        attachmentId: stringAt(attachment.attachmentId, `${attachmentPath}.attachmentId`, DOCUMENT_LIMITS.id, mode),
        kind: enumAt(attachment.kind, `${attachmentPath}.kind`, ['image', 'file'] as const, mode, 'file'),
        order: integerAt(attachment.order, `${attachmentPath}.order`, -1_000_000, 1_000_000, mode, attachmentIndex),
        ...(originalName ? { originalName } : {}),
        ...(mimeType ? { mimeType } : {}),
        ...(attachment.sizeBytes !== undefined ? {
          sizeBytes: integerAt(attachment.sizeBytes, `${attachmentPath}.sizeBytes`, 0, Number.MAX_SAFE_INTEGER, mode, 0),
        } : {}),
        ...(caption ? { caption } : {}),
        ...(altText ? { altText } : {}),
        ...(attachment.decorative !== undefined ? {
          decorative: booleanAt(attachment.decorative, `${attachmentPath}.decorative`, mode, false),
        } : {}),
        ...(attachment.displayMode !== undefined ? {
          displayMode: enumAt(attachment.displayMode, `${attachmentPath}.displayMode`, ['list', 'thumbnail'] as const, mode, 'list'),
        } : {}),
      };
    })
    .filter((attachment) => attachment.attachmentId.length > 0);
  const legacyLink = httpUrlAt(source.link, `${path}.link`, mode);
  const notes = optionalStringAt(source.notes, `${path}.notes`, DOCUMENT_LIMITS.notes, mode);
  const icon = optionalStringAt(source.icon, `${path}.icon`, 128, mode);
  const visualRecipe = nodeVisualRecipeAt(source.visualRecipe, `${path}.visualRecipe`, mode);
  return {
    id,
    parentId,
    order: integerAt(source.order, `${path}.order`, -1_000_000_000, 1_000_000_000, mode, index),
    label: stringAt(source.label, `${path}.label`, DOCUMENT_LIMITS.label, mode),
    x: numberAt(source.x, `${path}.x`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
    y: numberAt(source.y, `${path}.y`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
    collapsed: booleanAt(source.collapsed, `${path}.collapsed`, mode, false),
    manual: booleanAt(source.manual, `${path}.manual`, mode, false),
    style: {
      color: colorAt(styleSource.color, `${path}.style.color`, mode, '#00b8a9'),
      textColor: colorAt(styleSource.textColor, `${path}.style.textColor`, mode, '#071014'),
      shape,
      fontSize,
      width,
      minHeight,
      ...(styleSource.sizeMode !== undefined ? { sizeMode: enumAt(styleSource.sizeMode, `${path}.style.sizeMode`, ['manual'] as const, mode, 'manual') } : {}),
      ...(styleSource.preset !== undefined ? { preset: enumAt(styleSource.preset, `${path}.style.preset`, ['solid', 'outline', 'soft', 'text'] as const, mode, 'solid') } : {}),
    },
    ...(source.hierarchyLine === undefined ? {} : { hierarchyLine: normalizeHierarchyLine(source.hierarchyLine, `${path}.hierarchyLine`, mode) }),
    ...(visualRecipe === undefined ? {} : { visualRecipe }),
    ...(source.inheritChildColor === undefined ? {} : { inheritChildColor: booleanAt(source.inheritChildColor, `${path}.inheritChildColor`, mode, false) }),
    ...(notes ? { notes } : {}),
    ...(icon ? { icon } : {}),
    ...(legacyLink ? { link: legacyLink } : {}),
    ...(links.length ? { links } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
}

function normalizeConnector(value: unknown, index: number, mode: 'strict' | 'legacy'): Connector {
  const path = `connectors[${index}]`;
  const source = recordAt(value, path, mode);
  const label = optionalStringAt(source.label, `${path}.label`, DOCUMENT_LIMITS.label, mode);
  return {
    id: stringAt(source.id, `${path}.id`, DOCUMENT_LIMITS.id, mode, `legacy-connector-${index}`),
    sourceId: stringAt(source.sourceId, `${path}.sourceId`, DOCUMENT_LIMITS.id, mode),
    targetId: stringAt(source.targetId, `${path}.targetId`, DOCUMENT_LIMITS.id, mode),
    ...(label ? { label } : {}),
    color: colorAt(source.color, `${path}.color`, mode, '#57b8f4'),
    dashed: booleanAt(source.dashed, `${path}.dashed`, mode, false),
    arrow: booleanAt(source.arrow, `${path}.arrow`, mode, false),
  };
}

function normalizeDrawing(value: unknown, index: number, mode: 'strict' | 'legacy'): Drawing {
  const path = `drawings[${index}]`;
  const source = recordAt(value, path, mode);
  const type = enumAt(
    source.type,
    `${path}.type`,
    ['freehand', 'highlighter', 'rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'text', 'image'] as const,
    mode,
    'rectangle',
  );
  const points = arrayAt(source.points ?? [], `${path}.points`, DOCUMENT_LIMITS.pointsPerDrawing, mode).map((item, pointIndex): Point => {
    const pointPath = `${path}.points[${pointIndex}]`;
    const point = recordAt(item, pointPath, mode);
    return {
      x: numberAt(point.x, `${pointPath}.x`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
      y: numberAt(point.y, `${pointPath}.y`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
      ...(point.pressure !== undefined ? {
        pressure: numberAt(point.pressure, `${pointPath}.pressure`, 0, 1, mode, 0.5),
      } : {}),
      ...(point.t !== undefined ? {
        t: numberAt(point.t, `${pointPath}.t`, 0, Number.MAX_SAFE_INTEGER, mode, 0),
      } : {}),
    };
  });
  const text = optionalStringAt(source.text, `${path}.text`, DOCUMENT_LIMITS.notes, mode);
  const attachmentId = optionalStringAt(source.attachmentId, `${path}.attachmentId`, DOCUMENT_LIMITS.id, mode);
  return {
    id: stringAt(source.id, `${path}.id`, DOCUMENT_LIMITS.id, mode, `legacy-drawing-${index}`),
    type,
    ...(points.length ? { points } : {}),
    x: numberAt(source.x, `${path}.x`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
    y: numberAt(source.y, `${path}.y`, -DOCUMENT_LIMITS.coordinate, DOCUMENT_LIMITS.coordinate, mode, 0),
    width: numberAt(source.width, `${path}.width`, 0, DOCUMENT_LIMITS.dimension, mode, 0),
    height: numberAt(source.height, `${path}.height`, 0, DOCUMENT_LIMITS.dimension, mode, 0),
    rotation: numberAt(source.rotation, `${path}.rotation`, -360_000, 360_000, mode, 0),
    color: colorAt(source.color, `${path}.color`, mode, '#f2f7fb'),
    ...(source.fill !== undefined ? { fill: colorAt(source.fill, `${path}.fill`, mode, 'none', true) } : {}),
    opacity: numberAt(source.opacity, `${path}.opacity`, 0, 1, mode, 1),
    ...(text ? { text } : {}),
    ...(attachmentId ? { attachmentId } : {}),
  };
}

function assertDocumentGraph(document: MapDocument, mode: 'strict' | 'legacy'): MapDocument {
  const uniqueNodes = new Map<string, MapNode>();
  for (const node of document.nodes) {
    if (!node.id || uniqueNodes.has(node.id)) {
      if (mode === 'strict') throw new DocumentValidationError('nodes', 'ID node kosong atau duplikat');
      continue;
    }
    uniqueNodes.set(node.id, node);
  }
  let nodes = [...uniqueNodes.values()];
  if (nodes.length === 0) throw new DocumentValidationError('nodes', 'dokumen harus mempunyai node root');

  if (mode === 'legacy') {
    const firstRoot = nodes.find((node) => node.parentId === null) ?? nodes[0]!;
    nodes = nodes.map((node) => {
      if (node.id === firstRoot.id) return { ...node, parentId: null };
      if (node.parentId === null || !uniqueNodes.has(node.parentId)) return { ...node, parentId: firstRoot.id };
      const ancestors = new Set([node.id]);
      let parentId: string | null = node.parentId;
      while (parentId) {
        if (ancestors.has(parentId)) return { ...node, parentId: firstRoot.id };
        ancestors.add(parentId);
        parentId = uniqueNodes.get(parentId)?.parentId ?? null;
      }
      return node;
    });
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const roots = nodes.filter((node) => node.parentId === null);
  if (roots.length !== 1) throw new DocumentValidationError('nodes', 'dokumen harus mempunyai tepat satu root');
  for (const node of nodes) {
    if (node.parentId !== null && !nodeById.has(node.parentId)) {
      throw new DocumentValidationError(`nodes.${node.id}.parentId`, 'node induk tidak ditemukan');
    }
    const ancestors = new Set([node.id]);
    let parentId = node.parentId;
    while (parentId) {
      if (ancestors.has(parentId)) throw new DocumentValidationError('nodes', 'hierarki tidak boleh mempunyai siklus');
      ancestors.add(parentId);
      parentId = nodeById.get(parentId)?.parentId ?? null;
    }
  }

  const uniqueConnectors = new Set<string>();
  const connectors = document.connectors.filter((connector) => {
    const valid = connector.id && !uniqueConnectors.has(connector.id)
      && nodeById.has(connector.sourceId) && nodeById.has(connector.targetId);
    if (!valid && mode === 'strict') throw new DocumentValidationError('connectors', 'connector duplikat atau merujuk node yang tidak ada');
    if (valid) uniqueConnectors.add(connector.id);
    return Boolean(valid);
  });
  const uniqueDrawings = new Set<string>();
  const drawings = document.drawings.filter((drawing) => {
    const valid = drawing.id && !uniqueDrawings.has(drawing.id);
    if (!valid && mode === 'strict') throw new DocumentValidationError('drawings', 'ID drawing kosong atau duplikat');
    if (valid) uniqueDrawings.add(drawing.id);
    return Boolean(valid);
  });
  return { ...document, nodes, connectors, drawings };
}

/**
 * Canonical runtime boundary for persisted, imported, shared, and exported map documents.
 * It reconstructs the v1 shape so unknown/prototype fields never cross the boundary.
 */
export function normalizeMapDocument(input: unknown, options: NormalizeMapDocumentOptions = {}): MapDocument {
  const mode = options.mode ?? 'strict';
  const source = recordAt(input, 'document', mode);
  if (mode === 'strict' && source.schemaVersion !== 1) {
    throw new DocumentValidationError('schemaVersion', 'hanya versi 1 yang didukung');
  }
  const nodes = arrayAt(source.nodes, 'nodes', DOCUMENT_LIMITS.nodes, mode)
    .map((node, index) => normalizeNode(node, index, mode));
  const connectors = arrayAt(source.connectors, 'connectors', DOCUMENT_LIMITS.connectors, mode)
    .map((connector, index) => normalizeConnector(connector, index, mode));
  let drawings = arrayAt(source.drawings, 'drawings', DOCUMENT_LIMITS.drawings, mode)
    .map((drawing, index) => normalizeDrawing(drawing, index, mode));
  const pointCount = drawings.reduce((total, drawing) => total + (drawing.points?.length ?? 0), 0);
  if (mode === 'strict' && pointCount > DOCUMENT_LIMITS.totalDrawingPoints) {
    throw new DocumentValidationError('drawings.points', `maksimal ${DOCUMENT_LIMITS.totalDrawingPoints} titik per dokumen`);
  }
  if (mode === 'legacy' && pointCount > DOCUMENT_LIMITS.totalDrawingPoints) {
    let remaining = DOCUMENT_LIMITS.totalDrawingPoints;
    drawings = drawings.map((drawing) => {
      if (!drawing.points) return drawing;
      const points = drawing.points.slice(0, remaining);
      remaining -= points.length;
      if (points.length) return { ...drawing, points };
      const { points: _discardedPoints, ...withoutPoints } = drawing;
      return withoutPoints;
    });
  }
  const mapId = options.mapId ?? stringAt(source.mapId, 'mapId', DOCUMENT_LIMITS.id, mode);
  if (!mapId) throw new DocumentValidationError('mapId', 'tidak boleh kosong');
  const title = stringAt(source.title, 'title', DOCUMENT_LIMITS.title, mode, 'Peta Baru').trim() || 'Peta Baru';
  const mindmapDirection = source.mindmapDirection === undefined
    ? undefined
    : enumAt(source.mindmapDirection, 'mindmapDirection', ['right', 'split'] as const, mode, 'split');
  const rawUpdatedAt = options.updatedAt ?? optionalStringAt(source.updatedAt, 'updatedAt', 64, mode);
  const parsedUpdatedAt = rawUpdatedAt ? new Date(rawUpdatedAt) : null;
  if (mode === 'strict' && (!parsedUpdatedAt || Number.isNaN(parsedUpdatedAt.getTime()))) {
    throw new DocumentValidationError('updatedAt', 'harus berupa tanggal ISO yang valid');
  }
  const preferencesSource = source.editorPreferences === undefined
    ? undefined
    : recordAt(source.editorPreferences, 'editorPreferences', mode);
  const autoLayoutOnCreate = preferencesSource?.autoLayoutOnCreate === undefined
    ? undefined
    : booleanAt(preferencesSource.autoLayoutOnCreate, 'editorPreferences.autoLayoutOnCreate', mode, true);
  const visualRecipe = optionalVisualRecipe(preferencesSource?.visualRecipe, 'editorPreferences.visualRecipe', mode);
  const document: MapDocument = {
    schemaVersion: 1,
    mapId,
    title,
    layout: enumAt(source.layout, 'layout', ['mindmap', 'org_chart', 'list'] as const, mode, 'mindmap'),
    ...(mindmapDirection === undefined ? {} : { mindmapDirection }),
    theme: stringAt(source.theme, 'theme', 64, mode, 'minimal') || 'minimal',
    ...(source.hierarchyLine === undefined ? {} : { hierarchyLine: normalizeHierarchyLine(source.hierarchyLine, 'hierarchyLine', mode) }),
    nodes,
    connectors,
    drawings,
    ...(preferencesSource !== undefined ? {
      editorPreferences: {
        ...(autoLayoutOnCreate === undefined ? {} : { autoLayoutOnCreate }),
        ...(visualRecipe === undefined ? {} : { visualRecipe }),
      },
    } : {}),
    updatedAt: parsedUpdatedAt && !Number.isNaN(parsedUpdatedAt.getTime())
      ? rawUpdatedAt!
      : new Date().toISOString(),
    ...(source.documentRevision !== undefined ? {
      documentRevision: integerAt(source.documentRevision, 'documentRevision', 1, Number.MAX_SAFE_INTEGER, mode, 1),
    } : {}),
  };
  return assertDocumentGraph(document, mode);
}

const CLOUD_START = { x: 0.15, y: 0.86 };
const CLOUD_CURVES: readonly (readonly [Point, Point, Point])[] = [
  [{ x: -0.03, y: 0.86 }, { x: -0.03, y: 0.44 }, { x: 0.12, y: 0.4 }],
  [{ x: 0.03, y: 0.14 }, { x: 0.22, y: -0.04 }, { x: 0.36, y: 0.15 }],
  [{ x: 0.46, y: -0.08 }, { x: 0.7, y: -0.03 }, { x: 0.76, y: 0.15 }],
  [{ x: 0.95, y: 0.09 }, { x: 1.03, y: 0.36 }, { x: 0.92, y: 0.48 }],
  [{ x: 1.08, y: 0.75 }, { x: 0.91, y: 1.02 }, { x: 0.76, y: 0.88 }],
  [{ x: 0.62, y: 1.04 }, { x: 0.36, y: 1.02 }, { x: 0.25, y: 0.87 }],
  [{ x: 0.2, y: 0.94 }, { x: 0.15, y: 0.9 }, CLOUD_START],
];

const number = (value: number) => Number(value.toFixed(4));

/** One cloud contour for rendering, text containment, and connector hit geometry. */
export function cloudShapePath(x: number, y: number, width: number, height: number): string {
  const point = (p: Point) => `${number(x + width * p.x)} ${number(y + height * p.y)}`;
  return `M ${point(CLOUD_START)} ${CLOUD_CURVES.map((curve) => `C ${curve.map(point).join(', ')}`).join(' ')} Z`;
}

export function nodeShapeOutline(shape: NodeShape, width: number, height: number): Point[] {
  if (shape === 'diamond') return [{ x: width / 2, y: 0 }, { x: width, y: height / 2 }, { x: width / 2, y: height }, { x: 0, y: height / 2 }];
  if (shape === 'circle') return Array.from({ length: 96 }, (_, index) => ({
    x: width / 2 + Math.cos(index * Math.PI / 48) * width / 2,
    y: height / 2 + Math.sin(index * Math.PI / 48) * height / 2,
  }));
  if (shape === 'hexagon') {
    const inset = Math.min(28, width * 0.16);
    return [{ x: inset, y: 0 }, { x: width - inset, y: 0 }, { x: width, y: height / 2 }, { x: width - inset, y: height }, { x: inset, y: height }, { x: 0, y: height / 2 }];
  }
  if (shape === 'cloud') {
    let start = CLOUD_START;
    const points: Point[] = [start];
    for (const [control1, control2, end] of CLOUD_CURVES) {
      for (let step = 1; step <= 20; step += 1) {
        const t = step / 20;
        const inverse = 1 - t;
        points.push({
          x: inverse ** 3 * start.x + 3 * inverse ** 2 * t * control1.x + 3 * inverse * t ** 2 * control2.x + t ** 3 * end.x,
          y: inverse ** 3 * start.y + 3 * inverse ** 2 * t * control1.y + 3 * inverse * t ** 2 * control2.y + t ** 3 * end.y,
        });
      }
      start = end;
    }
    return points.map((point) => ({ x: point.x * width, y: point.y * height }));
  }
  if (shape === 'underline') return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const radiusX = Math.min(width / 2, shape === 'pill' ? height / 2 : shape === 'rectangle' ? 4 : 12);
  const radiusY = Math.min(height / 2, radiusX);
  return [
    { x: width - radiusX, y: radiusY, angle: -Math.PI / 2 },
    { x: width - radiusX, y: height - radiusY, angle: 0 },
    { x: radiusX, y: height - radiusY, angle: Math.PI / 2 },
    { x: radiusX, y: radiusY, angle: Math.PI },
  ].flatMap((corner) => Array.from({ length: 9 }, (_, index) => ({
    x: corner.x + Math.cos(corner.angle + index * Math.PI / 16) * radiusX,
    y: corner.y + Math.sin(corner.angle + index * Math.PI / 16) * radiusY,
  })));
}

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

export function resolveNodeBoundaryPoint(node: MapNode, toward: Point): Point {
  const rendered = computeNodeRenderDimensions(node);
  const center = { x: node.x, y: node.y + rendered.labelCenterOffsetY };
  const direction = { x: toward.x - center.x, y: toward.y - center.y };
  if (direction.x === 0 && direction.y === 0) return center;
  const outline = nodeShapeOutline(node.style.shape, rendered.width, rendered.baseHeight)
    .map((point) => ({ x: center.x - rendered.width / 2 + point.x, y: center.y - rendered.baseHeight / 2 + point.y }));
  let nearest = Infinity;
  for (let index = 0; index < outline.length; index += 1) {
    const start = outline[index]!;
    const end = outline[(index + 1) % outline.length]!;
    const segment = { x: end.x - start.x, y: end.y - start.y };
    const denominator = cross(direction, segment);
    if (Math.abs(denominator) < 1e-9) continue;
    const offset = { x: start.x - center.x, y: start.y - center.y };
    const ray = cross(offset, segment) / denominator;
    const fraction = cross(offset, direction) / denominator;
    if (ray >= 0 && fraction >= 0 && fraction <= 1) nearest = Math.min(nearest, ray);
  }
  return Number.isFinite(nearest)
    ? { x: number(center.x + direction.x * nearest), y: number(center.y + direction.y * nearest) }
    : center;
}

export interface FreeConnectorGeometry { path: string; source: Point; target: Point; label: Point }

export function resolveFreeConnectorGeometry(sourceNode: MapNode, targetNode: MapNode): FreeConnectorGeometry {
  const sourceRender = computeNodeRenderDimensions(sourceNode);
  const targetRender = computeNodeRenderDimensions(targetNode);
  const sourceCenter = { x: sourceNode.x, y: sourceNode.y + sourceRender.labelCenterOffsetY };
  const targetCenter = { x: targetNode.x, y: targetNode.y + targetRender.labelCenterOffsetY };
  const source = resolveNodeBoundaryPoint(sourceNode, targetCenter);
  const target = resolveNodeBoundaryPoint(targetNode, sourceCenter);
  const label = { x: number((source.x + target.x) / 2), y: number((source.y + target.y) / 2 - 8) };
  return { path: `M ${source.x} ${source.y} L ${target.x} ${target.y}`, source, target, label };
}
