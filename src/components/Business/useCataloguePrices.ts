/**
 * CodeRx Business Solutions — confirmed prices, for the selection UI.
 *
 * The selection itself never stores a price (see `selection.ts`: a stored price
 * would be a stale claim). So when a component needs to show an amount, it asks
 * *here*, and this reads the live catalogue response — which is the only place a
 * price exists, and only when the server confirmed it.
 *
 * Consequences that matter:
 *
 *   · An item whose price was never confirmed resolves to `undefined`, and every
 *     caller renders "Price on request". There is no fallback number.
 *   · A price that the server stops sending (a lapsed confirmation) stops
 *     appearing here on the next fetch, with no separate invalidation logic.
 *   · The subtotal therefore counts only confirmed prices, which is exactly what
 *     the brief asks the subtotal to mean.
 */
import { useEffect, useMemo, useState } from 'react';
import { businessApi, type PublicProduct } from '../../lib/business/api';

export interface CataloguePrices {
  /** The confirmed price for a product, or `undefined` when there is none. */
  forProduct: (publicId: string) => { minor: number; currency: string } | undefined;
  /** Format minor units in Ghana cedis. Never used to compute a price. */
  format: (minorUnits: number) => string;
  currency: string;
  /** True while the catalogue is still loading, so a subtotal can say so. */
  loading: boolean;
  /**
   * True when the catalogue could not be read at all.
   *
   * Distinct from "nothing has a price": one is a fact about the catalogue, the
   * other is a fact about this browser's connection. A caller that renders the
   * second when the first is true is stating something it cannot know.
   */
  unavailable: boolean;
}

/** The same formatting rule the server uses, so a total cannot read two ways. */
const formatGhs = (minorUnits: number, currency = 'GHS'): string => {
  const whole = Math.trunc(minorUnits / 100);
  const minor = Math.abs(minorUnits % 100);
  return `${currency} ${whole.toLocaleString('en-GH')}.${String(minor).padStart(2, '0')}`;
};

/**
 * Read prices once per session. The catalogue is cached in `businessApi`, so this
 * does not re-fetch per component, and it does not preload anything the catalogue
 * page would not have loaded anyway.
 */
export const useCataloguePrices = (): CataloguePrices => {
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await businessApi.products();
      if (cancelled) return;
      if (result.ok) setProducts(result.data);
      else setUnavailable(true);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  return useMemo(() => {
    // A Map, so a 45-line selection does not scan 45 products per line.
    const byId = new Map<string, { minor: number; currency: string }>();
    for (const product of products) {
      // `price` is present only when the server confirmed it. Never synthesised.
      if (product.price) byId.set(product.publicId, { minor: product.price.minor, currency: product.price.currency });
    }
    return {
      forProduct: (publicId: string) => byId.get(publicId),
      format: (minorUnits: number) => formatGhs(minorUnits, 'GHS'),
      currency: 'GHS',
      loading,
      unavailable,
    };
  }, [products, loading, unavailable]);
};
