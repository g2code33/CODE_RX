/** Shared origin selection for links handed to people. */

type SiteEnv = { SITE_URL?: string } | undefined;
const DEFAULT_SITE = 'https://coderxsociety.pages.dev';

const safePublicUrl = (value: unknown): URL | null => {
  try {
    const parsed = new URL(String(value || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    // `.test` is RFC 2606-reserved for testing and can never resolve on the
    // public internet, so a .test preview host is safe to use as a link
    // origin; loopback, private IPs and internal names are still refused.
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !host ||
        host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.endsWith('.internal') || !host.includes('.') ||
        /^\d+(?:\.\d+){3}$/.test(host) || host.includes(':')) return null;
    return parsed;
  } catch { return null; }
};

/** The configured public site, or the known Pages URL as the safe fallback. */
export const publicSiteUrl = (env: SiteEnv) => {
  const parsed = safePublicUrl(env?.SITE_URL);
  return parsed ? `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` : DEFAULT_SITE;
};

/**
 * Resolve the origin for newly issued/re-displayed links. An explicitly
 * configured public site wins over request headers, which may be forwarded or
 * supplied by a client. A request origin is only a fallback for public HTTPS
 * preview hosts; loopback, private IPs, and internal names are rejected.
 */
export const linkOrigin = (request: Request | undefined, env: SiteEnv): string => {
  const configured = safePublicUrl(env?.SITE_URL);
  if (configured) return configured.origin;
  return requestOrigin(request) || DEFAULT_SITE;
};

export const requestOrigin = (request: Request | undefined): string => {
  const headers = request?.headers;
  const rawOrigin = String(headers?.get('origin') || '').trim();
  if (rawOrigin) {
    // An Origin header is exactly `scheme://host[:port]`. A fragment, path or
    // query makes it malformed, and a malformed origin is never echoed into a
    // link — the request's own address is used instead.
    const origin = safePublicUrl(rawOrigin);
    if (origin && origin.origin === rawOrigin) return origin.origin;
  }

  let parsed: URL | null = null;
  try { parsed = new URL(String(request?.url || '')); } catch { /* invalid URL */ }

  const forwardedProto = String(headers?.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const protocol = forwardedProto || parsed?.protocol.replace(/:$/, '').toLowerCase() || '';
  if (protocol !== 'https') return '';
  const host = String(headers?.get('x-forwarded-host') || headers?.get('host') || parsed?.host || '')
    .split(',')[0].trim();
  const safe = safePublicUrl(`https://${host}`);
  return safe?.origin || '';
};

/** Resolves a path/fragment against the selected public site origin. */
export const absoluteLinkAddress = (path: string, origin: string, env: SiteEnv): string => {
  const value = String(path || '').trim();
  if (/^https?:\/\//i.test(value)) return value;
  const base = safePublicUrl(origin)?.origin || linkOrigin(undefined, env);
  if (!value) return base;
  return `${base}${value.startsWith('/') ? '' : '/'}${value}`;
};
