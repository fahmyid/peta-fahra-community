import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileTypeFromFile } from 'file-type';
import { PrismaClient, type AttachmentKind } from '@prisma/client';
import type { MapDocument, NodeAttachmentRef } from '@peta/document-schema';
import { openPromise, type Entry } from 'yauzl';

const prisma = new PrismaClient();
const dataRoot = path.resolve(process.env.DATA_ROOT ?? path.resolve(process.cwd(), '..', '..', '.peta-data'));
const storageRoot = path.join(dataRoot, 'storage');
const attachmentRoot = path.join(storageRoot, 'attachments');
const tempRoot = path.join(storageRoot, 'temp');
const quarantineRoot = path.join(storageRoot, 'quarantine');

const maxFileBytes = positiveEnv('ATTACHMENT_MAX_FILE_BYTES', 25 * 1024 * 1024);
const maxImagePixels = positiveEnv('ATTACHMENT_MAX_IMAGE_PIXELS', 40_000_000);
const maxConcurrentUploads = positiveEnv('ATTACHMENT_MAX_CONCURRENT_UPLOADS', 2);
const minFreeDiskBytes = positiveEnv('ATTACHMENT_MIN_FREE_DISK_BYTES', 5 * 1024 * 1024 * 1024);
let activeUploads = 0;

