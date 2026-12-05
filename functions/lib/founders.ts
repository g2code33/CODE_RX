/**
 * The six founding leaders of CODE Rx Society.
 *
 * Why a table and not a hardcoded array: a founder's page must be editable by
 * that founder, and a leadership roster that only changes when someone edits
 * TypeScript is not a roster. The row is the source of truth; the six rows are
 * seeded once and are never reseeded (so an edited profile is never reverted).
 *
 * Two classes of field, because they have different owners:
 *
 *   PUBLIC  — the founder writes these about themselves.
 *             Headline, bio, focus areas, achievements, photo, links, the
 *             email/phone they are willing to publish, and whether each of
 *             those is visible at all.
 *
 *   PRIVATE — only PHANTOM writes these. The internal reachability note and
 *             the display order. A founder can never publish a private number
 *             by accident, and PHANTOM can always reach every founder.
 *
 * Publication sits between the two: the seat's own founder decides whether
 * their page is in front of visitors, and PHANTOM can always override it.
 *
 * The public read only ever returns public fields, and only for published
 * rows — a hidden founder page is indistinguishable from one that does not
 * exist, not an empty page.
 */

export interface FounderRole {
  /** Role code from the `roles` table, or 'phantom' for the founder administrator. */
  code: string;
  label: string;
  /** What this seat is responsible for — shown under the name. */
  remit: string;
}

/** The six seats. Order is the canonical display order. */
export const FOUNDER_SEATS: readonly FounderRole[] = [
  { code: 'phantom', label: 'PHANTOM', remit: 'Founder administration — the platform authority of CODE Rx Society.' },
  { code: 'nexus', label: 'NEXUS', remit: 'Coordination & Operations.' },
  { code: 'ghost', label: 'GHOST', remit: 'Research & Intelligence.' },
  { code: 'falcon', label: 'FALCON', remit: 'Community & Partnerships.' },
  { code: 'quantum', label: 'QUANTUM', remit: 'Technology & Innovation.' },
  { code: 'matrix', label: 'MATRIX', remit: 'Systems & Knowledge.' },
] as const;

export const FOUNDER_SEAT_CODES = FOUNDER_SEATS.map((seat) => seat.code);

/** The public shape returned to visitors. Never includes a private field. */
export interface PublicFounder {
  seat: string;
  codename: string;
  roleLabel: string;
  remit: string;
  headline: string;
  bio: string;
  focusAreas: string[];
  achievements: string[];
  photoUrl: string | null;
  /** Only fields the founder chose to publish reach this list. */
  contact: Array<{ kind: FounderLinkKind | 'phone'; label: string; value: string; href: string }>;
  /** True when the signed-in caller is this founder (or PHANTOM). */
  editable: boolean;
  updatedAt: string | null;
}

const str = (value: unknown, max: number): string => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);

/** Split a free-text list ("a, b, c" or one per line) into clean entries. */
export const splitList = (value: unknown, max = 8): string[] => {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\n,]/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const text = str(entry, 120);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
};

/** A URL that is safe to render as a link: http(s) only, never javascript:. */
const safeHttp = (value: unknown): string | null => {
  const raw = str(value, 400);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch { return null; }
};

/**
 * The link kinds a founder may add.
 *
 * The original four were the ones we imagined a pharmacist would want. In
 * practice a founding seat is reachable on WhatsApp, Facebook and Instagram,
 * and sometimes on something we have not thought of — so the list is open, and
 * the last entry exists precisely so nobody has to wait for a deploy to add a
 * channel. `label` carries the founder's own words for the free-form ones.
 */
export const FOUNDER_LINK_KINDS = [
  'website', 'linkedin', 'github', 'x', 'facebook', 'instagram',
  'tiktok', 'youtube', 'telegram', 'whatsapp', 'email', 'other',
] as const;

export type FounderLinkKind = typeof FOUNDER_LINK_KINDS[number];

export const isFounderLinkKind = (value: unknown): value is FounderLinkKind =>
  FOUNDER_LINK_KINDS.includes(String(value).toLowerCase() as FounderLinkKind);

/**
 * An uploaded portrait is stored in R2 and served back by this app, so its URL
 * is a path (`/api/files/founders/…`), not an absolute address. It is still a
 * link the browser is allowed to show, and rejecting it was what made every
 * photo upload fail at the save step — the picture uploaded, then the save was
 * refused with "must be an http(s) link", so the whole profile was lost.
 */
