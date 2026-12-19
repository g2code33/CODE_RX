/**
 * CodeRx Business Solutions — validating a quotation request.
 *
 * Brief §2: "Validate fields server-side. Use appropriate phone-number
 * normalization while preserving the original supplied contact details where
 * necessary."
 *
 * That last clause is the interesting one. A customer who types `053 734 5524` has
 * written a number they recognise. If the system stores only `+233537345524`, then
 * the person reading their own request back sees a number that looks wrong to them,
 * and a staff member reading it aloud has to translate. So **both** are kept:
 *
 *   · `whatsapp`            the original string, trimmed, exactly as supplied
 *   · `whatsappNormalized`  an E.164-shaped value for matching and dialling
 *
 * Ghana specifically, because that is who this is for:
 *
 *   `053 734 5524`  → `+233537345524`
 *   `+233 53 734 5524` → `+233537345524`
 *   `00233 53 734 5524` → `+233537345524`
 *   `233537345524`  → `+233537345524`
 *
 * A leading `0` is the national trunk prefix and is dropped when the country code is
 * added. Getting this wrong produces a number that fails on WhatsApp, which is the
 * primary delivery channel — so it is tested rather than assumed.
 *
 * Numbers from other countries are **not** rejected: a business in Togo calling a
 * Ghanaian supplier is a real thing. An explicitly international number (`+228…`) is
 * kept as given, and only a number we cannot make sense of is refused.
 */

export interface NormalizedPhone {
  /** What the customer typed, trimmed. Never reformatted. */
  original: string;
  /** `+233…` where resolvable, otherwise the digits with a `+` if international. */
  normalized: string;
  /** ISO country code when we could tell. Used only for display. */
  country: 'GH' | null;
}

const GH_COUNTRY_CODE = '233';

/** Ghanaian mobile networks start 02x, 05x; fixed lines 03x. */
const GH_NATIONAL_PREFIXES = ['02', '03', '05'];

const digitsOf = (value: string): string => value.replace(/\D/g, '');

/**
 * Normalise a phone number, or return `null` when it cannot be a phone number.
 *
 * Deliberately permissive about formatting and strict about length: a phone number
 * is not a place to be clever. It does not attempt to validate that a number is
 * *assigned*, because that would require a lookup we do not have, and a wrong "this
 * number is invalid" is worse than accepting a typo.
 */
export const normalizePhone = (value: unknown): NormalizedPhone | null => {
  if (typeof value !== 'string') return null;
  const original = value.trim();
  if (!original || original.length > 40) return null;

  // Reject anything that is not phone-shaped: letters other than an extension hint.
  if (!/^[+\d\s().-]+$/.test(original)) return null;

  const digits = digitsOf(original);
  if (digits.length < 7 || digits.length > 15) return null;

  const isExplicitlyInternational = original.trim().startsWith('+');
  const isInternationalPrefix = digits.startsWith('00');

  // `00233…` — the ITU international access code.
  if (isInternationalPrefix) {
    const rest = digits.slice(2);
    if (rest.startsWith(GH_COUNTRY_CODE)) {
      const national = rest.slice(GH_COUNTRY_CODE.length);
      if (national.length >= 7 && national.length <= 9) {
        return { original, normalized: `+${GH_COUNTRY_CODE}${national}`, country: 'GH' };
      }
    }
    return { original, normalized: `+${rest}`, country: null };
  }

  // `+233…` or `233…`
  if ((isExplicitlyInternational || digits.startsWith(GH_COUNTRY_CODE)) && digits.startsWith(GH_COUNTRY_CODE)) {
    const national = digits.slice(GH_COUNTRY_CODE.length);
    if (national.length >= 7 && national.length <= 9) {
      return { original, normalized: `+${GH_COUNTRY_CODE}${national}`, country: 'GH' };
    }
  }

  // An explicitly international number that is not Ghana: keep it, do not mangle it.
  if (isExplicitlyInternational) {
    return { original, normalized: `+${digits}`, country: null };
  }

  // `0537345524` — a Ghanaian national number, trunk prefix dropped.
  if (digits.length === 10 && GH_NATIONAL_PREFIXES.includes(digits.slice(0, 2))) {
    return { original, normalized: `+${GH_COUNTRY_CODE}${digits.slice(1)}`, country: 'GH' };
  }

  // `053734552` (9 digits) — a mis-typed trunk-prefixed number. Refused rather than
  // guessed at, because adding a digit would invent a number that reaches somebody.
  if (digits.length === 9 && digits.startsWith('0')) return null;

  // Any other bare number: assume it is international without a `+`, which is how
  // most people type a foreign number into a single field.
  if (digits.length >= 10) return { original, normalized: `+${digits}`, country: null };

  return null;
};

export interface ValidatedRequest {
  businessName: string;
  contactPerson: string;
  whatsapp: NormalizedPhone;
  telephone: NormalizedPhone;
  email: string | null;
  businessType: string | null;
  specialRequests: string | null;
  notes: string | null;
  /** The lines as submitted. Prices are NOT taken from here — see buildSnapshot. */
  lines: Array<{ publicId: string; quantity: number; choices?: Record<string, string | string[]>; note?: string }>;
  studioRequirements: Record<string, string>;
  studioNote: string;
  idempotencyKey: string | null;
  consent: boolean;
  honeypotTripped: boolean;
}

export interface ValidationFailure {
  ok: false;
  /** Field-keyed so the form can put the message beside the input that caused it. */
  fields: Record<string, string>;
  /** A single sentence for the summary at the top of the form. */
  error: string;
}

export type ValidationResult = { ok: true; value: ValidatedRequest } | ValidationFailure;