const allowedBinaryTypes = new Map([
  ['jpg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['pdf', 'application/pdf'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
]);
const allowedTextExtensions = new Set(['txt', 'md', 'csv']);
const officeExtensions = new Set(['docx', 'xlsx', 'pptx']);

function positiveEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function usesPostgres(): boolean {
  return process.env.STORAGE_DRIVER?.trim().toLowerCase() === 'postgres';
}

export function attachmentsEnabled(): boolean {
  return usesPostgres() && (process.env.ATTACHMENTS_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
}

export function sanitizeFileName(input: string): string {
  const base = path.basename(input || 'lampiran').normalize('NFKC');
  const printable = [...base].map((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127 ? '_' : character;
  }).join('');
  const sanitized = printable.replace(/[/\\]/g, '_').replace(/\s+/g, ' ').trim();
  return (sanitized || 'lampiran').slice(0, 180);
}

export function validateHttpUrl(input: string): string {
  const parsed = new URL(input.trim());
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Tautan hanya boleh memakai http atau https');
  parsed.username = '';
  parsed.password = '';
  return parsed.toString();
}

function extensionOf(fileName: string): string {
  return path.extname(fileName).slice(1).toLowerCase();
}

function relativeStorageKey(sha256: string): string {
  return path.posix.join('storage', 'attachments', sha256.slice(0, 2), sha256.slice(2, 4), sha256);
}

function absoluteStoragePath(storageKey: string): string {
  const normalized = path.posix.normalize(storageKey);
  if (!normalized.startsWith('storage/attachments/') || normalized.includes('..')) throw new Error('Invalid attachment storage key');
  const resolved = path.resolve(dataRoot, ...normalized.split('/'));
  if (!resolved.startsWith(`${attachmentRoot}${path.sep}`)) throw new Error('Attachment path escaped storage root');
  return resolved;
}

async function assertFreeDisk(): Promise<void> {
  await mkdir(storageRoot, { recursive: true });
  const info = await statfs(storageRoot, { bigint: true });
  const free = info.bavail * info.bsize;
  if (free < BigInt(minFreeDiskBytes + maxFileBytes)) throw new Error('Ruang disk tidak cukup untuk menerima lampiran baru');
}

async function validateOfficeArchive(filePath: string, extension: string): Promise<void> {
  const zipFile = await openPromise(filePath, { lazyEntries: true, validateEntrySizes: true });
  await new Promise<void>((resolve, reject) => {
    let entryCount = 0;
    let compressedBytes = 0;
    let uncompressedBytes = 0;
    let hasContentTypes = false;
    let hasExpectedRoot = false;
    const expectedRoot = extension === 'docx' ? 'word/' : extension === 'xlsx' ? 'xl/' : 'ppt/';
    const closeWithError = (error: Error) => {
      zipFile.close();
      reject(error);
    };
    zipFile.on('entry', (entry: Entry) => {
      entryCount += 1;
      compressedBytes += entry.compressedSize;
      uncompressedBytes += entry.uncompressedSize;
      if (entry.fileName === '[Content_Types].xml') hasContentTypes = true;
      if (entry.fileName.startsWith(expectedRoot)) hasExpectedRoot = true;
      if (entryCount > 10_000 || uncompressedBytes > maxFileBytes * 20 || (compressedBytes > 0 && uncompressedBytes / compressedBytes > 1_000)) {
        closeWithError(new Error('Dokumen Office melewati batas keamanan arsip'));
        return;
      }
      zipFile.readEntry();
    });
    zipFile.once('error', reject);
    zipFile.once('end', () => {
      zipFile.close();
      if (!hasContentTypes || !hasExpectedRoot) reject(new Error('Struktur dokumen Office tidak valid'));
      else resolve();
    });
    zipFile.readEntry();
  });
}

async function validateStoredFile(filePath: string, originalName: string): Promise<{ extension: string; mimeType: string; kind: 'image' | 'file'; width?: number; height?: number }> {
  const requestedExtension = extensionOf(originalName);
  const detected = await fileTypeFromFile(filePath);
  let extension = detected?.ext.toLowerCase() ?? requestedExtension;
  let mimeType = detected?.mime;

  if (!detected && allowedTextExtensions.has(requestedExtension)) {
    const sample = Buffer.alloc(8192);
    const stream = createReadStream(filePath, { start: 0, end: sample.length - 1 });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const content = Buffer.concat(chunks);
    if (content.includes(0)) throw new Error('File teks mengandung data biner yang tidak diizinkan');
    extension = requestedExtension;
    mimeType = requestedExtension === 'csv' ? 'text/csv' : requestedExtension === 'md' ? 'text/markdown' : 'text/plain';
  }

  const expectedMime = allowedBinaryTypes.get(extension);
  if ((!expectedMime || mimeType !== expectedMime) && !allowedTextExtensions.has(extension)) {
    throw new Error('Jenis file tidak diizinkan atau tidak sesuai dengan isinya');
  }
  if (detected && requestedExtension && requestedExtension !== extension && !(extension === 'jpg' && requestedExtension === 'jpeg')) {
    throw new Error('Ekstensi file tidak sesuai dengan isi file');
  }

  if (officeExtensions.has(extension)) await validateOfficeArchive(filePath, extension);

  if (mimeType?.startsWith('image/')) {
    // Only the four allowlisted image formats reach this bounded parser. This
    // avoids image-size's optional ICNS/JXL/HEIF decoders, which have had
    // denial-of-service advisories, while keeping dimensions deterministic.
    const dimensions = await readSafeImageDimensions(filePath, extension);
    const width = dimensions.width;
    const height = dimensions.height;
    if (!width || !height || width * height > maxImagePixels) throw new Error('Dimensi gambar melewati batas keamanan');
    return { extension, mimeType, kind: 'image', width, height };
  }
  return { extension, mimeType: mimeType ?? expectedMime ?? 'application/octet-stream', kind: 'file' };
}

const maxDimensionHeaderBytes = 1_048_576;

async function readSafeImageDimensions(filePath: string, extension: string): Promise<{ width: number; height: number }> {
  const content = await readFile(filePath);
  if (content.length > maxFileBytes) throw new Error('Ukuran gambar melewati batas keamanan');
  const view = content.subarray(0, Math.min(content.length, maxDimensionHeaderBytes));
  let width = 0;
  let height = 0;
  if (extension === 'png') {
    if (view.length < 24 || view.subarray(0, 8).compare(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) !== 0) throw new Error('Header PNG tidak valid');
    width = view.readUInt32BE(16); height = view.readUInt32BE(20);
  } else if (extension === 'gif') {
    if (view.length < 10 || (view.toString('ascii', 0, 6) !== 'GIF87a' && view.toString('ascii', 0, 6) !== 'GIF89a')) throw new Error('Header GIF tidak valid');
    width = view.readUInt16LE(6); height = view.readUInt16LE(8);
  } else if (extension === 'webp') {
    if (view.length < 30 || view.toString('ascii', 0, 4) !== 'RIFF' || view.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Header WebP tidak valid');
    const chunk = view.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && view.length >= 30) { width = 1 + view.readUIntLE(24, 3); height = 1 + view.readUIntLE(27, 3); }
    else if (chunk === 'VP8 ' && view.length >= 30) {
      const frame = view.indexOf(Buffer.from([0x9d, 0x01, 0x2a]), 20);
      if (frame >= 0 && frame + 7 <= view.length) { width = view.readUInt16LE(frame + 3) & 0x3fff; height = view.readUInt16LE(frame + 5) & 0x3fff; }
    } else if (chunk === 'VP8L' && view.length >= 25 && view[20] === 0x2f) {
      width = 1 + (view[21]! | ((view[22]! & 0x3f) << 8)); height = 1 + (((view[22]! >> 6) | (view[23]! << 2) | ((view[24]! & 0xf) << 10)));
    }
  } else if (extension === 'jpg') {
    if (view.length < 4 || view[0] !== 0xff || view[1] !== 0xd8) throw new Error('Header JPEG tidak valid');
    let offset = 2;
    while (offset + 9 < view.length) {
      if (view[offset] !== 0xff) { offset += 1; continue; }
      while (offset < view.length && view[offset] === 0xff) offset += 1;
      const marker = view[offset++]!;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > view.length) break;
      const length = view.readUInt16BE(offset);
      if (length < 2 || offset + length > view.length) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        if (length >= 7) { height = view.readUInt16BE(offset + 3); width = view.readUInt16BE(offset + 5); }
        break;
      }
      offset += length;
    }
  }
  if (!width || !height || width > 100_000 || height > 100_000) throw new Error('Header gambar tidak valid atau dimensi tidak tersedia');
  return { width, height };
}