const safePhotoUrl = (value: unknown): string | null => {
  const raw = str(value, 400);
  if (!raw) return null;
  // A local upload, but only one this app wrote: no dot segments, no scheme,
  // nothing that could be turned into a different path when it is fetched.
  if (/^\/api\/files\/[\w%() -]+(?:\/[\w%() .-]+)*$/.test(raw) && !raw.includes('..')) return raw;
  return safeHttp(raw);
};

/**
 * Turn one saved link into the href visitors get.
 *
 * WhatsApp is the reason this is not just `safeHttp`: a founder types their
 * number, not a URL. Requiring `https://wa.me/…` would mean most people's
 * WhatsApp link silently vanished on save.
 */
const linkHref = (kind: string, raw: unknown): string | null => {
  const value = str(raw, 400);
  if (!value) return null;
  if (kind === 'whatsapp' && /^[+\d][\d\s()\-.]*$/.test(value)) {
    const digits = value.replace(/\D/g, '');
    return digits.length >= 7 ? `https://wa.me/${digits}` : null;
  }
  if (kind === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
    return `mailto:${value.toLowerCase()}`;
  }
  return safeHttp(value);
};

const safeEmail = (value: unknown): string | null => {
  const raw = str(value, 254).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw) ? raw : null;
};

const safePhone = (value: unknown): string | null => {
  const raw = str(value, 40);
  const digits = raw.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 7 ? raw : null;
};

/**
 * The raw arrays a founder saved, before any visibility filter. Used only for
 * the owner's (and PHANTOM's) editing draft — never for a public read.
 */
export const parseJsonList = (value: string | null): string[] => {
  try { return splitList(JSON.parse(value || '[]'), 6); } catch { return []; }
};

export const parseJsonLinks = (value: string | null): Array<{ kind: string; label: string; handle: string; url: string }> => {
  let parsed: any = [];
  try { parsed = JSON.parse(value || '[]'); } catch { parsed = []; }
  return (Array.isArray(parsed) ? parsed : [])
    .filter((link) => link && typeof link.url === 'string')
    .slice(0, 8)
    .map((link) => ({
      kind: String(link.kind || 'website'),
      label: String(link.label || ''),
      handle: String(link.handle || ''),
      url: String(link.url),
    }));
};

export interface FounderRow {
  seat: string;
  codename: string | null;
  member_profile_id: number | null;
  headline: string | null;
  bio: string | null;
  focus_json: string | null;
  achievements_json: string | null;
  photo_url: string | null;
  email: string | null;
  email_public: number;
  phone: string | null;
  phone_public: number;
  whatsapp: string | null;
  whatsapp_public: number;
  links_json: string | null;
  private_note: string | null;
  published: number;
  display_order: number;
  updated_at: string | null;
  updated_by_label: string | null;
}

/**
 * Turn a stored row into the public shape — the only place a founder row
 * becomes visitor-facing data. Every visibility flag is applied here, so the
 * page and any API consumer cannot disagree about what is public.
 */
