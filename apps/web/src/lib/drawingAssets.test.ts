// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { documentToPortableSvg, resolveDrawingImageDataUrls } from './drawingAssets';

describe('drawing export assets', () => {
  it('loads production attachment content with credentials and embeds bytes without leaking an endpoint', async () => {
    const document = createRoot('map-export-image', 'Ekspor gambar');
    document.drawings.push({
      id: 'drawing-image', type: 'image', attachmentId: 'asset/private?id',
      x: 0, y: 0, width: 120, height: 80, rotation: 0, color: '#ffffff', opacity: 1,
    });
    const fetchContent = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
    } as Response);

    const resolved = await resolveDrawingImageDataUrls(document, fetchContent);

    expect(fetchContent).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/attachments/asset%2Fprivate%3Fid/content'),
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(resolved['asset/private?id']).toMatch(/^data:image\/png;base64,/);
    expect(resolved['asset/private?id']).not.toContain('/api/v1/attachments/');

    const svg = await documentToPortableSvg(document, fetchContent);
    expect(svg).toContain('href="data:image/png;base64,');
    expect(svg).not.toContain('/api/v1/attachments/');
    expect(svg).not.toMatch(/token|attachment:/i);
  });

  it('rejects a non-image response instead of embedding active content', async () => {
    const document = createRoot('map-export-unsafe', 'Ekspor aman');
    document.drawings.push({
      id: 'drawing-image', type: 'image', attachmentId: 'asset-svg',
      x: 0, y: 0, width: 120, height: 80, rotation: 0, color: '#ffffff', opacity: 1,
    });
    const fetchContent = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }),
    } as Response);

    await expect(resolveDrawingImageDataUrls(document, fetchContent)).rejects.toThrow('tidak dapat diekspor');
  });
});
