import { useCallback, useEffect, useRef } from 'react';
import { publicationRefreshDueAt } from './contentManagement.js';
import usePublicationPolling from './usePublicationPolling.js';

export default function useContentPublicationListRefresh({
  state, actions, signature, current, rows, watched, publicationRefresh,
}) {
  const pageMatches = current && state.loadedPage === state.requestedPage &&
    state.loadedPageSize === state.requestedPageSize;
  const cycleKey = JSON.stringify([signature, state.requestedPage, state.requestedPageSize]);
  const pending = useRef(null);
  const seenSignal = useRef(publicationRefresh);
  const read = useCallback(() => {
    if (pending.current?.key === cycleKey) return pending.current.promise;
    const request = { key: cycleKey };
    request.promise = actions.refreshNow().finally(() => {
      if (pending.current === request) pending.current = null;
    });
    pending.current = request;
    return request.promise;
  }, [actions, cycleKey]);

  usePublicationPolling({
    cycleKey,
    dueAt: pageMatches ? publicationRefreshDueAt(rows, watched) : null,
    read: async () => {
      if (state.loading && pending.current?.key !== cycleKey) return publicationRefreshDueAt(rows, watched);
      const result = await read();
      return result ? publicationRefreshDueAt(result.rows || [], watched) : null;
    },
  });

  useEffect(() => {
    if (seenSignal.current === publicationRefresh || !pageMatches || state.loading ||
        pending.current?.key === cycleKey) return;
    seenSignal.current = publicationRefresh;
    read().catch(() => { /* The paged read owns the list error. */ });
  }, [cycleKey, pageMatches, publicationRefresh, read, state.loading]);
}