export const toPublicFounder = (row: FounderRow, viewer: { isPhantom: boolean; profileId: number | null }): PublicFounder => {
  const seat = FOUNDER_SEATS.find((entry) => entry.code === row.seat);
  const contact: PublicFounder['contact'] = [];

  const email = safeEmail(row.email);
  if (email && Number(row.email_public) === 1) {
    contact.push({ kind: 'email', label: 'Email', value: email, href: `mailto:${email}` });
  }
  const phone = safePhone(row.phone);
  if (phone && Number(row.phone_public) === 1) {
    contact.push({ kind: 'phone', label: 'Phone', value: phone, href: `tel:${phone.replace(/[^\d+]/g, '')}` });
  }
  const whatsapp = safePhone(row.whatsapp);
  if (whatsapp && Number(row.whatsapp_public) === 1) {
    const digits = whatsapp.replace(/\D/g, '');
    contact.push({ kind: 'whatsapp', label: 'WhatsApp', value: whatsapp, href: `https://wa.me/${digits}` });
  }
  let links: any[] = [];
  try { links = JSON.parse(row.links_json || '[]'); } catch { links = []; }
  for (const link of Array.isArray(links) ? links : []) {
    const kind = str(link?.kind, 20).toLowerCase();
    if (!isFounderLinkKind(kind)) continue;
    const href = linkHref(kind, link?.url);
    if (!href) continue;
    const fallback = href.replace(/^https?:\/\//, '').replace(/^mailto:/, '');
    contact.push({
      kind,
      label: str(link?.label, 40) || (kind === 'other' ? 'Link' : kind.toUpperCase()),
      value: str(link?.handle, 60) || fallback,
      href,
    });
    if (contact.length >= 12) break;
  }

  let focusAreas: string[] = [];
  let achievements: string[] = [];
  try { focusAreas = splitList(JSON.parse(row.focus_json || '[]'), 6); } catch { focusAreas = []; }
  try { achievements = splitList(JSON.parse(row.achievements_json || '[]'), 6); } catch { achievements = []; }

  return {
    seat: row.seat,
    codename: row.codename || seat?.label || row.seat.toUpperCase(),
    roleLabel: seat?.label || String(row.seat).toUpperCase(),
    remit: seat?.remit || '',
    headline: str(row.headline, 160),
    bio: str(row.bio, 2000),
    focusAreas,
    achievements,
    photoUrl: safePhotoUrl(row.photo_url),
    contact,
    editable: viewer.isPhantom || (row.member_profile_id !== null && Number(row.member_profile_id) === Number(viewer.profileId)),
    updatedAt: row.updated_at || null,
  };
};

/**
 * Create the six seats if they are missing. Uses INSERT OR IGNORE on the
 * unique seat code, so running this on every boot never overwrites a profile a
 * founder has already written.
 *
 * All six start published, with nothing on the page but the seat and its remit.
 * A seat that exists but cannot be reached is indistinguishable to a visitor
 * from a seat that does not exist, and the roster is meant to show six. What is
 * *not* invented is anything about a person: no name, no biography, no contact
 * detail — a founder fills those in, and each detail stays hidden until they
 * mark it public. A founder can also take their own page down at any time.
 */
export const ensureFounderRows = async (db: D1Database): Promise<void> => {
  for (const [index, seat] of FOUNDER_SEATS.entries()) {
    await db.prepare(
      `INSERT OR IGNORE INTO founder_profiles
         (seat, headline, focus_json, achievements_json, published, display_order)
       VALUES (?, ?, '[]', '[]', 1, ?)`
    ).bind(seat.code, seat.remit, index).run();
  }
};

/** Public list for the leadership page: published seats, canonical order. */
export const listPublicFounders = async (db: D1Database): Promise<FounderRow[]> => {
  const rows = await db.prepare(
    `SELECT f.*, m.name AS codename
     FROM founder_profiles f
     LEFT JOIN member_profiles mp ON mp.id = f.member_profile_id
     LEFT JOIN members m ON m.id = mp.member_record_id
     WHERE f.published = 1
     ORDER BY f.display_order ASC, f.seat ASC`
  ).all<FounderRow>();
  return (rows.results || []) as FounderRow[];
};

export const getFounderRow = async (db: D1Database, seat: string): Promise<FounderRow | null> => {
  const row = await db.prepare(
    `SELECT f.*, m.name AS codename
     FROM founder_profiles f
     LEFT JOIN member_profiles mp ON mp.id = f.member_profile_id
     LEFT JOIN members m ON m.id = mp.member_record_id
     WHERE f.seat = ?`
  ).bind(seat).first<FounderRow>();
  return row || null;
};

/**
 * Apply a founder's own edit. Only public fields, and the visibility flags for
 * their own contact details — never the private note or the display order.
 *
 * Publication is the one control beyond the profile itself that the seat's own
 * founder holds: choosing to put their page in front of visitors is their
 * decision, not something they have to ask PHANTOM for. Nothing else about the
 * page becomes visible that was not already public — the privacy flags still
 * decide, field by field, what a visitor ever receives.
 */
export const applyFounderSelfEdit = async (
  db: D1Database,
  seat: string,
  body: any,
  actorLabel: string,
): Promise<{ ok: boolean; error?: string }> => {
  const has = (key: string) => body && Object.prototype.hasOwnProperty.call(body, key);
  const sets: string[] = [];
  const values: any[] = [];
  const push = (column: string, value: any) => { sets.push(`${column} = ?`); values.push(value); };

  if (has('headline')) push('headline', str(body.headline, 160));
  if (has('bio')) push('bio', str(body.bio, 2000));
  if (has('focusAreas')) push('focus_json', JSON.stringify(splitList(body.focusAreas, 6)));
  if (has('achievements')) push('achievements_json', JSON.stringify(splitList(body.achievements, 6)));
  if (has('photoUrl')) {
    const raw = str(body.photoUrl, 400);
    const url = raw ? safePhotoUrl(raw) : null;
    if (raw && !url) return { ok: false, error: 'The photo must be an https link, or one this site uploaded.' };
    push('photo_url', url);
  }
  if (has('email')) {
    const email = str(body.email, 254);
    if (email && !safeEmail(email)) return { ok: false, error: 'That does not look like an email address.' };
    push('email', email || null);
  }
  if (has('phone')) {
    const phone = str(body.phone, 40);
    if (phone && !safePhone(phone)) return { ok: false, error: 'That does not look like a phone number.' };
    push('phone', phone || null);
  }
  if (has('whatsapp')) {
    const whatsapp = str(body.whatsapp, 40);
    if (whatsapp && !safePhone(whatsapp)) return { ok: false, error: 'That does not look like a WhatsApp number.' };
    push('whatsapp', whatsapp || null);
  }
  if (has('published')) push('published', body.published ? 1 : 0);
  for (const flag of ['emailPublic', 'phonePublic', 'whatsappPublic'] as const) {
    if (!has(flag)) continue;
    push(flag.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), body[flag] ? 1 : 0);
  }
  if (has('links')) {
    const incoming = Array.isArray(body.links) ? body.links : [];
    const links: Array<{ kind: string; label: string; handle: string; url: string }> = [];
    for (const link of incoming.slice(0, 8)) {
      const kind = str(link?.kind, 20).toLowerCase();
      if (!isFounderLinkKind(kind)) continue;
      // The href is stored already resolved, so every reader (page, QR, share
      // sheet) agrees on it and a typed WhatsApp number becomes a real link.
      const url = linkHref(kind, link?.url);
      if (!url) continue;
      if (links.some((entry) => entry.kind === kind && entry.url === url)) continue;
      links.push({ kind, label: str(link?.label, 40), handle: str(link?.handle, 60), url });
    }
    push('links_json', JSON.stringify(links));
  }
  if (!sets.length) return { ok: true };

  values.push(seat);
  await db.prepare(
    `UPDATE founder_profiles SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP, updated_by_label = ? WHERE seat = ?`
  ).bind(...values.slice(0, -1), actorLabel, seat).run();
  return { ok: true };
};