export interface StoredUpload {
  sha256: string;
  storageKey: string;
  originalName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'file';
  width?: number;
  height?: number;
}

export interface AttachmentPayload {
  id: string;
  refId: string;
  mapId: string;
  nodeId: string;
  kind: 'image' | 'file';
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  caption?: string;
  altText?: string;
  decorative: boolean;
  displayMode: 'list' | 'thumbnail';
  status: 'pending' | 'ready' | 'quarantined' | 'deleted';
  createdAt: string;
}

function payloadFromRecord(record: {
  id: string;
  mapId: string;
  nodeId: string;
  kind: AttachmentKind;
  caption: string | null;
  altText: string | null;
  decorative: boolean;
  displayMode: string;
  createdAt: Date;
  attachment: { id: string; originalName: string; mimeType: string; sizeBytes: bigint; width: number | null; height: number | null; status: string };
}): AttachmentPayload {
  return {
    id: record.attachment.id,
    refId: record.id,
    mapId: record.mapId,
    nodeId: record.nodeId,
    kind: record.kind === 'IMAGE' ? 'image' : 'file',
    originalName: record.attachment.originalName,
    mimeType: record.attachment.mimeType,
    sizeBytes: Number(record.attachment.sizeBytes),
    ...(record.attachment.width ? { width: record.attachment.width } : {}),
    ...(record.attachment.height ? { height: record.attachment.height } : {}),
    ...(record.caption ? { caption: record.caption } : {}),
    ...(record.altText ? { altText: record.altText } : {}),
    decorative: record.decorative,
    displayMode: record.displayMode === 'thumbnail' ? 'thumbnail' : 'list',
    status: record.attachment.status.toLowerCase() as AttachmentPayload['status'],
    createdAt: record.createdAt.toISOString(),
  };
}

