/**
 * The kinds of link a founding seat may add, and the little that has to be
 * known about each.
 *
 * The server keeps its own copy of this list (`functions/lib/founders.ts`)
 * because the two run in different environments and the API must never trust
 * the browser's idea of what is allowed. The rule they share is the important
 * part: a kind the server does not recognise is dropped, so adding a channel
 * here without adding it there would look like a link that "won't save".
 *
 * `placeholder` is what the founder is asked for, not a validation rule: a
 * WhatsApp entry wants a number, not a URL, and `linkHrefFor` builds the real
 * address from it so the public page and the QR code agree.
 */

export const FOUNDER_LINK_KINDS = [
  'website',
  'linkedin',
  'github',
  'x',
  'facebook',
  'instagram',
  'tiktok',
  'youtube',
  'telegram',
  'whatsapp',
  'email',
  'other',
] as const;

export type FounderLinkKind = (typeof FOUNDER_LINK_KINDS)[number];

export interface FounderLinkSpec {
  kind: FounderLinkKind;
  label: string;
  /** What to type in the address field. */
  placeholder: string;
  /** True when the field takes a phone number rather than a URL. */
  numeric?: boolean;
  /** True when the founder may rename the entry (the catch-all kind). */
  rename?: boolean;
}

export const FOUNDER_LINK_SPECS: FounderLinkSpec[] = [
  { kind: 'website', label: 'Website', placeholder: 'https://your-site.com' },
  { kind: 'linkedin', label: 'LinkedIn', placeholder: 'https://linkedin.com/in/…' },
  { kind: 'github', label: 'GitHub', placeholder: 'https://github.com/…' },
  { kind: 'x', label: 'X (Twitter)', placeholder: 'https://x.com/…' },
  { kind: 'facebook', label: 'Facebook', placeholder: 'https://facebook.com/…' },
  { kind: 'instagram', label: 'Instagram', placeholder: 'https://instagram.com/…' },
  { kind: 'tiktok', label: 'TikTok', placeholder: 'https://tiktok.com/@…' },
  { kind: 'youtube', label: 'YouTube', placeholder: 'https://youtube.com/@…' },
  { kind: 'telegram', label: 'Telegram', placeholder: 'https://t.me/…' },
  { kind: 'whatsapp', label: 'WhatsApp', placeholder: '+233 20 000 0000', numeric: true },
  { kind: 'email', label: 'Email', placeholder: 'name@example.com' },
  { kind: 'other', label: 'Other…', placeholder: 'https://…', rename: true },
];

export const founderLinkSpec = (kind: string): FounderLinkSpec =>
  FOUNDER_LINK_SPECS.find((spec) => spec.kind === kind) || FOUNDER_LINK_SPECS[0];

export const founderLinkLabel = (kind: string, label?: string): string => {
  const own = String(label || '').trim();
  if (own) return own;
  const spec = FOUNDER_LINK_SPECS.find((entry) => entry.kind === kind);
  return spec ? spec.label : String(kind || 'Link').toUpperCase();
};

/**
 * Resolve what the founder typed into the address a visitor actually follows.
 *
 * Mirrors the server's rule exactly. Returns '' while the entry is still
 * incomplete, which is what lets the editor show the QR only once there is
 * something to encode.
 */
export const linkHrefFor = (kind: string, raw: string): string => {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (kind === 'whatsapp' && /^[+\d][\d\s().-]*$/.test(value)) {
    const digits = value.replace(/\D/g, '');
    return digits.length >= 7 ? `https://wa.me/${digits}` : '';
  }
  if (kind === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
    return `mailto:${value.toLowerCase()}`;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
};

/** Sent to the server in place of whatever was half-typed. */
export const normaliseLink = (link: { kind: string; label: string; handle: string; url: string }) => {
  const kind = FOUNDER_LINK_KINDS.includes(link.kind as FounderLinkKind) ? link.kind : 'website';
  return {
    kind,
    label: founderLinkLabel(kind, link.label),
    handle: String(link.handle || '').trim(),
    url: linkHrefFor(kind, link.url),
  };
};