/**
 * Apply a PHANTOM edit: everything above, plus the fields only PHANTOM owns —
 * the private note, the display order, publication, and which member profile
 * the seat belongs to (so the right person can edit their own page).
 */
export const applyPhantomFounderEdit = async (
  db: D1Database,
  seat: string,
  body: any,
  actorLabel: string,
): Promise<{ ok: boolean; error?: string }> => {
  const self = await applyFounderSelfEdit(db, seat, body, actorLabel);
  if (!self.ok) return self;
  const has = (key: string) => body && Object.prototype.hasOwnProperty.call(body, key);
  const sets: string[] = [];
  const values: any[] = [];
  if (has('privateNote')) { sets.push('private_note = ?'); values.push(str(body.privateNote, 600) || null); }
  if (has('displayOrder')) {
    const order = Math.max(0, Math.min(99, Math.floor(Number(body.displayOrder))));
    if (Number.isFinite(order)) { sets.push('display_order = ?'); values.push(order); }
  }
  if (has('memberProfileId')) {
    const profileId = Number(body.memberProfileId);
    if (profileId > 0) {
      const exists = await db.prepare('SELECT id FROM member_profiles WHERE id = ?').bind(profileId).first<{ id: number }>();
      if (!exists) return { ok: false, error: 'That member profile does not exist.' };
      const taken = await db.prepare('SELECT seat FROM founder_profiles WHERE member_profile_id = ? AND seat != ?')
        .bind(profileId, seat).first<{ seat: string }>();
      if (taken) return { ok: false, error: `That member already holds the ${String(taken.seat).toUpperCase()} seat.` };
      sets.push('member_profile_id = ?'); values.push(profileId);
    } else {
      sets.push('member_profile_id = NULL');
    }
  }
  if (!sets.length) return { ok: true };
  values.push(seat);
  await db.prepare(
    `UPDATE founder_profiles SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP, updated_by_label = ? WHERE seat = ?`
  ).bind(...values.slice(0, -1), actorLabel, seat).run();
  return { ok: true };
};
