import type { LayoutType, MapDocument, MapNode, MindmapDirection } from '@peta/document-schema';
import { createId } from '@peta/document-schema';
import { layoutDocument } from '@peta/layout-engine';

export interface TemplateDefinition {
  name: string;
  description: string;
  layout: LayoutType;
  mindmapDirection?: MindmapDirection;
  rootLabel: string;
  branches: { label: string; color?: string; children?: string[] }[];
}

export const TEMPLATE_DEFINITIONS: Record<string, TemplateDefinition> = {
  'Blank Map': {
    name: 'Blank Map',
    description: 'Kanvas kosong untuk eksplorasi ide bebas.',
    layout: 'mindmap',
    rootLabel: 'Peta Baru',
    branches: [],
  },
  'Mind Map': {
    name: 'Mind Map',
    description: 'Kerangka eksplorasi topik dari tujuan sampai langkah berikutnya.',
    layout: 'mindmap',
    rootLabel: 'Topik Utama',
    branches: [
      { label: 'Tujuan', color: '#00b8a9', children: ['Hasil yang ingin dicapai', 'Siapa yang terbantu', 'Batas pembahasan'] },
      { label: 'Ide', color: '#ffd166', children: ['Ide utama', 'Alternatif', 'Pertanyaan terbuka'] },
      { label: 'Referensi', color: '#8aa1f1', children: ['Data pendukung', 'Contoh pembanding', 'Catatan penting'] },
      { label: 'Langkah Berikutnya', color: '#f6ad55', children: ['Tindakan pertama', 'Pemilik tugas', 'Waktu evaluasi'] },
    ],
  },
  'Org Chart': {
    name: 'Org Chart',
    description: 'Struktur hierarki tim dan tanggung jawab organisasi.',
    layout: 'org_chart',
    rootLabel: 'Pimpinan Organisasi',
    branches: [
      { label: 'Operasional', color: '#00b8a9', children: ['Administrasi', 'Keuangan', 'Layanan'] },
      { label: 'Produk', color: '#8aa1f1', children: ['Riset', 'Desain', 'Manajemen produk'] },
      { label: 'Teknologi', color: '#7ee787', children: ['Aplikasi', 'Infrastruktur', 'Quality assurance'] },
      { label: 'Pertumbuhan', color: '#ffd166', children: ['Pemasaran', 'Penjualan', 'Kemitraan'] },
    ],
  },
  'List': {
    name: 'List',
    description: 'Daftar berurutan hierarkis dan manajemen tugas.',
    layout: 'list',
    rootLabel: 'Daftar Kerja',
    branches: [
      { label: 'Sekarang', color: '#ff6b6b', children: ['Tugas paling penting', 'Hambatan yang harus dibuka', 'Keputusan yang dibutuhkan'] },
      { label: 'Berikutnya', color: '#ffd166', children: ['Tugas lanjutan', 'Persiapan', 'Koordinasi'] },
      { label: 'Nanti', color: '#8aa1f1', children: ['Ide cadangan', 'Peningkatan', 'Dokumentasi'] },
    ],
  },
  'SMART Goals': {
    name: 'SMART Goals',
    description: 'Perumusan tujuan spesifik, terukur, dan berorientasi hasil.',
    layout: 'mindmap',
    rootLabel: 'Tujuan Saya',
    branches: [
      { label: 'Specific (Spesifik)', color: '#00b8a9', children: ['Apa hasil konkretnya?', 'Siapa yang terlibat?'] },
      { label: 'Measurable (Terukur)', color: '#ffd166', children: ['Indikator keberhasilan', 'Cara mengukur progres'] },
      { label: 'Achievable (Dapat Dicapai)', color: '#7ee787', children: ['Sumber daya tersedia', 'Hambatan utama'] },
      { label: 'Relevant (Relevan)', color: '#8aa1f1', children: ['Alasan tujuan ini penting', 'Keterkaitan dengan prioritas'] },
      { label: 'Time-bound (Batas Waktu)', color: '#f6ad55', children: ['Tanggal target', 'Jadwal peninjauan'] },
    ],
  },
  'Business Plan': {
    name: 'Business Plan',
    description: 'Rencana model bisnis, pasar, dan proyeksi finansial.',
    layout: 'mindmap',
    rootLabel: 'Rencana Bisnis',
    branches: [
      { label: 'Masalah & Pelanggan', color: '#00b8a9', children: ['Masalah utama', 'Segmen pelanggan', 'Bukti kebutuhan'] },
      { label: 'Solusi & Nilai', color: '#ffd166', children: ['Solusi yang ditawarkan', 'Pembeda utama', 'Cara penggunaan'] },
      { label: 'Pasar & Distribusi', color: '#8aa1f1', children: ['Ukuran peluang', 'Kanal distribusi', 'Strategi penjualan'] },
      { label: 'Operasional & Keuangan', color: '#7ee787', children: ['Sumber daya', 'Struktur biaya', 'Sumber pendapatan'] },
      { label: 'Risiko & Validasi', color: '#ff6b6b', children: ['Asumsi terbesar', 'Eksperimen validasi', 'Rencana mitigasi'] },
    ],
  },
  'Project Plan': {
    name: 'Project Plan',
    description: 'Peta tahapan eksekusi dan deliverable proyek.',
    layout: 'mindmap',
    rootLabel: 'Nama Proyek',
    branches: [
      { label: 'Tujuan & Ruang Lingkup', color: '#00b8a9', children: ['Hasil akhir', 'Termasuk', 'Tidak termasuk'] },
      { label: 'Rencana Kerja', color: '#ffd166', children: ['Tahap pertama', 'Tahap kedua', 'Tahap ketiga'] },
      { label: 'Tim & Tanggung Jawab', color: '#8aa1f1', children: ['Pemilik proyek', 'Pelaksana', 'Pihak yang menyetujui'] },
      { label: 'Risiko & Ketergantungan', color: '#ff6b6b', children: ['Risiko utama', 'Ketergantungan', 'Mitigasi'] },
      { label: 'Selesai Jika', color: '#7ee787', children: ['Kriteria penerimaan', 'Cara pengujian', 'Serah terima'] },
    ],
  },
  'Meeting Notes': {
    name: 'Meeting Notes',
    description: 'Notula diskusi terstruktur, kesepakatan, dan action items.',
    layout: 'mindmap',
    rootLabel: 'Judul Pertemuan',
    branches: [
      { label: 'Konteks', color: '#00b8a9', children: ['Tanggal dan waktu', 'Peserta', 'Tujuan pertemuan'] },
      { label: 'Agenda', color: '#ffd166', children: ['Topik pertama', 'Topik kedua', 'Pertanyaan terbuka'] },
      { label: 'Keputusan', color: '#7ee787', children: ['Keputusan yang disepakati', 'Alasan singkat', 'Dampak'] },
      { label: 'Tindak Lanjut', color: '#ff6b6b', children: ['Tugas', 'Penanggung jawab', 'Batas waktu'] },
    ],
  },
  'SWOT Analysis': {
    name: 'SWOT Analysis',
    description: 'Analisis kekuatan, kelemahan, peluang, dan ancaman.',
    layout: 'mindmap',
    mindmapDirection: 'split',
    rootLabel: 'Analisis SWOT',
    branches: [
      { label: 'Strengths (Kekuatan)', color: '#7ee787', children: ['Keunggulan internal', 'Sumber daya yang kuat', 'Hal yang sudah terbukti'] },
      { label: 'Weaknesses (Kelemahan)', color: '#ffd166', children: ['Keterbatasan internal', 'Kesenjangan kemampuan', 'Proses yang perlu diperbaiki'] },
      { label: 'Opportunities (Peluang)', color: '#00b8a9', children: ['Perubahan pasar', 'Kebutuhan yang belum terlayani', 'Kemitraan potensial'] },
      { label: 'Threats (Ancaman)', color: '#ff6b6b', children: ['Risiko eksternal', 'Perubahan kompetisi', 'Faktor penghambat'] },
    ],
  },
};

