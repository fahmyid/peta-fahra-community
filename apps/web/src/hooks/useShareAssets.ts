import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MapDocument } from '@peta/document-schema';
import { fetchSharedAttachment } from '../lib/api';

const MAX_CONCURRENT_IMAGES = 6;

export function useShareAssets(doc: MapDocument | null, token: string, password: string) {
  const ids = useMemo(() => [...new Set([
    ...(doc?.drawings ?? []).flatMap((drawing) => drawing.type === 'image' && drawing.attachmentId ? [drawing.attachmentId] : []),
    ...(doc?.nodes ?? []).flatMap((node) => (node.attachments ?? [])
      .flatMap((attachment) => attachment.kind === 'image' ? [attachment.attachmentId] : [])),
  ])].sort(), [doc]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failures, setFailures] = useState<string[]>([]);
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);
  const [settled, setSettled] = useState(0);
  const generation = useRef(0);
  const cache = useRef<Record<string, string>>({});
  const loading = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const allowed = useRef(new Set(ids));
  allowed.current = new Set(ids);
  const mapId = doc?.mapId;
  const scope = JSON.stringify([mapId, token, password]);
  const activeScope = useRef<string | null>(null);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    activeScope.current = scope;
    cache.current = {};
    loading.current.clear();
    failed.current.clear();
    setUrls({});
    setFailures([]);
    setVisibleIds(null);
    return () => {
      if (generation.current === currentGeneration) generation.current += 1;
      for (const url of Object.values(cache.current)) URL.revokeObjectURL?.(url);
      cache.current = {};
    };
  }, [scope]);

  useEffect(() => {
    let changed = false;
    for (const [id, url] of Object.entries(cache.current)) {
      if (allowed.current.has(id)) continue;
      URL.revokeObjectURL?.(url);
      delete cache.current[id];
      changed = true;
    }
    for (const id of failed.current) if (!allowed.current.has(id)) failed.current.delete(id);
    if (changed) setUrls({ ...cache.current });
    setFailures([...failed.current]);
  }, [ids]);

  useEffect(() => {
    if (!mapId) return;
    const currentGeneration = generation.current;
    const candidates = (visibleIds ?? ids.slice(0, MAX_CONCURRENT_IMAGES))
      .filter((id) => allowed.current.has(id) && !cache.current[id] && !failed.current.has(id) && !loading.current.has(id))
      .slice(0, Math.max(0, MAX_CONCURRENT_IMAGES - loading.current.size));
    for (const id of candidates) {
      loading.current.add(id);
      void fetchSharedAttachment(token, id, password || undefined).then((result) => {
        if (generation.current !== currentGeneration || !allowed.current.has(id)) return;
        if (!result.blob.type.startsWith('image/')) throw new Error('Lampiran bukan gambar.');
        const url = URL.createObjectURL(result.blob);
        cache.current[id] = url;
        setUrls({ ...cache.current });
      }).catch(() => {
        if (generation.current !== currentGeneration || !allowed.current.has(id)) return;
        failed.current.add(id);
        setFailures([...failed.current]);
      }).finally(() => {
        if (generation.current !== currentGeneration) return;
        loading.current.delete(id);
        setSettled((value) => value + 1);
      });
    }
  }, [ids, mapId, password, settled, token, visibleIds]);

  const onVisibleIds = useCallback((next: string[]) => {
    const sorted = [...new Set(next)].sort();
    setVisibleIds((current) => current?.join('|') === sorted.join('|') ? current : sorted);
  }, []);
  const retry = useCallback(() => {
    failed.current.clear();
    setFailures([]);
    setSettled((value) => value + 1);
  }, []);

  return { urls: activeScope.current === scope ? urls : {}, failures: activeScope.current === scope ? failures : [], onVisibleIds, retry };
}