export class AttachmentStore {
  async ingestStream(stream: NodeJS.ReadableStream, originalName: string): Promise<StoredUpload> {
    if (!attachmentsEnabled()) throw new Error('Fitur lampiran sedang dinonaktifkan');
    if (activeUploads >= maxConcurrentUploads) throw new Error('Terlalu banyak upload bersamaan. Coba lagi sebentar.');
    activeUploads += 1;
    const safeName = sanitizeFileName(originalName);
    const tempPath = path.join(tempRoot, `${randomUUID()}.part`);
    try {
      await assertFreeDisk();
      await mkdir(tempRoot, { recursive: true });
      const digest = createHash('sha256');
      let sizeBytes = 0;
      const guard = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          sizeBytes += chunk.length;
          if (sizeBytes > maxFileBytes) {
            callback(new Error(`Ukuran file melebihi batas ${maxFileBytes} byte`));
            return;
          }
          digest.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(stream, guard, createWriteStream(tempPath, { flags: 'wx', mode: 0o600 }));
      if (sizeBytes === 0) throw new Error('File kosong tidak dapat dilampirkan');
      const validated = await validateStoredFile(tempPath, safeName);
      const sha256 = digest.digest('hex');
      const storageKey = relativeStorageKey(sha256);
      const destination = absoluteStoragePath(storageKey);
      await mkdir(path.dirname(destination), { recursive: true });
      try {
        await stat(destination);
        await rm(tempPath, { force: true });
      } catch {
        await rename(tempPath, destination);
      }
      return { sha256, storageKey, originalName: safeName, extension: validated.extension, mimeType: validated.mimeType, sizeBytes, kind: validated.kind, ...(validated.width ? { width: validated.width } : {}), ...(validated.height ? { height: validated.height } : {}) };
    } catch (error) {
      await mkdir(quarantineRoot, { recursive: true });
      await rm(tempPath, { force: true });
      throw error;
    } finally {
      activeUploads -= 1;
    }
  }

  async attachStoredFile(input: { mapId: string; nodeId: string; userId: string; upload: StoredUpload; caption?: string; altText?: string }): Promise<AttachmentPayload> {
    const map = await prisma.map.findUnique({ where: { id: input.mapId }, select: { workspaceId: true, deletedAt: true } });
    if (!map || map.deletedAt) throw new Error('Map tidak ditemukan');
    const refId = `attachment-ref_${randomUUID()}`;
    const record = await prisma.$transaction(async (tx) => {
      const attachment = await tx.attachment.upsert({
        where: { workspaceId_sha256: { workspaceId: map.workspaceId, sha256: input.upload.sha256 } },
        update: { status: 'READY', deletedAt: null },
        create: { workspaceId: map.workspaceId, sha256: input.upload.sha256, storageKey: input.upload.storageKey, originalName: input.upload.originalName, normalizedExtension: input.upload.extension, mimeType: input.upload.mimeType, sizeBytes: BigInt(input.upload.sizeBytes), ...(input.upload.width ? { width: input.upload.width } : {}), ...(input.upload.height ? { height: input.upload.height } : {}), status: 'READY', createdBy: input.userId },
      });
      const existing = await tx.nodeAttachment.findUnique({ where: { mapId_nodeId_attachmentId: { mapId: input.mapId, nodeId: input.nodeId, attachmentId: attachment.id } }, include: { attachment: true } });
      if (existing) return existing;
      const orderIndex = await tx.nodeAttachment.count({ where: { mapId: input.mapId, nodeId: input.nodeId } });
      return tx.nodeAttachment.create({ data: { id: refId, mapId: input.mapId, nodeId: input.nodeId, attachmentId: attachment.id, kind: input.upload.kind === 'image' ? 'IMAGE' : 'FILE', orderIndex, ...(input.caption ? { caption: input.caption.slice(0, 240) } : {}), ...(input.altText ? { altText: input.altText.slice(0, 240) } : {}), displayMode: input.upload.kind === 'image' ? 'thumbnail' : 'list' }, include: { attachment: true } });
    });
    return payloadFromRecord(record);
  }