export function createDocumentFromTemplate(templateName: string): MapDocument {
  const def: TemplateDefinition =
    TEMPLATE_DEFINITIONS[templateName] ?? TEMPLATE_DEFINITIONS['Blank Map']!;
  const mapId = createId('map');
  const rootId = createId('node');

  const rootNode: MapNode = {
    id: rootId,
    parentId: null,
    order: 0,
    label: def.rootLabel,
    x: 0,
    y: 0,
    collapsed: false,
    manual: false,
    style: {
      color: '#00b8a9',
      textColor: '#071014',
      shape: 'rounded',
      fontSize: 20,
      width: 180,
      minHeight: 54,
    },
  };

  const nodes: MapNode[] = [rootNode];

  def.branches.forEach((branch, bIdx) => {
    const branchId = createId('node');
    const branchColor = branch.color ?? '#00b8a9';
    nodes.push({
      id: branchId,
      parentId: rootId,
      order: bIdx,
      label: branch.label,
      x: 0,
      y: 0,
      collapsed: false,
      manual: false,
      style: {
        color: branchColor,
        textColor: '#071014',
        shape: 'rounded',
        fontSize: 16,
        width: 170,
        minHeight: 46,
      },
    });

    if (branch.children) {
      branch.children.forEach((childLabel, cIdx) => {
        const childId = createId('node');
        nodes.push({
          id: childId,
          parentId: branchId,
          order: cIdx,
          label: childLabel,
          x: 0,
          y: 0,
          collapsed: false,
          manual: false,
          style: {
            color: branchColor,
            textColor: '#071014',
            shape: 'rounded',
            fontSize: 14,
            width: 150,
            minHeight: 42,
          },
        });
      });
    }
  });

  const rawDoc: MapDocument = {
    schemaVersion: 1,
    mapId,
    title: templateName === 'Blank Map' ? 'Peta Baru' : templateName,
    layout: def.layout,
    ...(def.layout === 'mindmap' ? { mindmapDirection: def.mindmapDirection ?? 'right' } : {}),
    theme: 'minimal',
    nodes,
    connectors: [],
    drawings: [],
    editorPreferences: { autoLayoutOnCreate: true },
    updatedAt: new Date().toISOString(),
  };

  return layoutDocument(rawDoc, def.layout);
}
