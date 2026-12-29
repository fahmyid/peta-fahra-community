import type { MapDocument } from '@peta/document-schema';

export type ResolveExportImage = (attachmentId: string, mapId: string) => Promise<string | null>;

export async function resolveExportDrawingImages(
  document: MapDocument,
  resolveImage: ResolveExportImage,
): Promise<Readonly<Record<string, string>>> {
  const attachmentIds = [...new Set(document.drawings
    .filter((drawing) => drawing.type === 'image' && drawing.attachmentId)
    .map((drawing) => drawing.attachmentId!))];
  const resolved = await Promise.all(attachmentIds.map(async (attachmentId) => {
    const dataUrl = await resolveImage(attachmentId, document.mapId);
    if (!dataUrl) return null;
    if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(dataUrl)) {
      throw new Error(`Resolver lampiran ${attachmentId} tidak menghasilkan gambar tertanam yang aman`);
    }
    return [attachmentId, dataUrl] as const;
  }));
  return Object.fromEntries(resolved.filter((entry): entry is readonly [string, string] => entry !== null));
}
