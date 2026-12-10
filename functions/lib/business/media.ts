/**
 * Phase 7 — product media upload.
 *
 * The brief's requirement is precise and is the whole reason this file exists:
 *
 * > Validate file types, size and other required constraints. **Do not trust
 * > filename extensions alone.**
 *
 * An extension is a claim made by the uploader. A browser sends a `Content-Type` that
 * is also a claim. Only the bytes are evidence, so this module sniffs the **magic
 * number** — the first few bytes of the file — and decides from that. A file called
 * `product.png` whose bytes begin `%PDF` is a PDF, and is refused.
 *
 * Why this matters beyond tidiness: R2 serves an object back with the content type it
 * was stored with. If a stored type came from the uploader's claim, an uploaded
 * document could be served from the media path with `image/png` while being something
 * else entirely. Sniffing closes that.
 */

/** What a sniffed file turned out to be. */
export interface SniffResult {
  mime: string | null;
  /** The format we would store it as, or null when it is not an accepted image. */
  mimeOut: string | null;
  width: number | null;
  height: number | null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const GIF_SIGNATURE = [0x47, 0x49, 0x46, 0x38];
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46]; // "RIFF"
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50]; // "WEBP" at offset 8
const AVIF_FTYP = [0x66, 0x74, 0x79, 0x70]; // "ftyp" at offset 4

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean => {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
};

/** PNG's dimensions live in the IHDR chunk, which is always first. */
const pngSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

/**
 * GIF dimensions are two little-endian uint16s at offset 6.
 *
 * GIF is accepted for upload but **not** offered as a product image format in the
 * editor: an animated GIF on a product card is a distraction, and the brief asks for a
 * professional administration surface. It is accepted here because a supplier may send
 * one and refusing it outright would send staff back to email.
 */
const gifSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (bytes.length < 10) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
};

/** JPEG dimensions require walking the segment list to the SOF marker. */
const jpegSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1];
    // SOF0..SOF15, excluding the non-frame markers DHT (c4), JPG (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
};

/**
 * WebP dimensions, from the VP8/VP8L/VP8X variant headers.
 *
 * The `RIFF....WEBP` container has three internal layouts and each stores its size
 * differently. Getting this wrong does not corrupt anything — it just means the
 * product page cannot reserve space and the image jumps as it loads — so an unknown
 * variant returns null rather than a guess.
 */
const webpSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (bytes.length < 30) return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (chunk === 'VP8 ') {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return { width, height };
  }
  return null;
};

/**
 * Identify a file from its bytes.
 *
 * Returns `mimeOut: null` when the bytes are not an accepted image. The caller refuses
 * those with a 415 and a sentence naming what is accepted — never a bare "invalid file",
 * which leaves the person guessing.
 */
export const sniffImage = (bytes: Uint8Array): SniffResult => {
  if (startsWith(bytes, PNG_SIGNATURE)) {
    const size = pngSize(bytes);
    return { mime: 'image/png', mimeOut: 'image/png', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (startsWith(bytes, JPEG_SIGNATURE)) {
    const size = jpegSize(bytes);
    return { mime: 'image/jpeg', mimeOut: 'image/jpeg', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (startsWith(bytes, GIF_SIGNATURE)) {
    const size = gifSize(bytes);
    return { mime: 'image/gif', mimeOut: 'image/gif', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (startsWith(bytes, RIFF_SIGNATURE) && startsWith(bytes, WEBP_SIGNATURE, 8)) {
    const size = webpSize(bytes);
    return { mime: 'image/webp', mimeOut: 'image/webp', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (startsWith(bytes, AVIF_FTYP, 4)) {
    // The brand follows `ftyp`. `avif`/`avis` are AVIF; `heic`/`mif1` are HEIF, which
    // browsers do not all render — accepted as AVIF only when the brand says so.
    const brand = bytes.length >= 12
      ? String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
      : '';
    if (brand === 'avif' || brand === 'avis') {
      return { mime: 'image/avif', mimeOut: 'image/avif', width: null, height: null };
    }
    return { mime: 'image/heif', mimeOut: null, width: null, height: null };
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) {
    // "%PDF" — the case the brief's warning is really about: a document renamed.
    return { mime: 'application/pdf', mimeOut: null, width: null, height: null };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    // "PK.." — a zip, or any Office file, which is a zip.
    return { mime: 'application/zip', mimeOut: null, width: null, height: null };
  }
  if (startsWith(bytes, [0x3c, 0x21, 0x44, 0x4f, 0x43]) || startsWith(bytes, [0x3c, 0x68, 0x74, 0x6d])) {
    // "<!DOC" / "<htm" — HTML. Worth naming explicitly, because an SVG-like upload
    // that is really HTML is a stored-XSS attempt against the admin origin.
    return { mime: 'text/html', mimeOut: null, width: null, height: null };
  }
  if (startsWith(bytes, [0x3c, 0x3f, 0x78, 0x6d]) || startsWith(bytes, [0x3c, 0x73, 0x76, 0x67])) {
    return { mime: 'image/svg+xml', mimeOut: null, width: null, height: null };
  }
  return { mime: null, mimeOut: null, width: null, height: null };
};

/** Formats the product editor offers. SVG is deliberately absent — see below. */
export const ACCEPTED_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'] as const;

/**
 * SVG is refused on purpose.
 *
 * An SVG is a document that can carry `<script>`, `<foreignObject>` and external
 * references. Serving one from same-origin `img` is mostly safe in modern browsers, but
 * "mostly" is not a standard to enforce a security boundary on: the same file is also
 * fetched directly by a person copying the URL. Rather than carry a sanitiser for a
 * format no product photograph needs, the upload path refuses it and says why.
 */
export const SVG_REFUSAL =
  'SVG images are not accepted. They can contain scripts, and a product photograph does not need to. Export a PNG, JPEG, WebP or AVIF instead.';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** The label a person recognises, for an error message. */
export const describeMime = (mime: string | null): string => {
  if (!mime) return 'a file this system does not recognise';
  const names: Record<string, string> = {
    'application/pdf': 'a PDF',
    'application/zip': 'a ZIP or Office document',
    'text/html': 'a web page',
    'image/svg+xml': 'an SVG',
    'image/heif': 'a HEIF image',
  };
  return names[mime] || mime;
};

/**
 * A storage key that cannot escape its prefix.
 *
 * Built from a random id and the sniffed extension — never from the uploaded filename.
 * A filename is attacker-controlled: `../../vault/secret.pdf` is a legal filename, and
 * an R2 key built by concatenation would honour the traversal. The original name is
 * recorded in the database for a human to read, and never used to build a path.
 */
export const mediaKey = (options: {
  ownerType: string;
  ownerId: string;
  id: string;
  mimeOut: string;
}): string => {
  const ext = options.mimeOut === 'image/jpeg' ? 'jpg' : options.mimeOut.split('/')[1];
  const safeOwner = options.ownerId.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
  const safeType = options.ownerType.replace(/[^a-z]/g, '').slice(0, 20);
  return `business-media/${safeType}/${safeOwner}/${options.id}.${ext}`;
};

/** SHA-256 of the bytes, so a stored file can be proven to be the one validated. */
export const checksumHex = async (bytes: Uint8Array): Promise<string> => {
  // A fresh copy, so the BufferSource is unambiguously ArrayBuffer-backed. Passing the
  // view directly widens to ArrayBufferLike, which TS 5.7 rejects.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
};