  async listNodeAttachments(mapId: string, nodeId: string): Promise<AttachmentPayload[]> {
    if (!usesPostgres()) return [];
    const records = await prisma.nodeAttachment.findMany({ where: { mapId, nodeId, attachment: { status: 'READY', deletedAt: null } }, include: { attachment: true }, orderBy: { orderIndex: 'asc' } });
    return records.map(payloadFromRecord);
  }

  async hydrateDocumentReferences(document: MapDocument): Promise<MapDocument> {
    if (!usesPostgres()) return document;
    const records = await prisma.nodeAttachment.findMany({
      where: { mapId: document.mapId, attachment: { status: 'READY', deletedAt: null } },
      include: { attachment: true },
    });
    if (records.length === 0) return document;
    const metadata = new Map(records.map((record) => [record.id, record.attachment]));
    const hydrated = structuredClone(document);
    for (const mapNode of hydrated.nodes) {
      if (!mapNode.attachments) continue;
      mapNode.attachments = mapNode.attachments.map((ref) => {
        const attachment = metadata.get(ref.id);
        if (!attachment) return ref;
        return {
          ...ref,
          originalName: attachment.originalName,
          mimeType: attachment.mimeType,
          sizeBytes: Number(attachment.sizeBytes),
        };
      });
    }
    return hydrated;
  }

  async updateReference(mapId: string, nodeId: string, refId: string, patch: { caption?: string; altText?: string; decorative?: boolean; displayMode?: 'list'|'thumbnail'; orderIndex?: number }): Promise<AttachmentPayload | null> {
    if (!usesPostgres()) return null;
    const current = await prisma.nodeAttachment.findFirst({ where: { id: refId, mapId, nodeId } });
    if (!current) return null;
    const updated = await prisma.nodeAttachment.update({ where: { id: refId }, data: { ...(patch.caption !== undefined ? { caption: patch.caption.slice(0, 240) || null } : {}), ...(patch.altText !== undefined ? { altText: patch.altText.slice(0, 240) || null } : {}), ...(patch.decorative !== undefined ? { decorative: patch.decorative } : {}), ...(patch.displayMode ? { displayMode: patch.displayMode } : {}), ...(patch.orderIndex !== undefined ? { orderIndex: Math.max(0, patch.orderIndex) } : {}) }, include: { attachment: true } });
    return payloadFromRecord(updated);
  }

  async removeReference(mapId: string, nodeId: string, refId: string): Promise<boolean> {
    if (!usesPostgres()) return false;
    const result = await prisma.nodeAttachment.deleteMany({ where: { id: refId, mapId, nodeId } });
    return result.count > 0;
  }

  async resolveContent(attachmentId: string, mapId?: string): Promise<{ mapId: string; filePath: string; fileName: string; mimeType: string; sizeBytes: number; inline: boolean } | null> {
    if (!usesPostgres()) return null;
    const record = await prisma.nodeAttachment.findFirst({ where: { attachmentId, ...(mapId ? { mapId } : {}), attachment: { status: 'READY', deletedAt: null } }, include: { attachment: true }, orderBy: { createdAt: 'asc' } });
    if (!record) return null;
    const filePath = absoluteStoragePath(record.attachment.storageKey);
    const fileStat = await stat(filePath);
    return { mapId: record.mapId, filePath, fileName: record.attachment.originalName, mimeType: record.attachment.mimeType, sizeBytes: Number(fileStat.size), inline: record.attachment.mimeType.startsWith('image/') || record.attachment.mimeType === 'application/pdf' };
  }

