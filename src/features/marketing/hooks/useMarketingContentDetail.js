import { useEffect, useRef, useState } from 'react';
import { publicationRefreshDueAt, publicationSnapshot } from '../contentManagement.js';
import { marketingService } from '../marketingService.js';
import usePublicationPolling from '../usePublicationPolling.js';

export default function useMarketingContentDetail({
  organizationId, brandId, viewerId, selected, review, enabled, refresh, onPublicationChange,
}) {
  const [result, setResult] = useState(null);
  const readRef = useRef(null);
  const onChangeRef = useRef(onPublicationChange);
  onChangeRef.current = onPublicationChange;
  const key = JSON.stringify([organizationId, brandId, viewerId, selected?.brand_id, selected?.id, selected?.revision, refresh]);
  const detail = enabled && result?.key === key ? result : null;

  useEffect(() => {
    if (!enabled || !selected?.id) {
      setResult(null);
      return;
    }
    let active = true;
    let previous = publicationSnapshot(selected);

    async function read() {
      try {
        const response = await marketingService.detail(selected.id);
        if (!active) return null;
        const content = response.content;
        if (!content?.organization_id || content.organization_id !== organizationId ||
            content.brand_id !== brandId || content.brand_id !== selected.brand_id ||
            content.id !== selected.id || content.revision !== selected.revision) {
          throw new Error('The saved content changed or is unavailable in this Brand. Close and reopen it.');
        }
        setResult({ ...response, key });
        if (!review) return null;
        const latest = publicationSnapshot(content);
        if (latest !== previous) onChangeRef.current();
        previous = latest;
        return publicationRefreshDueAt([content]);
      } catch (error) {
        if (active) setResult({ key, error: error.message });
        return null;
      }
    }

    readRef.current = read;
    read();
    return () => { active = false; readRef.current = null; };
  }, [key, enabled, review]);

  const dueAt = review ? publicationRefreshDueAt([detail?.content]) : null;
  usePublicationPolling({ cycleKey: key, dueAt, read: () => readRef.current?.() ?? null });
  const watched = dueAt !== null ? { id: detail.content.id, revision: detail.content.revision } : null;
  return { detail, watched };
}
