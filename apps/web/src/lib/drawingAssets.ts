import type { MapDocument } from '@peta/document-schema';
import { documentToSvg } from '@peta/drawing-engine';
import { attachmentContentUrl } from './api';

const EXPORTABLE_IMAGE_MIME = /^image\/(?:png|jpeg|gif|webp)$/i;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Lampiran gambar tidak dapat dibaca'));
    }, { once: true });
    reader.addEventListener('error', () => reject(reader.error ?? new Error('Lampiran gambar tidak dapat dibaca')), { once: true });
    reader.readAsDataURL(blob);
  });
}

export async function resolveDrawingImageDataUrls(
  document: MapDocument,
  fetchContent: typeof fetch = fetch,
): Promise<Readonly<Record<string, string>>> {
  const attachmentIds = [...new Set(document.drawings
    .filter((drawing) => drawing.type === 'image' && drawing.attachmentId)
    .map((drawing) => drawing.attachmentId!))];

  const entries = await Promise.all(attachmentIds.map(async (attachmentId) => {
    const response = await fetchContent(attachmentContentUrl(attachmentId), {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'image/png,image/jpeg,image/gif,image/webp' },
    });
    if (!response.ok) throw new Error(`Gambar ${attachmentId} tidak dapat dimuat untuk ekspor`);
    const blob = await response.blob();
    if (!EXPORTABLE_IMAGE_MIME.test(blob.type)) throw new Error(`Format gambar ${attachmentId} tidak dapat diekspor`);
    return [attachmentId, await blobToDataUrl(blob)] as const;
  }));

  return Object.fromEntries(entries);
}

export async function documentToPortableSvg(
  document: MapDocument,
  fetchContent: typeof fetch = fetch,
): Promise<string> {
  const attachmentUrls = await resolveDrawingImageDataUrls(document, fetchContent);
  return documentToSvg(document, { attachmentUrls });
}