  async resolveImageDataUrl(attachmentId: string, mapId: string): Promise<string | null> {
    const content = await this.resolveContent(attachmentId, mapId);
    if (!content || !/^image\/(?:png|jpeg|gif|webp)$/i.test(content.mimeType)) return null;
    const bytes = await readFile(content.filePath);
    return `data:${content.mimeType};base64,${bytes.toString('base64')}`;
  }

  createContentStream(filePath: string, start?: number, end?: number): ReadStream {
    return createReadStream(filePath, start === undefined ? undefined : { start, end });
  }

  async reconcileDocument(document: MapDocument): Promise<void> {
    if (!usesPostgres()) return;
    const map = await prisma.map.findUnique({ where: { id: document.mapId }, select: { workspaceId: true } });
    if (!map) return;
    const refs = document.nodes.flatMap((mapNode) => (mapNode.attachments ?? []).map((ref) => ({ nodeId: mapNode.id, ref })));
    const ids = refs.map(({ ref }) => ref.id);
    await prisma.$transaction(async (tx) => {
      if (ids.length) await tx.nodeAttachment.deleteMany({ where: { mapId: document.mapId, id: { notIn: ids } } });
      else await tx.nodeAttachment.deleteMany({ where: { mapId: document.mapId } });
      for (const { nodeId, ref } of refs) {
        const attachment = await tx.attachment.findFirst({ where: { id: ref.attachmentId, workspaceId: map.workspaceId, status: 'READY', deletedAt: null } });
        if (!attachment) continue;
        const existingReference = await tx.nodeAttachment.findUnique({ where: { id: ref.id }, select: { mapId: true } });
        if (existingReference && existingReference.mapId !== document.mapId) continue;
        await tx.nodeAttachment.upsert({ where: { id: ref.id }, update: { nodeId, attachmentId: ref.attachmentId, kind: ref.kind === 'image' ? 'IMAGE' : 'FILE', orderIndex: ref.order, caption: ref.caption ?? null, altText: ref.altText ?? null, decorative: ref.decorative ?? false, displayMode: ref.displayMode ?? 'list' }, create: { id: ref.id, mapId: document.mapId, nodeId, attachmentId: ref.attachmentId, kind: ref.kind === 'image' ? 'IMAGE' : 'FILE', orderIndex: ref.order, caption: ref.caption ?? null, altText: ref.altText ?? null, decorative: ref.decorative ?? false, displayMode: ref.displayMode ?? 'list' } });
      }
    });
  }

  async reconcileVersionAttachments(mapId: string): Promise<void> {
    if (!usesPostgres()) return;
    const versions = await prisma.version.findMany({ where: { mapId }, select: { id: true, documentJson: true } });
    for (const version of versions) {
      const document = version.documentJson as unknown as MapDocument;
      const ids = [...new Set(document.nodes.flatMap((mapNode) => (mapNode.attachments ?? []).map((ref) => ref.attachmentId)))];
      await prisma.$transaction(async (tx) => {
        await tx.versionAttachment.deleteMany({ where: { versionId: version.id } });
        if (ids.length) {
          const existing = await tx.attachment.findMany({ where: { id: { in: ids } }, select: { id: true } });
          await tx.versionAttachment.createMany({ data: existing.map((item) => ({ versionId: version.id, attachmentId: item.id })), skipDuplicates: true });
        }
      });
    }
  }

  toDocumentRef(payload: AttachmentPayload): NodeAttachmentRef {
    return {
      id: payload.refId,
      attachmentId: payload.id,
      kind: payload.kind,
      order: 0,
      originalName: payload.originalName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      ...(payload.caption ? { caption: payload.caption } : {}),
      ...(payload.altText ? { altText: payload.altText } : {}),
      decorative: payload.decorative,
      displayMode: payload.displayMode,
    };
  }
}
