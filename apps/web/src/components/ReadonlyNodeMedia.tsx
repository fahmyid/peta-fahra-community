import { FileText, Image as ImageIcon, Link2 } from 'lucide-react';
import type { MapNode } from '@peta/document-schema';
import { safeHttpUrl } from '@peta/validation';
import { useState } from 'react';

function publicLink(value: string): string | null {
  try { return safeHttpUrl(value); } catch { return null; }
}

export function ReadonlyNodeMedia({ node, width, urls, failures, onDetails }: {
  node: MapNode;
  width: number;
  urls?: Readonly<Record<string, string>>;
  failures?: readonly string[];
  onDetails?: (node: MapNode) => void;
}) {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const attachment = [...(node.attachments ?? [])].sort((a, b) => a.order - b.order)[0];
  const links = node.links?.length ? node.links : node.link ? [{ id: 'legacy', url: node.link, title: '' }] : [];
  const link = links[0];
  const href = link ? publicLink(link.url) : null;
  const imageUrl = attachment?.kind === 'image' ? urls?.[attachment.attachmentId] : undefined;
  const imageFailed = attachment && (failures?.includes(attachment.attachmentId) || imageUrl === failedImageUrl);
  const count = (node.attachments?.length ?? 0) + links.length;
  return (
    <div className="readonly-map-media" style={{ width }} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => { if (event.pointerType !== 'touch') event.stopPropagation(); }}>
      <div className="readonly-map-media-strip">
        {attachment && <button type="button" className={`readonly-map-media-card ${attachment.kind}`} onClick={() => onDetails?.(node)} disabled={!onDetails} aria-label={`Detail lampiran ${attachment.originalName || (attachment.kind === 'image' ? 'Gambar' : 'Dokumen')}`}>
          {attachment.kind === 'image' && imageUrl && !imageFailed && /^(?:blob:|https?:|data:image\/|\/)/i.test(imageUrl)
            ? <img className="readonly-map-media-image" src={imageUrl} alt={attachment.decorative ? '' : attachment.altText || attachment.caption || attachment.originalName || 'Lampiran gambar'} onError={() => setFailedImageUrl(imageUrl)} />
            : <span className="readonly-map-media-icon" aria-hidden="true">{attachment.kind === 'image' ? <ImageIcon size={22} /> : <FileText size={22} />}</span>}
          <span className="readonly-map-media-copy"><strong>{attachment.originalName || (attachment.kind === 'image' ? 'Gambar' : 'Dokumen')}</strong><small>{attachment.kind === 'image' ? imageFailed ? 'Gambar belum dapat dimuat' : imageUrl ? attachment.caption || 'Buka detail gambar' : 'Memuat gambar…' : attachment.mimeType || 'Buka detail dokumen'}</small>{count > 1 && <small className="readonly-map-media-reference-count">{count} referensi · Lihat detail</small>}</span>
        </button>}
        {!attachment && link && (href ? <a className="readonly-map-media-card link" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Buka tautan ${link.title || new URL(href).hostname}`}><span className="readonly-map-media-icon" aria-hidden="true"><Link2 size={22} /></span><span className="readonly-map-media-copy"><strong>{link.title || new URL(href).hostname}</strong><small>{new URL(href).hostname}</small></span></a> : <button type="button" className="readonly-map-media-card link" onClick={() => onDetails?.(node)} disabled={!onDetails}><span className="readonly-map-media-copy"><strong>{link.title || 'Tautan'}</strong><small>Tautan tidak dapat dibuka</small></span></button>)}
      </div>
      {!attachment && count > 1 && <span className="readonly-map-media-more">{count} referensi · Buka Detail node</span>}
    </div>
  );
}