const REQUIRED_MESSAGES: Record<string, string> = {
  businessName: 'Tell us the business name.',
  contactPerson: 'Tell us who we should speak to.',
  whatsapp: 'A WhatsApp number is how we send your price offer.',
  telephone: 'A call number is needed in case WhatsApp fails.',
  lines: 'Add at least one product or service before sending the request.',
};

/**
 * Validate a submitted request.
 *
 * Every field is checked here, on the server, and the client's own validation is
 * treated as a convenience for the typist and nothing more. The brief is explicit
 * about server-side validation; the reason is that any client can be bypassed.
 *
 * The honeypot is a field that is invisible to a person and irresistible to a naive
 * bot. It is reported rather than rejected here, so the route can respond with a
 * success-shaped answer and waste the bot's time without teaching it anything.
 */
export const validateRequest = (body: unknown): ValidationResult => {
  const fields: Record<string, string> = {};
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  const text = (value: unknown, max: number): string =>
    typeof value === 'string' ? value.trim().slice(0, max) : '';

  const businessName = text(input.businessName, 160);
  const contactPerson = text(input.contactPerson, 120);
  if (businessName.length < 2) fields.businessName = REQUIRED_MESSAGES.businessName;
  if (contactPerson.length < 2) fields.contactPerson = REQUIRED_MESSAGES.contactPerson;

  const whatsappRaw = input.whatsapp;
  const whatsapp = normalizePhone(whatsappRaw);
  if (!whatsapp) fields.whatsapp = REQUIRED_MESSAGES.whatsapp;

  const telephoneRaw = input.telephone;
  const telephone = normalizePhone(telephoneRaw);
  if (!telephone) fields.telephone = REQUIRED_MESSAGES.telephone;

  // Email is optional — the brief says so, and requiring it would exclude the
  // customers this division is for.
  let email: string | null = null;
  const emailRaw = text(input.email, 200);
  if (emailRaw) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailRaw)) email = emailRaw.toLowerCase();
    else fields.email = 'That email address does not look right. You can leave it empty.';
  }

  const businessType = text(input.businessType, 60) || null;

  // ---- lines --------------------------------------------------------------
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  const lines: ValidatedRequest['lines'] = [];
  const seen = new Set<string>();
  for (const [index, entry] of rawLines.entries()) {
    if (!entry || typeof entry !== 'object') continue;
    const line = entry as Record<string, unknown>;
    const publicId = text(line.publicId, 90);
    const quantity = Number(line.quantity);
    if (!publicId) continue;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      fields.lines = `The quantity for one of your items is not a whole number between 1 and 999.`;
      continue;
    }
    if (seen.has(publicId)) {
      // Refused rather than merged: the selection model already merges duplicates,
      // so a duplicate here means a hand-built payload and we should not guess.
      fields.lines = 'The same item appears twice. Please review your selection.';
      continue;
    }
    seen.add(publicId);

    const choices: Record<string, string | string[]> = {};
    if (line.choices && typeof line.choices === 'object' && !Array.isArray(line.choices)) {
      for (const [key, value] of Object.entries(line.choices as Record<string, unknown>)) {
        if (typeof value === 'string' && value.trim()) choices[key.slice(0, 60)] = value.trim().slice(0, 200);
        else if (Array.isArray(value)) {
          const kept = value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
            .map((item) => item.trim().slice(0, 200)).slice(0, 20);
          if (kept.length) choices[key.slice(0, 60)] = kept;
        }
      }
    }

    lines.push({ publicId, quantity, choices, note: text(line.note, 500) });
    void index;
  }
  if (lines.length === 0 && !fields.lines) fields.lines = REQUIRED_MESSAGES.lines;
  if (lines.length > 60) {
    fields.lines = 'That is a very large request. Please send it in two parts, or contact us directly.';
  }

  // ---- studio answers -----------------------------------------------------
  const studioRequirements: Record<string, string> = {};
  if (input.requirements && typeof input.requirements === 'object' && !Array.isArray(input.requirements)) {
    for (const [key, value] of Object.entries(input.requirements as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) studioRequirements[key.slice(0, 60)] = value.trim().slice(0, 200);
    }
  }

  const consent = input.consent === true;
  if (!consent) {
    fields.consent = 'Please confirm we may contact you about this request.';
  }

  const honeypot = text(input.website, 200);

  if (Object.keys(fields).length > 0) {
    // One summary sentence, naming how many fields need attention — never "please
    // fill all fields", which tells a person nothing about which one is wrong.
    const count = Object.keys(fields).length;
    return {
      ok: false,
      fields,
      error: count === 1
        ? Object.values(fields)[0]
        : `${count} details need attention before this request can be sent.`,
    };
  }

  return {
    ok: true,
    value: {
      businessName,
      contactPerson,
      whatsapp: whatsapp!,
      telephone: telephone!,
      email,
      businessType,
      specialRequests: text(input.specialRequests, 1000) || null,
      notes: text(input.notes, 2000) || null,
      lines,
      studioRequirements,
      studioNote: text(input.note, 2000),
      idempotencyKey: /^[A-Za-z0-9_-]{8,80}$/.test(text(input.idempotencyKey, 80))
        ? text(input.idempotencyKey, 80)
        : null,
      consent,
      honeypotTripped: Boolean(honeypot),
    },
  };
};

/**
 * A public id for a request: opaque, unguessable, and never a sequence.
 *
 * `SYSTEM_ARCHITECTURE.md` §9: sequential ids must never be exposed, because they
 * let anyone count how much business exists. 12 bytes of randomness, hyphenated into
 * three readable groups.
 */
export const newPublicId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `br-${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}`;
};
