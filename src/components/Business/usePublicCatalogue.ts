import { useCallback, useEffect, useRef, useState } from 'react';
import { businessApi, type PublicCatalogue } from '../../lib/business/api';

/**
 * Shared live catalogue reader for the public Business surfaces.
 *
 * PHANTOM is authoritative: page mounts read its public endpoints, and a visible
 * page revalidates on focus and every 30 seconds. API-level request deduplication
 * still coalesces concurrent reads, while no-store responses and the short
 * in-memory TTL let edits, publishes, media replacement, and unpublishes flow
 * through without a homepage deployment.
 */
export const usePublicCatalogue = () => {
  const [catalogue, setCatalogue] = useState<PublicCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const hasDataRef = useRef(false);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const load = (force = false) => {
      if (!active || inFlight) return;
      if (force) businessApi.clearCache();
      inFlight = true;
      if (!hasDataRef.current) setLoading(true);
      void businessApi.publicCatalogue((progress) => {
        if (!active) return;
        setCatalogue(progress);
        hasDataRef.current = true;
        setError(null);
        setLoading(false);
        setEnriching(true);
      }).then((result) => {
        if (!active) return;
        if (result.ok) {
          setCatalogue(result.data);
          hasDataRef.current = true;
          setError(null);
        } else {
          setError(result.error);
        }
      }).finally(() => {
        inFlight = false;
        if (active) {
          setLoading(false);
          setEnriching(false);
        }
      });
    };

    load(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load(true);
    };
    const timer = window.setInterval(onVisible, 30_000);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  // `catalogue` intentionally omitted: the loader retains the last successful
  // data in state and must not restart its listener cycle after every response.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return { catalogue, products: catalogue?.products || [], categories: catalogue?.categories || [], loading, enriching, error, retry };
};
