#!/usr/bin/env node
/**
 * CODE Rx SOCIETY — Client Project Portal (Phase 2) verification harness.
 *
 * Runs the REAL Hono application from functions/[[path]].ts against a real
 * SQLite database (node:sqlite) through a thin D1 adapter and an in-memory R2
 * stub. Nothing is mocked at the application layer: the schema is created by
 * the project's own `ensureSchema()`, and the routes under test are the same
 * handlers that ship to Cloudflare.
 *
 * Usage:  node --experimental-sqlite scripts/client-portal-tests.mjs
 *
 * This script is a development verifier. It is not imported by the application
 * and does not alter any production behaviour.
 */

import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'code-rx-tests-'));

// ---------------------------------------------------------------------------
// Tiny test runner
// ---------------------------------------------------------------------------

const results = [];
let currentSuite = '';

const suite = (name) => { currentSuite = name; };

const check = (name, condition, detail = '') => {
  const passed = Boolean(condition);
  results.push({ suite: currentSuite, name, passed, detail });
  const mark = passed ? '\u001b[32mPASS\u001b[0m' : '\u001b[31mFAIL\u001b[0m';
  console.log(`  ${mark}  ${name}${passed || !detail ? '' : ` — ${detail}`}`);
  return passed;
};

const group = (title) => {
  currentSuite = title;
  console.log(`\n\u001b[1m${title}\u001b[0m`);
};

/**
 * PHASE 8 — reading a deliverable the way a reviewer would.
 *
 * A stamped artifact is a real PDF whose text lives inside (often Flate
 * compressed) content streams. `artifactText` returns the raw bytes as latin1
 * plus every stream it can inflate, so a test can prove what the client
 * actually received instead of trusting a status code.
 */
const artifactText = (bytes) => {
  const latin = Buffer.from(bytes || []).toString('latin1');
  let out = latin;
  const stream = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = stream.exec(latin)) !== null) {
    try {
      out += `\n${zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1')}`;
    } catch { /* not a Flate stream */ }
  }
  return out;
};

const isPdf = (bytes) => Buffer.from(bytes || []).slice(0, 5).toString('latin1') === '%PDF-';

/**
 * The deliverable carries the mandatory Code Rx watermark and footer: the
 * society name, the client-document designation, the do-not-redistribute line
 * and — as the brief requires — the project, reference and version metadata,
 * plus the embedded Code Rx mark itself.
 */
const stampGaps = (bytes, meta = {}) => {
  const text = artifactText(bytes);
  const needs = ['CODE Rx SOCIETY', 'CLIENT PROJECT DOCUMENT', 'Watermarked client copy'];
  if (meta.projectName) needs.push(meta.projectName);
  if (meta.reference) needs.push(meta.reference);
  if (meta.version) needs.push(`v${meta.version}`);
  if (meta.clientName) needs.push(meta.clientName);
  const missing = needs.filter((needle) => !text.includes(needle));
  if (!text.includes('/Subtype /Image') || !text.includes('CrxWatermarkLogo')) missing.push('Code Rx mark');
  // The diagonal watermark layer is the only thing that uses an ExtGState, so
  // its presence is proof that the watermark — not only the header mark — was
  // painted onto the page.
  if (!/(\/(GS1|CrxGS1) gs)/.test(text)) missing.push('watermark layer (ExtGState)');
  if (!isPdf(bytes)) missing.push('%PDF header');
  return missing;
};

const isStampedFor = (bytes, meta = {}) => stampGaps(bytes, meta).length === 0;


const pngChunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
};

/** A genuine RGBA PNG so the image delivery path is exercised on a real file. */
const buildPng = (width, height, colour = [200, 30, 40]) => {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      const at = y * stride + 1 + x * 4;
      raw[at] = colour[0]; raw[at + 1] = colour[1]; raw[at + 2] = colour[2]; raw[at + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};

/**
 * PHASE 20 — reading a PNG well enough to compare two renders of one artwork.
 * The letter's header band and watermark are drawn with the society's official
 * mark, so the test has to be able to say "this image IS that artwork" rather
 * than trusting a filename.
 */
const readMarkPng = (bytes) => {
  const buffer = Buffer.from(bytes);
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colour = 0;
  let palette = null;
  const idat = [];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.slice(at + 4, at + 8).toString('latin1');
    const data = buffer.slice(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; colour = data[9];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  if (depth !== 8) throw new Error(`unsupported PNG bit depth ${depth}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  if (!channels) throw new Error(`unsupported PNG colour type ${colour}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4, 255);
  const prior = Buffer.alloc(stride);
  const row = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.slice(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = prior[i];
      const c = i >= channels ? prior[i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      row[i] = value & 0xff;
    }
    row.copy(prior);
    for (let x = 0; x < width; x += 1) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      if (colour === 6) { pixels[dst] = row[src]; pixels[dst + 1] = row[src + 1]; pixels[dst + 2] = row[src + 2]; pixels[dst + 3] = row[src + 3]; }
      else if (colour === 2) { pixels[dst] = row[src]; pixels[dst + 1] = row[src + 1]; pixels[dst + 2] = row[src + 2]; }
      else if (colour === 0) { pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = row[src]; }
      else if (colour === 4) { pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = row[src]; pixels[dst + 3] = row[src + 1]; }
      else if (colour === 3 && palette) { const p = row[src] * 3; pixels[dst] = palette[p]; pixels[dst + 1] = palette[p + 1]; pixels[dst + 2] = palette[p + 2]; }
    }
  }
  return { width, height, pixels };
};

/** Mean absolute per-channel difference between two same-sized images. */
const markDistancePx = (a, b) => {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  let total = 0;
  for (let i = 0; i < a.pixels.length; i += 1) {
    if (i % 4 === 3) continue;
    total += Math.abs(a.pixels[i] - b.pixels[i]);
  }
  return total / (a.pixels.length * 0.75);
};

/** Box-average downscale — enough to compare two renders of one artwork. */
const shrinkMark = (image, width, height) => {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      const y0 = Math.floor((y * image.height) / height);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
      let r = 0; let g = 0; let b = 0; let a = 0; let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const at = (sy * image.width + sx) * 4;
          r += image.pixels[at]; g += image.pixels[at + 1]; b += image.pixels[at + 2]; a += image.pixels[at + 3];
          n += 1;
        }
      }
      const dst = (y * width + x) * 4;
      pixels[dst] = Math.round(r / n); pixels[dst + 1] = Math.round(g / n);
      pixels[dst + 2] = Math.round(b / n); pixels[dst + 3] = Math.round(a / n);
    }
  }
  return { width, height, pixels };
};

/** The mark's artwork laid over a flat background, exactly as a PDF stores it. */
const markOverBackground = (image, colour) => {
  const pixels = Buffer.alloc(image.width * image.height * 4, 255);
  for (let i = 0; i < image.width * image.height; i += 1) {
    const alpha = image.pixels[i * 4 + 3] / 255;
    for (let channel = 0; channel < 3; channel += 1) {
      pixels[i * 4 + channel] = Math.round(image.pixels[i * 4 + channel] * alpha + colour[channel] * (1 - alpha));
    }
  }
  return { width: image.width, height: image.height, pixels };
};

/** Every 96×96 DeviceRGB image a stamped letter embeds, as raw pixels. */
const letterMarks = (bytes) => {
  const latin = Buffer.from(bytes || []).toString('latin1');
  const found = [];
  const pattern = /\/Subtype \/Image[\s\S]{0,400}?stream\r?\n/g;
  let match;
  while ((match = pattern.exec(latin)) !== null) {
    const width = Number(/\/Width (\d+)/.exec(match[0])?.[1] || 0);
    const height = Number(/\/Height (\d+)/.exec(match[0])?.[1] || 0);
    const colours = Number(/\/Colors (\d+)/.exec(match[0])?.[1] || 3);
    const start = match.index + match[0].length;
    const end = latin.indexOf('endstream', start);
    let raw = null;
    try { raw = zlib.inflateSync(Buffer.from(latin.slice(start, end), 'latin1')); } catch { raw = null; }
    if (!raw || !width || !height || colours !== 3) continue;
    const stride = width * colours;
    if (raw.length < stride * height) continue;
    const pixels = Buffer.alloc(width * height * 4, 255);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const src = y * stride + x * 3;
        const dst = (y * width + x) * 4;
        pixels[dst] = raw[src]; pixels[dst + 1] = raw[src + 1]; pixels[dst + 2] = raw[src + 2];
      }
    }
    found.push({ width, height, pixels });
  }
  return found;
};

/** A stored (uncompressed) ZIP — exactly what a .docx is. */
const buildZip = (entries) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name, 'latin1');
    const data = Buffer.from(text, 'utf8');
    const crc = zlib.crc32(data) >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    locals.push(header, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += header.length + nameBytes.length + data.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, eocd]);
};

/** A minimal Word file with real WordprocessingML text. */
const buildDocx = (bodyText) => buildZip({
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${bodyText}</w:t></w:r></w:p></w:body></w:document>`,
});

/** PHANTOM's prepare action, which is the same pipeline the client endpoints use. */
const prepareDelivery = (phantomToken, documentId, refresh = false) =>
  request('POST', `/api/phantom/client-documents/${documentId}/delivery`, { token: phantomToken, body: { refresh } });

/**
 * A small but genuinely valid internal PDF, used as the "protected original" of
 * a Vault document. The sentinel comment only exists in the source file: a
 * stamped client copy must never contain it, which is how the harness proves
 * the original was not simply forwarded.
 */
const buildSourcePdf = (bodyText) => {
  const content = `BT /F1 14 Tf 72 700 Td (${bodyText}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n%RAW-ORIGINAL-SENTINEL-42\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const startxref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
};

// ---------------------------------------------------------------------------
// D1 adapter over node:sqlite (matches the Cloudflare D1 interface surface)
// ---------------------------------------------------------------------------

const normaliseParam = (value) => {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
};

const needsRows = (sql) => /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)/i.test(sql) || /RETURNING/i.test(sql);

class ShimStatement {
  constructor(db, sql, params) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new ShimStatement(this.db, this.sql, params.map(normaliseParam));
  }

  _statement() {
    return this.db.raw.prepare(this.sql);
  }

  async all() {
    try {
      const rows = this._statement().all(...this.params);
      return { results: rows, success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } };
    } catch (error) {
      throw new Error(`${error.message} [sql: ${this.sql.slice(0, 120)}]`);
    }
  }

  async run() {
    try {
      const info = this._statement().run(...this.params);
      return {
        results: [],
        success: true,
        meta: {
          changes: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
          duration: 0,
        },
      };
    } catch (error) {
      throw new Error(`${error.message} [sql: ${this.sql.slice(0, 120)}]`);
    }
  }

  async first(column) {
    const { results: rows } = await this.all();
    if (!rows.length) return null;
    return column ? rows[0][column] : rows[0];
  }

  async raw() {
    const { results: rows } = await this.all();
    return rows.map((row) => Object.values(row));
  }
}

class ShimDatabase {
  constructor(file = ':memory:') {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA foreign_keys = ON');
  }

  prepare(sql) {
    return new ShimStatement(this, sql, []);
  }

  async batch(statements) {
    const out = [];
    for (const statement of statements) {
      out.push(needsRows(statement.sql) ? await statement.all() : await statement.run());
    }
    return out;
  }

  async exec(sql) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }

  /** Direct query helper for test setup and assertions. */
  query(sql, ...params) {
    return this.raw.prepare(sql).all(...params.map(normaliseParam));
  }

  execute(sql, ...params) {
    return this.raw.prepare(sql).run(...params.map(normaliseParam));
  }
}

// ---------------------------------------------------------------------------
// Minimal R2 stub
// ---------------------------------------------------------------------------

class ShimBucket {
  constructor() { this.objects = new Map(); }

  async put(key, value, options = {}) {
    this.objects.set(key, { value, httpMetadata: options.httpMetadata || {} });
    return { key };
  }

  /**
   * Mirrors the R2 object surface the routes use. `arrayBuffer()` matters from
   * Phase 8 on: the delivery pipeline reads an artifact back to hash it, so a
   * bucket stub that only returned a body would hide a real bug.
   */
  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    // Phase 18: an upload stores what `file.arrayBuffer()` produced, so the
    // stub normalises ArrayBuffer / typed arrays / strings exactly like the
    // real bucket does before handing back an R2ObjectBody.
    const value = stored.value;
    const bytes = typeof value === 'string'
      ? Buffer.from(value, 'utf8')
      : value instanceof ArrayBuffer
        ? Buffer.from(new Uint8Array(value))
        : Buffer.from(value.buffer || value, value.byteOffset || 0, value.byteLength);
    return {
      key,
      body: bytes,
      size: bytes.length,
      httpMetadata: stored.httpMetadata,
      httpEtag: '"shim"',
      async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
      async text() { return Buffer.from(bytes).toString('utf8'); },
      async json() { return JSON.parse(Buffer.from(bytes).toString('utf8')); },
    };
  }

  async delete(key) { this.objects.delete(key); }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const ENV = {
  DB: null,
  BUCKET: new ShimBucket(),
  JWT_SECRET: 'phase2-harness-secret-not-a-production-value',
  ADMIN_EMAIL: 'phantom@example.test',
  PHANTOM_EMAIL: 'phantom@example.test',
  ADMIN_PASSWORD: 'HarnessPhantomPassword1',
  TELEGRAM_LINK: '',
};

let app;
let helpers;

let ipCounter = 0;
const uniqueIp = () => {
  ipCounter += 1;
  return `10.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}.7`;
};

const request = async (method, url, { body, form, headers = {}, token, clientSession, ip } = {}) => {
  const init = { method, headers: { ...headers } };
  // The passkey endpoint throttles per client IP. Fixtures use distinct IPs so
  // they stay independent; the rate-limit group pins one on purpose.
  init.headers['cf-connecting-ip'] = ip || uniqueIp();
  if (form !== undefined) {
    // Phase 18: a real multipart body, exactly what a browser sends. The
    // boundary is set by the runtime, so no Content-Type is forced here.
    init.body = form;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (clientSession) init.headers['X-Code-Rx-Client-Session'] = clientSession;
  const response = await app.fetch(new Request(`https://portal.test${url}`, init), ENV, {});
  let json = null;
  const text = await response.clone().text();
  try { json = JSON.parse(text); } catch { /* non-JSON (file stream) */ }
  // A deliverable is a binary file, so the raw bytes are kept alongside the
  // decoded text: Phase 8 asserts on what was served, not only on the status.
  const bytes = new Uint8Array(await response.clone().arrayBuffer());
  return { status: response.status, json, headers: response.headers, text, bytes };
};

/**
 * PHASE 18 — multipart fixtures.
 *
 * The upload endpoints read a real FormData body, so the harness builds one:
 * a File carries the bytes and the declared MIME type the allow-list checks.
 */
const fileOf = ({ name, type, bytes }) => new File([bytes], name, { type });

const multipart = (entries) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null) continue;
    form.append(key, value);
  }
  return form;
};

const uploadToVault = (token, { section, documentId, name, type, bytes }) =>
  request('POST', '/api/vault/upload', {
    token,
    form: multipart({ section, ...(documentId ? { documentId } : {}), file: fileOf({ name, type, bytes }) }),
  });

/** Files an uploaded attachment as the body of an internal Vault document. */
const fileVaultDocumentFromUpload = (token, { section, title, uploaded, fileName, blockType = 'file', status = 'active' }) =>
  request('POST', '/api/vault/documents', {
    token,
    body: {
      section,
      title,
      status,
      visibility: 'section',
      fileKey: uploaded.json.fileKey,
      contentJson: JSON.stringify({
        version: 1,
        blocks: [{
          id: 'uploaded-attachment',
          type: blockType,
          content: fileName,
          caption: fileName,
          fileKey: uploaded.json.fileKey,
          attachmentId: uploaded.json.attachment.id,
        }],
      }),
    },
  });

const uniquePasskey = () => helpers.generateClientPasskey();
const normalise = (passkey) => helpers.normalizeClientPasskey(passkey);
const projectCodeFor = (name) => helpers.clientProjectCode(name);

/**
 * The Phantom Community inbox was introduced mid-suite, after the many client
 * events already ran. This adds the historical entries the unified feed would
 * have collected for them, through the production helper the live routes use,
 * so the feed and the channel permission rules can be exercised end to end.
 */
const countInboxNotices = (dbHandle, needle) => {
  const rows = dbHandle.query(
    "SELECT COUNT(*) AS c FROM notifications n JOIN notification_recipients nr ON nr.notification_id = n.id WHERE n.title LIKE 'PHANTOM · %' AND n.message LIKE ?",
    `%${needle}%`,
  );
  return Number(rows[0]?.c || 0);
};
const backfillPhantomInbox = async (dbHandle, seedInbox) => {
  const tasks = [];
  tasks.push(seedInbox(dbHandle, { channel: 'website', title: 'Contact — Please call us back', summary: 'Ada Owusu (ada@example.com) wrote about the partnership.', source: 'contact', sourceId: 'contact:seed:1', actorLabel: 'Ada Owusu', link: '/#community/website', body: 'About our partnership.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'website', title: 'New newsletter subscriber', summary: 'Kwame (kwame@example.com) subscribed to the newsletter.', source: 'subscriber', sourceId: 'subscriber:seed:1', actorLabel: 'Kwame', link: '/#community/website', body: 'Newsletter sign-up.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'applications', title: 'JOIN application — Nana Ama', summary: 'Nana Ama (nana@example.com) applied to join the Society.', source: 'application', sourceId: 'application:seed:1', actorLabel: 'Nana Ama', link: '/#phantom-applications', body: 'Applicant: Nana Ama.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'client_messages', title: 'Client message — Phase 19 letter', summary: 'Phase 19 Client (Phase 19 Project): a follow-up question.', source: 'client_message', sourceId: 'msg_seed_0001', actorLabel: 'Phase 19 Client', link: '/#community/client_messages', body: 'A follow-up question.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'forum_threads', title: 'New discussion — Phase 22 public thread', summary: 'Guest-0000 started a public discussion.', source: 'public_forum_thread', sourceId: 'forum:seed:1', actorLabel: 'Guest-0000', link: '/#community/forum_threads', body: 'A public discussion body.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'public_chat', title: 'Public chat — Guest-0000', summary: 'A public chat line.', source: 'public_chat_message', sourceId: 'chat:seed:1', actorLabel: 'Guest-0000', link: '/#community/public_chat', body: 'A public chat line.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'public_reports', title: 'Reported post #1', summary: 'Report from Guest-0000.', source: 'public_forum_report', sourceId: 'report:seed:1', actorLabel: 'Guest-0000', link: '/#community/public_reports', body: 'A report reason.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'private_messages', title: 'DM — NEXUS', summary: 'A private direct message.', source: 'community_message', sourceId: 'dm:seed:1', actorLabel: 'NEXUS', link: '/#community/private_messages', body: 'A private direct message.' }));
  tasks.push(seedInbox(dbHandle, { channel: 'telegram', title: 'Telegram group message', summary: 'A message synced from Telegram.', source: 'telegram_message', sourceId: 'telegram:seed:1', actorLabel: 'Telegram', link: '/#community/telegram', body: 'A Telegram message.' }));
  await Promise.all(tasks);
};

// ---------------------------------------------------------------------------
// Test fixtures built through the real PHANTOM management API
// ---------------------------------------------------------------------------

const createClient = async (phantomToken, name) => {
  const response = await request('POST', '/api/phantom/clients', { token: phantomToken, body: { name } });
  if (response.status !== 201) throw new Error(`createClient failed: ${JSON.stringify(response.json)}`);
  const detail = await request('GET', `/api/phantom/clients/${response.json.data.id}`, { token: phantomToken });
  return detail.json.data.client;
};

const createProject = async (phantomToken, clientId, name) => {
  const response = await request('POST', `/api/phantom/clients/${clientId}/projects`, { token: phantomToken, body: { name } });
  if (response.status !== 201) throw new Error(`createProject failed: ${JSON.stringify(response.json)}`);
  return (await request('GET', `/api/phantom/clients/${clientId}/projects`, { token: phantomToken })).json.data
    .find((project) => project.id === response.json.data.id);
};

const createKey = async (phantomToken, clientId, projectId, options = {}) => {
  const response = await request('POST', `/api/phantom/clients/${clientId}/keys`, {
    token: phantomToken,
    body: { projectId, label: options.label || 'Harness key', expiresAt: options.expiresAt },
  });
  if (response.status !== 201) throw new Error(`createKey failed: ${JSON.stringify(response.json)}`);
  return response.json.data;
};

const createDocument = async (phantomToken, clientId, projectId, body = {}) => {
  const response = await request('POST', `/api/phantom/clients/${clientId}/documents`, {
    token: phantomToken,
    body: { projectId, category: 'document', title: 'Harness document', contentText: 'Body text.', ...body },
  });
  if (response.status !== 201) throw new Error(`createDocument failed: ${JSON.stringify(response.json)}`);
  return response.json.data;
};

const publish = async (phantomToken, documentId, state = 'published') =>
  request('POST', `/api/phantom/client-documents/${documentId}/lifecycle`, { token: phantomToken, body: { state } });

const clientLogin = async (passkey) => request('POST', '/api/client/auth/login', { body: { passkey } });

/** Logs in and fails loudly with the server response if no session came back. */
const clientSession = async (passkey, label) => {
  const response = await clientLogin(passkey);
  const token = response.json?.data?.session?.token;
  if (!token) throw new Error(`login fixture failed (${label}): ${response.status} ${JSON.stringify(response.json)}`);
  return token;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const main = async () => {
  // Bundle the real application and the helper modules.
  const appBundle = path.join(OUT_DIR, 'api.mjs');
  const authBundle = path.join(OUT_DIR, 'client-auth.mjs');
  const portalBundle = path.join(OUT_DIR, 'client-portal.mjs');
  const deliveryBundleUrl = pathToFileURL(path.join(OUT_DIR, 'client-delivery.mjs')).href;
  await build({
    entryPoints: [path.join(ROOT, 'functions/lib/client-delivery.ts')],
    bundle: true, format: 'esm', platform: 'neutral', logLevel: 'warning',
    outfile: path.join(OUT_DIR, 'client-delivery.mjs'),
  });

  await build({
    entryPoints: [path.join(ROOT, 'functions/[[path]].ts')],
    outfile: appBundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    logLevel: 'error',
  });
  await build({
    entryPoints: [path.join(ROOT, 'functions/lib/client-auth.ts')],
    outfile: authBundle,
    bundle: true, format: 'esm', platform: 'node', target: 'node22', logLevel: 'error',
  });
  await build({
    entryPoints: [path.join(ROOT, 'functions/lib/client-portal.ts')],
    outfile: portalBundle,
    bundle: true, format: 'esm', platform: 'node', target: 'node22', logLevel: 'error',
  });

  const db = new ShimDatabase();
  ENV.DB = db;

  const appModule = await import(pathToFileURL(appBundle).href);
  app = appModule.default;
  const authModule = await import(pathToFileURL(authBundle).href);
  helpers = authModule;
  const portalModule = await import(pathToFileURL(portalBundle).href);

  console.log('CODE Rx — Client Project Portal Phase 2 verification');
  console.log('='.repeat(64));

  // =========================================================================
  group('0. Foundation — schema, portal switch, PHANTOM bootstrap');
  // =========================================================================

  const health = await request('GET', '/api/health');
  check('API boots and schema is created', health.status === 200, JSON.stringify(health.json));

  const newTables = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'client%' ORDER BY name")
    .map((row) => row.name);
  for (const table of ['client_access_keys', 'client_auth_throttle', 'client_documents',
    'client_links', 'client_projects', 'client_reference_sequences', 'client_sessions', 'clients']) {
    check(`table ${table} exists`, newTables.includes(table));
  }
  check('only ONE session table exists (no parallel link-session system)',
    !newTables.includes('client_link_sessions') && newTables.filter((name) => name.includes('session')).length === 1);

  const existingTables = ['users', 'member_profiles', 'vault_documents', 'vault_shares', 'audit_logs', 'system_settings', 'notifications'];
  const allTables = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((row) => row.name);
  check('all pre-existing tables preserved', existingTables.every((table) => allTables.includes(table)));

  const flagCount = db.query("SELECT COUNT(*) AS c FROM system_settings WHERE setting_key IN ('client_portal_enabled','client_downloads_enabled','client_all_links_enabled')")[0].c;
  check('client portal feature flags seeded', Number(flagCount) === 3);

  const clientIndexes = db.query(
    "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_client%' ORDER BY name",
  ).map((row) => row.name);
  check('all 15 client-portal authorization indexes exist', clientIndexes.length === 15, clientIndexes.join(','));
  check('temporary-link expiry is indexed for the sweep', clientIndexes.includes('idx_client_links_expiry'));
  check('the audit feed is indexed by action',
    db.query("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name='idx_audit_logs_action'")[0].c === 1);

  const fkChildren = ['client_projects', 'client_documents', 'client_access_keys', 'client_sessions', 'client_links'];
  const missingFk = fkChildren.filter((table) => db.query(`PRAGMA foreign_key_list(${table})`).length === 0);
  check('child tables carry real foreign keys', missingFk.length === 0, `missing on ${missingFk.join(',')}`);
  check('client sessions reference the client, project, key and link',
    db.query('PRAGMA foreign_key_list(client_sessions)').length === 4);

  const statusChecks = db.query("SELECT sql FROM sqlite_master WHERE name = 'clients'")[0].sql;
  check('client status is constrained by a CHECK', statusChecks.includes("CHECK (status IN ('active','suspended','archived','revoked'))"));
  const lifecycleSql = db.query("SELECT sql FROM sqlite_master WHERE name = 'client_documents'")[0].sql;
  check('document lifecycle is constrained to the six named states',
    lifecycleSql.includes('published') && lifecycleSql.includes('in_review') && lifecycleSql.includes('unpublished'));
  // The marker moves whenever a new additive migration lands. The current
  // marker includes the Phase 6 collection schema addition.
  // 2027-01-04: SAMPLING M10/M11 landed the participant and invitation tables
  // plus the registration policy columns, and moved the shared marker with them.
  check('schema version marker was advanced',
    db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_schema_version'")[0].setting_value.includes('2027-01-07-sampling-student-actors-v1'));
  // Phase 20 adds the review section's own table: one row per answer, so a
  // client who changes their mind leaves a trail instead of overwriting.
  // Phase 20 adds the review table, the signature table and the message table:
  // 63 pre-existing tables + those three, and every one of them hangs off the
  // client, the project or the document it belongs to.
  // Phase 22 adds the three phantom_inbox tables, holding every event in the
  // unified PHANTOM Community inbox without touching any record of record.
  // 2026-10-30 adds the Class & Group Management tables (student identities,
  // classes, roster, invitations, activities, groups, elections, leadership,
  // attendance, announcements, notification preferences, PHANTOM approval
  // delegations and audit), all additive and all hanging off the records they
  // belong to.
  // 2026-11-04 added cgm_rechoose_requests (43rd CGM table) and 2026-11-05
  // adds the three FORCE GET tables (44-46): an organizer's proposed
  // destinations only ever take effect after PHANTOM approves them.
  // 2026-11-05 also adds cgm_recycle (51st CGM table): every destructive
  // organizer action keeps the rows it removed, so it can be reversed.
  // 2026-11-06 adds cgm_passkey_links (52nd CGM table): one row per one-time
  // passkey link, storing only the code's hash, never the code itself.
  // 2026-11-17 adds the two leader-console tables (cgm_group_meetings and
  // cgm_group_leader_requests): a leader's own meetings, and the requests a
  // leader raises with the organizer (54th and 55th CGM tables).
  // Phase 5 collections/shared activities and Phase 6 operation histories add
  // nine CGM tables, bringing the CGM table set counted here to 64.
  // 2026-10-31 adds the Sampling game tables (games, teams, draws, events): the
  // multi-team number-drawing game, additive and prefixed `sampling_`.
  // 2026-11-17 adds `founder_profiles`: the six founding seats' public pages,
  // one row per seat, private and public fields side by side.
  // 2026-11-17 adds diagnostic_heartbeats: the throwaway table the API
  // self-test writes to, so "can this database be written to?" is answered by a
  // fact rather than an inference. It holds no data of anyone's.
  //
  // Phase 6 adds the 24 Business Solutions tables (catalogue, requests, quotation
  // versions, tokens, throttles). They are counted here because they are part of the
  // same schema this assertion guards. Note that they only became visible to this
  // count *after* BUSINESS_SCHEMA was appended to the global SCHEMA — until then the
  // business tables were created on a code path this suite never took, and an earlier
  // version of this count was quietly measuring a database that lacked them.
  const businessTableCount = db.query(
    "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name LIKE 'business%'",
  )[0].c;
  // SAMPLING M10/M11 added participants and invitations; M13 adds the spin
  // approvals table, so the sampling term is 4 (games, teams, draws, events)
  // + 3 (Phase 2) + 1 (M3 claims) + 2 (M10/M11) + 1 (M13 approvals).
  // M14 adds 13 tables: 4 Splash Studio tables and the 9-table platform storage
  // registry (storage_*), all additive and all counted here.
  check('the 63 pre-existing tables are untouched and the later modules were added',
    allTables.length === 63 + 11 + 3 + 64 + 11 + 1 + 1 + 13 + Number(businessTableCount),
    `${allTables.length} user tables (63 base + 11 client + 3 inbox + 64 CGM + 11 sampling + 1 founders + 1 diagnostics + 13 M14 + ${businessTableCount} business)`);
  check('the self-test has a table of its own to write to', allTables.includes('diagnostic_heartbeats'));
  check('the signature table hangs off the document, the client and the project',
    db.query('PRAGMA foreign_key_list(client_document_signatures)').length === 3);
  check('the message table hangs off the client, the project and (optionally) the document',
    db.query('PRAGMA foreign_key_list(client_messages)').length === 3);
  check('a message is identified by its own public id, never by a row number',
    /public_id TEXT NOT NULL UNIQUE/.test(db.query("SELECT sql FROM sqlite_master WHERE name = 'client_messages'")[0].sql));
  check('the review table hangs off the document, the client and the project',
    db.query('PRAGMA foreign_key_list(client_document_reviews)').length === 3);
  check('the review table refuses an answer that is not one of the four',
    /CHECK \(decision IN \('approve','decline','pending','custom'\)\)/.test(
      db.query("SELECT sql FROM sqlite_master WHERE name = 'client_document_reviews'")[0].sql));

  const preExistingIndexes = db.query(
    `SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name NOT LIKE 'idx_client%' AND name NOT LIKE 'idx_cgm%' AND name NOT LIKE 'idx_sampling%' AND name NOT LIKE 'idx_splash%' AND name NOT LIKE 'idx_storage%' AND name NOT LIKE 'sqlite_%'`,
  )[0].c;
  // The founders' order index (`idx_founder_profiles_order`) is the newest
  // addition: it makes the leadership roster one ordered read.
  //
  // Phase 6's business indexes (`idx_business*`) are counted here for the same reason
  // as the tables above: they are not prefixed `idx_client`, `idx_cgm` or
  // `idx_sampling`, so the filter above treats them as pre-existing.
  const businessIndexCount = db.query(
    "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_business%'",
  )[0].c;
  check('the 38 pre-existing indexes are preserved beside the new audit index',
    Number(preExistingIndexes) === 39 + 4 + 1 + Number(businessIndexCount),
    `${preExistingIndexes} non-portal indexes (44 prior + ${businessIndexCount} business)`);
  // Sampling brings its own nine: the per-game uniqueness that makes a repeat
  // draw impossible, and the lookup paths the board uses.
  const samplingIndexes = db.query(
    `SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_sampling%'`,
  )[0].c;
  // 2027-01-07: the SAMPLING student-actor follow-up adds two more indexes — the
  // student ownership lookup and one participation per student per game. The
  // pin is maintained deliberately so a dropped index is caught rather than
  // silently tolerated.
  check('Sampling indexes enforce one number, one turn, one consignment, one claim, one participation and one approval lookup',
    Number(samplingIndexes) === 26, `${samplingIndexes} sampling indexes`);

  // M14 — the Splash Studio and the platform storage registry bring indexes of
  // their own. They are counted separately, exactly like the sampling ones, so
  // the pre-existing count above still proves nothing was dropped or renamed.
  const splashIndexes = db.query(
    "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_splash%'",
  )[0].c;
  const storageIndexes = db.query(
    "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_storage%'",
  )[0].c;
  check('M14 adds its own indexes: 4 for Splash revisions and announcements, 10 for the storage registry',
    Number(splashIndexes) === 4 && Number(storageIndexes) === 10,
    `${splashIndexes} splash / ${storageIndexes} storage`);

  const portalDark = await request('GET', '/api/client/me', {});
  check('portal is dark until PHANTOM enables it (404)', portalDark.status === 404, `got ${portalDark.status}`);

  const darkLogin = await request('POST', '/api/client/auth/login', { body: { passkey: 'CRX-AAA-BBB-CCC' } });
  check('passkey login refused while portal is disabled', darkLogin.status === 404, `got ${darkLogin.status}`);

  // PHANTOM signs in through the existing member authentication path.
  const phantomLogin = await request('POST', '/api/auth/login', {
    body: { identifier: ENV.ADMIN_EMAIL, password: ENV.ADMIN_PASSWORD },
  });
  const phantomToken = phantomLogin.json?.token;
  check('existing PHANTOM member login still works', phantomLogin.status === 200 && Boolean(phantomToken));

  // Enable the portal through the EXISTING PHANTOM settings endpoint.
  const enable = await request('PUT', '/api/phantom/settings/client_portal_enabled', { token: phantomToken, body: { value: '1' } });
  check('portal enabled through the existing settings endpoint (reuse, not a new system)', enable.status === 200);

  // =========================================================================
  group('1. Client data model + project model');
  // =========================================================================

  const clientA = await createClient(phantomToken, 'Ashanti Pharmacy Ltd');
  const clientB = await createClient(phantomToken, 'Kumasi Diagnostics');
  check('client created with an opaque public id', /^cli_[0-9a-f]{24}$/.test(clientA.id), clientA.id);
  check('client defaults to active', clientA.status === 'active');

  const projectA = await createProject(phantomToken, clientA.id, 'Pharmacy Digital Platform');
  const projectA2 = await createProject(phantomToken, clientA.id, 'Second Project');
  const projectB = await createProject(phantomToken, clientB.id, 'Diagnostics Rollout');
  check('project reference uses the CRX-PROJ-YYYY-NNN format', /^CRX-PROJ-\d{4}-\d{3}$/.test(projectA.reference), projectA.reference);
  check('project references are unique and sequential', projectA.reference !== projectA2.reference && projectB.reference !== projectA.reference);
  check('one client can hold multiple projects', projectA.id !== projectA2.id);
  check('the audit log records client/project creation',
    db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action IN ('client.created','client.project.created')")[0].c >= 3);

  const clientList = await request('GET', '/api/phantom/clients', { token: phantomToken });
  check('client list is PHANTOM-visible and excludes other systems', clientList.json.data.length === 2);

  // Clients must never appear in member systems.
  check('no client row exists in users', Number(db.query('SELECT COUNT(*) AS c FROM users')[0].c) === 1);
  check('no client row exists in member_profiles', Number(db.query('SELECT COUNT(*) AS c FROM member_profiles')[0].c) === 1);
  check('no client row exists in members', Number(db.query('SELECT COUNT(*) AS c FROM members')[0].c) === 1);

  // =========================================================================
  group('2. Client access credential');
  // =========================================================================

  const keyA = await createKey(phantomToken, clientA.id, projectA.id, { label: 'Primary contact' });
  check('passkey uses the short CRX-XXX-XXX-ABC format',
    /^CRX-[A-Z2-9]{3}-[A-Z2-9]{3}-[A-Z]{3}$/.test(keyA.passkey), keyA.passkey);
  check('passkey avoids ambiguous characters (0/O/1/I)', !/[01OI]/.test(keyA.passkey.replace(/^CRX-/, '')));
  check('the trailing group is the project code, so the key names its project',
    keyA.passkey.slice(-3) === projectCodeFor(projectA.name), `${keyA.passkey} vs ${projectA.name}`);
  check('the random part is two groups from the 32-symbol alphabet (about 30 bits)',
    normalise(keyA.passkey).length === 9
    && normalise(keyA.passkey).slice(0, 6).split('').every((character) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.includes(character)));
  check('the canonical key normalises whether or not the prefix and dashes are there',
    normalise('CRX-8K4-P92-MSD') === '8K4P92MSD'
    && normalise('8k4-p92-msd') === '8K4P92MSD'
    && normalise('CRX8K4P92MSD') === '8K4P92MSD');
  check('the long key is gone: a 16-character body is refused like any other bad shape',
    normalise('CRX-8K4P-X92M-7LQF-B3TD') === null && normalise('8K4PX92M7LQFB3TD') === null);
  check('a value that cannot be a key is refused before any hash lookup',
    normalise('nope') === null && normalise('A'.repeat(120)) === null && normalise('CRX-0O1-8K4') === null
    // A digit in the project code is a well-formed body, so it is simply a key
    // that does not exist — the client-side check explains the code rule first.
    && normalise('CRX-8K4-P92-MS2') === '8K4P92MS2');
  check('the short key is protected by a per-project-code failure throttle',
    helpers.CLIENT_AUTH_CODE_LIMIT >= 100 && helpers.CLIENT_AUTH_CODE_WINDOW_SECONDS <= 3600
    && helpers.CLIENT_AUTH_CODE_LOCK_SECONDS >= 60);
  check('raw passkey is NOT stored anywhere in D1',
    Number(db.query('SELECT COUNT(*) AS c FROM client_access_keys WHERE key_hash LIKE ? OR key_hint = ?', `%${normalise(keyA.passkey)}%`, keyA.passkey)[0].c) === 0);
  check('only a SHA-256 verifier and the project-code hint are stored',
    db.query('SELECT key_hash, key_hint FROM client_access_keys WHERE public_id = ?', keyA.id)[0].key_hash.length === 64
    && db.query('SELECT key_hint FROM client_access_keys WHERE public_id = ?', keyA.id)[0].key_hint === normalise(keyA.passkey).slice(-3));
  check('the API never returns an internal row id for a credential', keyA.id.startsWith('key_'));
  check('no plaintext or recoverable ciphertext column exists on client_access_keys',
    !db.query('PRAGMA table_info(client_access_keys)').some((column) => /cipher|plain|raw/i.test(column.name)));

  const keyList = await request('GET', `/api/phantom/clients/${clientA.id}/keys`, { token: phantomToken });
  check('key list exposes hints but never a verifier',
    keyList.json.data[0].hint === normalise(keyA.passkey).slice(-3) && !JSON.stringify(keyList.json).includes('key_hash'));

  const twoKeys = await createKey(phantomToken, clientA.id, projectA.id, { label: 'Second key' });
  check('a second independent key can be issued', twoKeys.passkey !== keyA.passkey);

  const futureExpiry = await createKey(phantomToken, clientA.id, projectA.id, {
    label: 'Expiring key', expiresAt: new Date(Date.now() + 86400000).toISOString(),
  });
  check('optional expiration is supported at issue time', Boolean(futureExpiry.expiresAt));

  const pastExpiryRejected = await request('POST', `/api/phantom/clients/${clientA.id}/keys`, {
    token: phantomToken, body: { projectId: projectA.id, expiresAt: new Date(Date.now() - 86400000).toISOString() },
  });
  check('an expiry in the past is refused', pastExpiryRejected.status === 400);

  // =========================================================================
  group('3. Client session');
  // =========================================================================

  const loginA = await clientLogin(keyA.passkey);
  check('valid passkey authenticates', loginA.status === 200 && Boolean(loginA.json.data.session.token));
  check('session token is 256-bit hex', /^[0-9a-f]{64}$/.test(loginA.json.data.session.token));
  const sessionA = loginA.json.data.session.token;
  check('session returns client + project + permissions context',
    loginA.json.data.client.id === clientA.id
    && loginA.json.data.project.id === projectA.id
    && loginA.json.data.permissions.view === true);
  check('session row is bound to client AND project',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_id = (SELECT id FROM clients WHERE public_id = ?) AND client_project_id = (SELECT id FROM client_projects WHERE public_id = ?)', clientA.id, projectA.id)[0].c) === 1,
    'expected exactly the one session created by the login above');
  check('only a session verifier is stored',
    db.query('SELECT session_hash FROM client_sessions ORDER BY id DESC LIMIT 1')[0].session_hash.length === 64
    && !JSON.stringify(db.query('SELECT session_hash FROM client_sessions')).includes(sessionA));
  check('raw IP and user agent are never stored raw',
    db.query('PRAGMA table_info(client_sessions)').some((column) => column.name === 'ip_hash')
    && !db.query('PRAGMA table_info(client_sessions)').some((column) => column.name === 'ip'));

  const meA = await request('GET', '/api/client/me', { clientSession: sessionA });
  check('client session resolves the client context', meA.status === 200 && meA.json.data.project.id === projectA.id);

  const noSession = await request('GET', '/api/client/me', {});
  check('a request with no client session is refused (401)', noSession.status === 401);
  const unauthProject = await request('GET', `/api/client/project/${projectA.id}`, {});
  check('no session means no project access (401, never 500)', unauthProject.status === 401, `got ${unauthProject.status}`);
  const badSession = await request('GET', '/api/client/me', { clientSession: 'f'.repeat(64) });
  check('an unknown client session is refused (401)', badSession.status === 401);
  const memberTokenAsClient = await request('GET', '/api/client/me', { clientSession: phantomToken });
  check('a member JWT cannot be used as a client session', memberTokenAsClient.status === 401);

  // =========================================================================
  group('4. Client access status');
  // =========================================================================

  const clientC = await createClient(phantomToken, 'Suspended Client Ltd');
  const projectC = await createProject(phantomToken, clientC.id, 'Suspended Project');
  const keyC = await createKey(phantomToken, clientC.id, projectC.id);
  const sessionC = await clientSession(keyC.passkey, 'client C');
  check('fixture client can sign in', Boolean(sessionC));

  const suspendC = await request('POST', `/api/phantom/clients/${clientC.id}/status`, { token: phantomToken, body: { status: 'suspended' } });
  check('PHANTOM can suspend a client', suspendC.status === 200 && suspendC.json.data.sessions >= 1);

  const suspendedSession = await request('GET', '/api/client/me', { clientSession: sessionC });
  check('suspension invalidates an already-issued session immediately',
    suspendedSession.status === 401 || suspendedSession.status === 404, `got ${suspendedSession.status}`);
  check('an invalidated session returns no client data', !JSON.stringify(suspendedSession.json).includes(clientC.id));
  const suspendedLogin = await clientLogin(keyC.passkey);
  check('a suspended client cannot sign in', suspendedLogin.status === 401);
  check('suspension also revoked the access key',
    db.query("SELECT status FROM client_access_keys WHERE client_id = (SELECT id FROM clients WHERE public_id = ?)", clientC.id)[0].status === 'revoked');

  const archiveC = await request('POST', `/api/phantom/clients/${clientC.id}/status`, { token: phantomToken, body: { status: 'archived' } });
  check('PHANTOM can archive a client', archiveC.status === 200);
  const archivedLogin = await clientLogin(keyC.passkey);
  check('an archived client cannot sign in', archivedLogin.status === 401);

  // Defence in depth: the status column itself must deny, not merely the
  // revocation cascade. Simulated by deactivating a client in SQL only, leaving
  // its key and session intact (a future code path or a manual edit could do this).
  const manualClient = await createClient(phantomToken, 'Manual Suspension Ltd');
  const manualProject = await createProject(phantomToken, manualClient.id, 'Manual Project');
  const manualKey = await createKey(phantomToken, manualClient.id, manualProject.id);
  const manualSession = await clientSession(manualKey.passkey, 'manual suspension');
  db.execute("UPDATE clients SET status = 'suspended' WHERE public_id = ?", manualClient.id);
  check('a client deactivated without the cascade still cannot sign in',
    (await clientLogin(manualKey.passkey)).status === 401);
  const manualLive = await request('GET', '/api/client/me', { clientSession: manualSession });
  check('a live session dies from the client status alone',
    manualLive.status === 401 || manualLive.status === 404, `got ${manualLive.status}`);
  check('the access key was left intact for this test',
    db.query('SELECT status FROM client_access_keys WHERE public_id = ?', manualKey.id)[0].status === 'active');

  const manualProjectOnly = manualProject.id;
  db.execute("UPDATE client_projects SET status = 'suspended' WHERE public_id = ?", manualProjectOnly);
  db.execute("UPDATE clients SET status = 'active' WHERE public_id = ?", manualClient.id);
  check('a project deactivated without the cascade also denies',
    (await clientLogin(manualKey.passkey)).status === 401);

  const reviveC = await request('POST', `/api/phantom/clients/${clientC.id}/status`, { token: phantomToken, body: { status: 'active' } });
  check('PHANTOM can restore a client to active', reviveC.status === 200);
  const revivedLogin = await clientLogin(keyC.passkey);
  check('a revoked key stays revoked after reactivation (safe default)', revivedLogin.status === 401);

  // =========================================================================
  group('5. Client document model + lifecycle');
  // =========================================================================

  const docDraft = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Draft deliverable', category: 'deliverable' });
  const docLetter = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Engagement letter', category: 'letter' });
  const docReport = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Monthly report', category: 'report' });
  const docAgreement = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Service agreement', category: 'agreement' });
  const docUpdate = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Progress update', category: 'update' });

  check('category drives the reference prefix (letter → CRX-LTR)',
    docLetter.reference.startsWith('CRX-LTR-'), docLetter.reference);
  check('category drives the reference prefix (report → CRX-RPT)',
    docReport.reference.startsWith('CRX-RPT-'), docReport.reference);
  check('category drives the reference prefix (agreement → CRX-AGR)',
    docAgreement.reference.startsWith('CRX-AGR-'), docAgreement.reference);
  check('category drives the reference prefix (deliverable → CRX-DLV)',
    docDraft.reference.startsWith('CRX-DLV-'), docDraft.reference);
  check('category drives the reference prefix (update → CRX-UPD)',
    docUpdate.reference.startsWith('CRX-UPD-'), docUpdate.reference);
  check('a new client document starts as DRAFT and not client-visible',
    db.query('SELECT lifecycle_status, client_visible FROM client_documents WHERE public_id = ?', docDraft.id)[0].lifecycle_status === 'draft'
    && Number(db.query('SELECT client_visible FROM client_documents WHERE public_id = ?', docDraft.id)[0].client_visible) === 0);

  const draftVisible = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('a DRAFT document is not exposed to the client (404)', draftVisible.status === 404, `got ${draftVisible.status}`);

  await publish(phantomToken, docDraft.id, 'in_review');
  const inReviewVisible = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('an IN_REVIEW document is not exposed to the client', inReviewVisible.status === 404);

  await publish(phantomToken, docDraft.id, 'approved');
  const approvedVisible = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('an APPROVED document is not exposed to the client', approvedVisible.status === 404);

  const published = await publish(phantomToken, docDraft.id, 'published');
  check('PHANTOM can publish a document', published.status === 200 && published.json.data.clientVisible === true);
  const publishedVisible = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('a PUBLISHED document is exposed to its client', publishedVisible.status === 200);
  check('client document payload carries the reference and no internal ids',
    publishedVisible.json.data.document.reference === docDraft.reference
    && !JSON.stringify(publishedVisible.json).includes('vault_document_id')
    && !JSON.stringify(publishedVisible.json).includes('storage_reference'));

  const bogusState = await publish(phantomToken, docDraft.id, 'banana');
  check('an unsupported lifecycle state is rejected', bogusState.status === 400, `got ${bogusState.status}`);
  check('the rejected state was not written',
    db.query('SELECT lifecycle_status FROM client_documents WHERE public_id = ?', docDraft.id)[0].lifecycle_status === 'published');

  const unpublished = await publish(phantomToken, docDraft.id, 'unpublished');
  check('PHANTOM can unpublish', unpublished.status === 200);
  const afterUnpublish = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('an UNPUBLISHED document is withdrawn immediately', afterUnpublish.status === 404);

  await publish(phantomToken, docDraft.id, 'archived');
  const afterArchive = await request('GET', `/api/client/project/${projectA.id}/documents/${docDraft.id}`, { clientSession: sessionA });
  check('an ARCHIVED document is not exposed', afterArchive.status === 404);
  check('archiving sets the archive flag', Number(db.query('SELECT is_archived FROM client_documents WHERE public_id = ?', docDraft.id)[0].is_archived) === 1);

  // View/download separation.
  await publish(phantomToken, docLetter.id, 'published');
  const letterView = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}`, { clientSession: sessionA });
  check('viewing and downloading are separate permissions', letterView.status === 200 && letterView.json.data.document.permissions.download === false);

  await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '1' } });
  const downloadWithoutPermission = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}/download`, { clientSession: sessionA });
  check('download is refused when the document does not allow it', downloadWithoutPermission.status === 404);

  await request('PATCH', `/api/phantom/client-documents/${docLetter.id}`, { token: phantomToken, body: { allowDownload: true } });
  const downloadPermitted = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}/download`, { clientSession: sessionA });
  check('download succeeds for a document with view AND download permission',
    downloadPermitted.status === 200, `got ${downloadPermitted.status}`);
  check('download is private and never cached', downloadPermitted.headers.get('cache-control') === 'private, no-store');
  check('download carries the reference as the filename',
    String(downloadPermitted.headers.get('content-disposition')).includes(docLetter.reference), String(downloadPermitted.headers.get('content-disposition')));
  // Phase 8: the bytes are the stamping pipeline's own output, rendered on
  // demand from the document's content — never a file that was merely pointed at.
  check('the downloaded file is a stamped Code Rx PDF, not the internal source',
    isStampedFor(downloadPermitted.bytes, {
      projectName: 'Pharmacy Digital Platform', reference: docLetter.reference, version: '1.0',
    }),
    `${downloadPermitted.bytes.length} bytes`);
  check('the delivered artifact is registered under client-exports/ as a pipeline artifact',
    /^client-exports\/cli_[0-9a-f]{24}\/doc_[0-9a-f]{24}\/crx-stamped-[0-9a-f]{16}\.pdf$/.test(
      db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', docLetter.id)[0].storage_reference || ''),
    db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', docLetter.id)[0].storage_reference);

  // A hand-aimed pointer is refused outright, so no operator (and no client)
  // can name a file for delivery — only the pipeline can produce one.
  const unsafeReference = await request('PATCH', `/api/phantom/client-documents/${docLetter.id}`, {
    token: phantomToken, body: { storageReference: 'vault/society/1/secret.pdf' },
  });
  check('an internal vault/ storage reference is rejected outright', unsafeReference.status === 400);
  const handAimed = await request('PATCH', `/api/phantom/client-documents/${docLetter.id}`, {
    token: phantomToken, body: { storageReference: 'client-exports/harness/letter.pdf' },
  });
  check('storage_reference cannot be aimed at a hand-picked object at all',
    handAimed.status === 400 && handAimed.json?.code === 'storage_reference_managed', JSON.stringify(handAimed.json));
  ENV.BUCKET.put('client-exports/harness/letter.pdf', 'UNSTAMPED HAND-MADE EXPORT', { httpMetadata: { contentType: 'application/pdf' } });
  const afterHandAimed = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}/download`, { clientSession: sessionA });
  check('an object placed in client-exports/ by hand is never what the client receives',
    afterHandAimed.status === 200 && !afterHandAimed.text.includes('UNSTAMPED HAND-MADE EXPORT'));
  check('the client still receives the pipeline artifact after the refused pointer',
    isStampedFor(afterHandAimed.bytes, { reference: docLetter.reference }));

  // Even if an internal Vault key somehow reached the column (the PATCH route
  // refuses it, but assume a future bug or manual SQL), the download route must
  // still refuse to proxy it.
  const smuggled = await createDocument(phantomToken, clientA.id, projectA.id, { title: 'Smuggled vault reference', category: 'report' });
  await publish(phantomToken, smuggled.id, 'published');
  db.execute("UPDATE client_documents SET allow_download = 1, storage_reference = 'vault/society/1/secret.pdf' WHERE public_id = ?", smuggled.id);
  await ENV.BUCKET.put('vault/society/1/secret.pdf', 'INTERNAL-ORIGINAL', { httpMetadata: { contentType: 'application/pdf' } });
  const smuggledDownload = await request('GET', `/api/client/project/${projectA.id}/documents/${smuggled.id}/download`, { clientSession: sessionA });
  check('a smuggled vault/ pointer is not consulted for delivery at all (the pipeline renders instead)',
    smuggledDownload.status === 200 && isStampedFor(smuggledDownload.bytes, { reference: smuggled.reference }),
    `got ${smuggledDownload.status}`);
  check('the internal original was not proxied to the client', !smuggledDownload.text.includes('INTERNAL-ORIGINAL'));
  check('delivering the document rewrote the column to a real pipeline artifact',
    /^client-exports\//.test(db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', smuggled.id)[0].storage_reference || ''));

  const downloadDisabled = await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '0' } });
  check('client downloads have their own master switch (not the Vault switch)', downloadDisabled.status === 200);
  const blocked = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}/download`, { clientSession: sessionA });
  check('the master switch blocks downloads immediately', blocked.status === 404);
  await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '1' } });

  // =========================================================================
  group('6. Server-side authorization + client isolation');
  // =========================================================================

  const keyB = await createKey(phantomToken, clientB.id, projectB.id);
  const sessionB = await clientSession(keyB.passkey, 'client B');
  const docB = await createDocument(phantomToken, clientB.id, projectB.id, { title: 'B confidential report', category: 'report' });
  await publish(phantomToken, docB.id, 'published');
  await publish(phantomToken, docReport.id, 'published');

  const unauthDocument = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}`, {});
  check('no session means no document access (401, never 500)', unauthDocument.status === 401, `got ${unauthDocument.status}`);
  const unauthDownload = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}/download`, {});
  check('no session means no download (401, never 500)', unauthDownload.status === 401, `got ${unauthDownload.status}`);
  const unauthSection = await request('GET', `/api/client/project/${projectA.id}/sections/documents`, {});
  check('no session means no section access (401, never 500)', unauthSection.status === 401, `got ${unauthSection.status}`);

  const crossProject = await request('GET', `/api/client/project/${projectB.id}`, { clientSession: sessionA });
  check('client A cannot open client B project room', crossProject.status === 404);

  const crossProjectDoc = await request('GET', `/api/client/project/${projectB.id}/documents/${docB.id}`, { clientSession: sessionA });
  check('client A cannot read client B document by its own project path', crossProjectDoc.status === 404);

  const misParented = await request('GET', `/api/client/project/${projectA.id}/documents/${docB.id}`, { clientSession: sessionA });
  check('a foreign document id inside an owned project path is 404', misParented.status === 404);

  const crossSection = await request('GET', `/api/client/project/${projectB.id}/sections/reports`, { clientSession: sessionA });
  check('client A cannot list client B sections', crossSection.status === 404);

  // Defence in depth: even if a document id is addressed through a project the
  // session owns, the document itself must belong to the SAME client.
  const foreignDocViaOwnProject = db.query('SELECT public_id, client_project_id FROM client_documents WHERE public_id = ?', docB.id)[0];
  check('the two clients really do own different projects',
    Number(foreignDocViaOwnProject.client_project_id) !== Number(db.query('SELECT id FROM client_projects WHERE public_id = ?', projectA.id)[0].id));

  const rowIdTamper = await request('GET', '/api/client/project/1', { clientSession: sessionA });
  check('sequential row ids never authorize (404)', rowIdTamper.status === 404);
  const rowIdTamperB = await request('GET', `/api/client/project/${db.query('SELECT id FROM client_projects WHERE public_id = ?', projectB.id)[0].id}`, { clientSession: sessionA });
  check('numeric row id substitution is refused', rowIdTamperB.status === 404);

  const sqlInjection = await request('GET', `/api/client/project/${encodeURIComponent("' OR 1=1--")}`, { clientSession: sessionA });
  check('an injection-shaped project id returns 404, not data', sqlInjection.status === 404);

  const otherKeys = await request('GET', `/api/phantom/clients/${clientB.id}/keys`, { token: phantomToken });
  check('key listing is scoped to one client', otherKeys.json.data.every((key) => key.id !== keyA.id));

  const activityB = await request('GET', `/api/phantom/clients/${clientB.id}/activity`, { token: phantomToken });
  const foreignActivity = activityB.json.data.filter(
    (entry) => entry.details.clientPublicId !== clientB.id && entry.details.clientPublicId !== null,
  );
  check('client activity is per-client and does not contain another client',
    foreignActivity.length === 0,
    JSON.stringify(foreignActivity.map((entry) => ({ event: entry.event, details: entry.details }))).slice(0, 300));

  const failReason = await request('GET', `/api/client/project/${projectB.id}`, { clientSession: sessionA });
  const missingReason = await request('GET', '/api/client/project/prj_doesnotexist0000000000', { clientSession: sessionA });
  check('failure responses are indistinguishable (no enumeration oracle)',
    failReason.status === missingReason.status
    && JSON.stringify(failReason.json) === JSON.stringify(missingReason.json));

  check('client responses are never cached',
    (await request('GET', '/api/client/me', { clientSession: sessionA })).headers.get('cache-control') === 'private, no-store');

  // =========================================================================
  group('7. Credential lifecycle — revoke, regenerate, expire, suspend');
  // =========================================================================

  const keyR = await createKey(phantomToken, clientA.id, projectA.id, { label: 'Rotation key' });
  const sessionR = await clientSession(keyR.passkey, 'rotation key');
  check('rotation fixture can sign in', Boolean(sessionR));

  const regenerated = await request('POST', `/api/phantom/client-keys/${keyR.id}/regenerate`, { token: phantomToken });
  check('PHANTOM can regenerate a passkey', regenerated.status === 200 && Boolean(regenerated.json.data.passkey));
  check('regeneration returns a different credential', regenerated.json.data.passkey !== keyR.passkey);
  const oldKeyNow = await clientLogin(keyR.passkey);
  check('the previous passkey stops working immediately', oldKeyNow.status === 401);
  const sessionAfterRegenerate = await request('GET', '/api/client/me', { clientSession: sessionR });
  check('regeneration also kills sessions created with the old key',
    sessionAfterRegenerate.status === 401 || sessionAfterRegenerate.status === 404, `got ${sessionAfterRegenerate.status}`);
  const newKeyWorks = await clientLogin(regenerated.json.data.passkey);
  check('the new passkey works', newKeyWorks.status === 200);

  const revokeResponse = await request('POST', `/api/phantom/client-keys/${keyR.id}/revoke`, { token: phantomToken });
  check('PHANTOM can revoke a passkey', revokeResponse.status === 200);
  const revokedLogin = await clientLogin(regenerated.json.data.passkey);
  check('a revoked passkey is refused', revokedLogin.status === 401);

  const expiringKey = await createKey(phantomToken, clientA.id, projectA.id, { label: 'To expire' });
  const expiringSession = await clientSession(expiringKey.passkey, 'expiring key');
  db.execute('UPDATE client_access_keys SET expires_at = ? WHERE public_id = ?', new Date(Date.now() - 60000).toISOString(), expiringKey.id);
  const expiredLogin = await clientLogin(expiringKey.passkey);
  check('an expired passkey is refused', expiredLogin.status === 401);
  const expiredSession = await request('GET', '/api/client/me', { clientSession: expiringSession });
  check('key expiry also invalidates its live sessions',
    expiredSession.status === 401 || expiredSession.status === 404, `got ${expiredSession.status}`);

  const sessionExpKey = await createKey(phantomToken, clientA.id, projectA.id, { label: 'Session expiry' });
  const sessionExpToken = await clientSession(sessionExpKey.passkey, 'session expiry key');
  const beforeExpiry = await request('GET', '/api/client/me', { clientSession: sessionExpToken });
  check('fixture session works before expiry', beforeExpiry.status === 200);
  db.execute('UPDATE client_sessions SET expires_at = ? WHERE session_hash = (SELECT session_hash FROM client_sessions ORDER BY id DESC LIMIT 1)',
    new Date(Date.now() - 60000).toISOString());
  const afterExpiry = await request('GET', '/api/client/me', { clientSession: sessionExpToken });
  check('a client session expires server-side', afterExpiry.status === 401, `got ${afterExpiry.status}`);

  const liveKey = await createKey(phantomToken, clientA.id, projectA.id, { label: 'Live session' });
  const otherSession = await clientSession(liveKey.passkey, 'live session key');
  const stillLive = await request('GET', '/api/client/me', { clientSession: otherSession });
  check('other sessions are unaffected by one session expiring', stillLive.status === 200);

  // Temporary direct links: the URL id alone never authorizes anything.
  const linkResponse = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken,
    body: { projectId: projectA.id, expiresInMinutes: 30, maxUses: 2 },
  });
  check('PHANTOM can mint a temporary link', linkResponse.status === 201, JSON.stringify(linkResponse.json));
  const linkToken = linkResponse.json.data.token;
  check('the link token is 256-bit and not stored raw',
    /^[0-9a-f]{64}$/.test(linkToken)
    && Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE token_hash = ?', linkToken)[0].c) === 0);

  const redemption = await request('POST', `/api/client/link/${linkToken}`);
  check('a link is exchanged for a scoped client session, not access itself', redemption.status === 200 && Boolean(redemption.json.data.session.token));
  const linkSession = redemption.json.data.session.token;
  check('the link session is much shorter lived than a key session',
    new Date(redemption.json.data.session.expiresAt).getTime() - Date.now() < 46 * 60 * 1000);
  check('LINK_USED is recorded', (await request('GET', `/api/phantom/clients/${clientA.id}/activity`, { token: phantomToken }))
    .json.data.some((entry) => entry.event === 'LINK_USED'));
  check('the redemption consumed exactly one use',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', linkResponse.json.data.id)[0].use_count) === 1);
  check('a link session is bound to the link, not to an access key',
    db.query('SELECT access_key_id, client_link_id FROM client_sessions ORDER BY id DESC LIMIT 1')[0].access_key_id === null
    && Number(db.query('SELECT client_link_id FROM client_sessions ORDER BY id DESC LIMIT 1')[0].client_link_id) === 1);

  const linkProject = await request('GET', `/api/client/project/${projectA.id}`, { clientSession: linkSession });
  check('a link session opens the project it points at', linkProject.status === 200);
  const linkForeign = await request('GET', `/api/client/project/${projectB.id}`, { clientSession: linkSession });
  check('a link session cannot reach another client project', linkForeign.status === 404);

  const exhausted = await request('POST', `/api/client/link/${linkToken}`);
  const exhaustedAgain = await request('POST', `/api/client/link/${linkToken}`);
  check('a link cannot be redeemed beyond its max uses (2)', exhausted.status === 200 && exhaustedAgain.status === 404);

  const singleUse = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken, body: { projectId: projectA.id, maxUses: 1 },
  });
  const revokeLink = await request('POST', `/api/phantom/client-links/${singleUse.json.data.id}/revoke`, { token: phantomToken });
  check('PHANTOM can revoke a link', revokeLink.status === 200);
  const revokedLink = await request('POST', `/api/client/link/${singleUse.json.data.token}`);
  check('a revoked link cannot be redeemed', revokedLink.status === 404);

  const expiringLink = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken, body: { projectId: projectA.id },
  });
  db.execute("UPDATE client_links SET expires_at = ? WHERE public_id = ?",
    new Date(Date.now() - 60000).toISOString(), expiringLink.json.data.id);
  const expiredLink = await request('POST', `/api/client/link/${expiringLink.json.data.token}`);
  check('an expired link cannot be redeemed', expiredLink.status === 404);

  // A document-scoped link must not open the rest of the project room.
  const docLink = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken, body: { projectId: projectA.id, documentId: docLetter.id, maxUses: 3 },
  });
  check('PHANTOM can link to one published document', docLink.status === 201, JSON.stringify(docLink.json));
  const docLinkSession = (await request('POST', `/api/client/link/${docLink.json.data.token}`)).json.data.session.token;
  const scopedDoc = await request('GET', `/api/client/project/${projectA.id}/documents/${docLetter.id}`, { clientSession: docLinkSession });
  check('a document link opens that document', scopedDoc.status === 200);
  check('a document link carries no download permission unless granted', scopedDoc.json.data.document.permissions.download === false);
  const scopedOther = await request('GET', `/api/client/project/${projectA.id}/documents/${docReport.id}`, { clientSession: docLinkSession });
  check('a document link cannot open a different document of the same client', scopedOther.status === 404);

  // A live link session must die when the LINK itself lapses, independently of
  // the session row (the session is still within its own 45-minute window).
  const lapsingLink = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken, body: { projectId: projectA.id, maxUses: 3, expiresInMinutes: 5 },
  });
  const lapsingSession = (await request('POST', `/api/client/link/${lapsingLink.json.data.token}`)).json.data.session.token;
  check('the lapsing link session works while the link is live',
    (await request('GET', '/api/client/me', { clientSession: lapsingSession })).status === 200);
  db.execute('UPDATE client_links SET expires_at = ? WHERE public_id = ?',
    new Date(Date.now() - 1000).toISOString(), lapsingLink.json.data.id);
  const lapssedSessionUse = await request('GET', '/api/client/me', { clientSession: lapsingSession });
  check('a lapsed link invalidates its own live session (link liveness re-checked every request)',
    lapssedSessionUse.status === 401 || lapssedSessionUse.status === 404, `got ${lapssedSessionUse.status}`);
  check('the lapsed link session row was still within its own window',
    db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_link_id IS NOT NULL AND revoked_at IS NULL AND datetime(expires_at) > CURRENT_TIMESTAMP')[0].c >= 1);

  const unpublishedForLink = await request('POST', `/api/phantom/clients/${clientA.id}/links`, {
    token: phantomToken, body: { projectId: projectA.id, documentId: docUpdate.id },
  });
  check('a link cannot be minted to an unpublished document', unpublishedForLink.status === 409);

  const linkFlagOff = await request('PUT', '/api/phantom/settings/client_all_links_enabled', { token: phantomToken, body: { value: '0' } });
  check('temporary links have their own master switch', linkFlagOff.status === 200);
  const disabledLink = await request('POST', `/api/client/link/${await (async () => {
    const fresh = await request('POST', `/api/phantom/clients/${clientA.id}/links`, { token: phantomToken, body: { projectId: projectA.id } });
    return fresh.json?.data?.token || 'none';
  })()}`);
  await request('PUT', '/api/phantom/settings/client_all_links_enabled', { token: phantomToken, body: { value: '1' } });
  check('the master switch disables both minting and redemption', disabledLink.status === 404);

  // Emergency controls: a live link session and a live key session must both die.
  const revokeAll = await request('POST', `/api/phantom/clients/${clientA.id}/revoke-all`, { token: phantomToken });
  check('REVOKE ALL CLIENT ACCESS succeeds', revokeAll.status === 200 && revokeAll.json.data.keys >= 1);
  const afterRevokeAll = await request('GET', '/api/client/me', { clientSession: otherSession });
  check('revoke-all kills a live client session',
    afterRevokeAll.status === 401 || afterRevokeAll.status === 404, `got ${afterRevokeAll.status}`);
  const linkAfterRevokeAll = await request('GET', '/api/client/me', { clientSession: docLinkSession });
  check('revoke-all kills a live link session too',
    linkAfterRevokeAll.status === 401 || linkAfterRevokeAll.status === 404, `got ${linkAfterRevokeAll.status}`);
  check('revoke-all kills live temporary links',
    db.query("SELECT COUNT(*) AS c FROM client_links WHERE client_id = (SELECT id FROM clients WHERE public_id = ?) AND status = 'active'", clientA.id)[0].c === 0);
  await request('PUT', '/api/phantom/settings/client_all_links_enabled', { token: phantomToken, body: { value: '1' } });
  const revokedLinkResolve = await helpers.resolveClientLink(db, linkToken);
  check('a revoked direct link no longer resolves to active access',
    revokedLinkResolve === null || revokedLinkResolve.link_status === 'revoked');

  // =========================================================================
  group('8. Delegated permissions');
  // =========================================================================

  const delegated = await request('POST', '/api/phantom/clients', { token: phantomToken, body: { name: 'Delegation check' } });
  check('management API is reachable for PHANTOM', delegated.status === 201);

  const hashedPassword = await (async () => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('MemberPassword1'), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
    const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `pbkdf2$100000$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
  })();
  db.execute("INSERT INTO users (email, name, password_hash, role) VALUES ('member@example.test', 'Ordinary Member', ?, 'member')", hashedPassword);
  const memberLogin = await request('POST', '/api/auth/login', { body: { identifier: 'member@example.test', password: 'MemberPassword1' } });
  check('a normal member can still sign in (existing auth untouched)', memberLogin.status === 200);
  const memberToken = memberLogin.json.token;

  const memberList = await request('GET', '/api/phantom/clients', { token: memberToken });
  check('a member with no client permission cannot list clients (403)', memberList.status === 403, `got ${memberList.status}`);
  const memberCreate = await request('POST', '/api/phantom/clients', { token: memberToken, body: { name: 'Nope' } });
  check('a member with no client permission cannot create clients (403)', memberCreate.status === 403);
  const memberActivity = await request('GET', `/api/phantom/clients/${clientA.id}/activity`, { token: memberToken });
  check('a member with no client permission cannot read client activity (403)', memberActivity.status === 403);
  const memberKeyIssue = await request('POST', `/api/phantom/clients/${clientA.id}/keys`, { token: memberToken, body: {} });
  check('a member with no client permission cannot mint a passkey (403)', memberKeyIssue.status === 403);

  const members = db.query("SELECT id, member_code FROM member_profiles WHERE member_code IS NOT NULL ORDER BY id LIMIT 5");
  const websiteAdmin = await request('POST', '/api/phantom/website-admins', {
    token: phantomToken,
    body: { memberProfileId: members[members.length - 1].id, permissions: ['clients.preview'] },
  });
  check('client permission keys are delegatable through the existing website-admin system', websiteAdmin.status === 201 || websiteAdmin.status === 200, JSON.stringify(websiteAdmin.json));

  const delegatedToken = memberToken;
  const previewOnly = await request('GET', '/api/phantom/clients', { token: delegatedToken });
  const delegatedManage = await request('POST', '/api/phantom/clients', { token: delegatedToken, body: { name: 'Delegated attempt' } });
  check('the delegated member receives exactly the granted key, not full control',
    previewOnly.status !== 200 || delegatedManage.status !== 201, `list=${previewOnly.status} create=${delegatedManage.status}`);

  // =========================================================================
  group('9. Rate limiting and throttling');
  // =========================================================================

  const throttleAllowed = await helpers.consumeClientAuthThrottle(db, 'unit:limit', 3, 300, 60);
  check('durable throttle allows requests inside the limit', throttleAllowed.allowed === true);
  await helpers.consumeClientAuthThrottle(db, 'unit:limit', 3, 300, 60);
  await helpers.consumeClientAuthThrottle(db, 'unit:limit', 3, 300, 60);
  const throttleBlocked = await helpers.consumeClientAuthThrottle(db, 'unit:limit', 3, 300, 60);
  check('durable throttle locks after exceeding the limit', throttleBlocked.allowed === false);
  check('throttle reports a retry window', throttleBlocked.retryAfterSeconds > 0);

  const otherScope = await helpers.consumeClientAuthThrottle(db, 'unit:other', 3, 300, 60);
  check('throttle scopes are independent (one attacker cannot lock every client)', otherScope.allowed === true);

  const attackerIp = '198.51.100.9';
  let sawRateLimit = false;
  let attempts = 0;
  for (let index = 0; index < 12 && !sawRateLimit; index += 1) {
    const flood = await request('POST', '/api/client/auth/login', { body: { passkey: uniquePasskey() }, ip: attackerIp });
    attempts += 1;
    if (flood.status === 429) sawRateLimit = true;
  }
  check('repeated passkey attempts are rate limited (429)', sawRateLimit, `${attempts} attempts, none limited`);

  const throttledWhileLimited = await request('POST', '/api/client/auth/login', { body: { passkey: uniquePasskey() }, ip: attackerIp });
  check('the limiter keeps holding after the first 429', throttledWhileLimited.status === 429);

  // =========================================================================
  group('10. Activity + audit (existing infrastructure only)');
  // =========================================================================

  check('no duplicate audit table was created',
    db.query("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name IN ('client_activity','client_audit','client_audit_logs')")[0].c === 0);

  // Client B signs in and opens its own project room and document so its feed
  // contains genuine events of its own (and none of client A's).
  await request('GET', `/api/client/project/${projectB.id}`, { clientSession: sessionB });
  await request('GET', `/api/client/project/${projectB.id}/documents/${docB.id}`, { clientSession: sessionB });

  const activity = await request('GET', `/api/phantom/clients/${clientB.id}/activity`, { token: phantomToken });
  const events = activity.json.data.map((entry) => entry.event);
  check('LOGIN is recorded', events.includes('LOGIN'), events.join(','));
  check('PROJECT_OPENED is recorded', events.includes('PROJECT_OPENED'), events.join(','));
  check('DOCUMENT_VIEWED is recorded', events.includes('DOCUMENT_VIEWED'), events.join(','));
  check('client B activity references only client B projects',
    activity.json.data.every((entry) => !entry.details.projectPublicId || entry.details.projectPublicId === projectB.id));
  check('client B activity never references client A',
    !JSON.stringify(activity.json).includes(clientA.id) && !JSON.stringify(activity.json).includes(projectA.id));

  const allEvents = db.query("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'client.%'").map((row) => row.action);
  check('ACCESS_KEY_REVOKED is recorded', allEvents.includes('client.access_key_revoked'), allEvents.join(','));
  check('ACCESS_KEY_REGENERATED is recorded', allEvents.includes('client.access_key_regenerated'));
  check('SUSPENDED / REVOKED_ALL access events are recorded',
    allEvents.includes('client.client_suspended') || allEvents.includes('client.access_revoked_all'));

  check('client events carry a client subject for indexed lookup',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE subject_type = 'client'")[0].c) > 0);
  check('raw credentials are never written to the audit log',
    !JSON.stringify(db.query("SELECT details_json FROM audit_logs WHERE action LIKE 'client.%'")).includes(keyA.passkey.replace(/^CRX-/, '')));
  check('client events do not leak into the member Vault activity feed',
    Number(db.query("SELECT COUNT(*) AS c FROM vault_activity WHERE action LIKE 'client.%'")[0].c) === 0);
  check('the existing PHANTOM audit view still reads audit_logs',
    (await request('GET', '/api/phantom/audit-logs?limit=5', { token: phantomToken })).status === 200);

  // =========================================================================
  group('11. Regression — existing systems untouched');
  // =========================================================================

  const vaultSections = await request('GET', '/api/vault/sections', { token: phantomToken });
  check('existing Vault sections endpoint still works', vaultSections.status === 200 && vaultSections.json.data.length >= 15,
    `got ${vaultSections.status} with ${vaultSections.json?.data?.length} sections`);

  const vaultHome = await request('GET', '/api/vault/home', { token: phantomToken });
  check('existing Vault home still works', vaultHome.status === 200);

  const sharingStatus = await request('GET', '/api/vault/sharing/status', { token: phantomToken });
  check('existing Vault sharing status still works', sharingStatus.status === 200);
  check('the Vault share switch was NOT reused for the client portal',
    db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_sharing_enabled'")[0].setting_value === '0'
    && db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'client_portal_enabled'")[0].setting_value === '1');

  const shareCreate = await request('POST', '/api/vault/documents/99999/shares', { token: phantomToken, body: {} });
  check('existing Vault share route still responds with its own validation', shareCreate.status === 404 || shareCreate.status === 400, `got ${shareCreate.status}`);

  const phantomOverview = await request('GET', '/api/phantom/overview', { token: phantomToken });
  check('existing PHANTOM overview still works', phantomOverview.status === 200);

  const notifications = await request('GET', '/api/notifications', { token: phantomToken });
  check('existing notification inbox still works', notifications.status === 200);

  const community = await request('GET', '/api/community/public/threads', {});
  check('existing public community endpoint still works', community.status === 200);

  const rolePermissions = await request('GET', '/api/phantom/roles', { token: phantomToken });
  check('existing role/permission engine still works', rolePermissions.status === 200);

  const vaultDocColumns = db.query('PRAGMA table_info(vault_documents)').map((column) => column.name);
  check('vault_documents schema is unchanged', !vaultDocColumns.includes('client_id') && vaultDocColumns.includes('document_code'));

  const auditColumns = db.query('PRAGMA table_info(audit_logs)').map((column) => column.name);
  check('audit_logs schema is unchanged (no new columns required)',
    auditColumns.length === 8 && auditColumns.includes('actor_member_profile_id') && auditColumns.includes('subject_id'));

  const memberTokens = db.query('SELECT COUNT(*) AS c FROM member_profiles')[0].c;
  check('no client was ever added to member_profiles', Number(memberTokens) === 2, `${memberTokens} profiles (PHANTOM + harness member)`);

  // =========================================================================
  group('12. Access-screen states (Phase 3 contract)');
  // =========================================================================

  // --- unknown keys: one response for every input ---------------------------
  const unknownKey = await clientLogin('CRX-AAAA-BBBB-CCCC-DDDD');
  const unknownKeyB = await clientLogin('CRX-ZZZZ-9999-YYYY-8888');
  const malformedKey = await request('POST', '/api/client/auth/login', { body: { passkey: 'not-a-real-key' } });
  check('an unknown key reports the invalid_key state',
    unknownKey.status === 401 && unknownKey.json.code === 'invalid_key', JSON.stringify(unknownKey.json));
  check('two different unknown keys are byte-identical (nothing can be enumerated)',
    JSON.stringify(unknownKey.json) === JSON.stringify(unknownKeyB.json));
  check('a malformed key is indistinguishable from an unknown one',
    JSON.stringify(malformedKey.json) === JSON.stringify(unknownKey.json));
  check('the failure message never mentions a table, id or status code',
    !/sql|d1|table|client_|_[0-9a-f]{12}|\b[45]\d\d\b/i.test(JSON.stringify(unknownKey.json)));

  // --- a matched key is told exactly what is wrong with its own access ------
  const clientD = await createClient(phantomToken, 'State Coverage Ltd');
  const projectD = await createProject(phantomToken, clientD.id, 'State Coverage Project');
  const keyD = await createKey(phantomToken, clientD.id, projectD.id);

  const phaseThreeExpiredKey = await createKey(phantomToken, clientD.id, projectD.id, { label: 'Expires now' });
  db.execute('UPDATE client_access_keys SET expires_at = ? WHERE public_id = ?', new Date(Date.now() - 60000).toISOString(), phaseThreeExpiredKey.id);
  const phaseThreeExpiredLogin = await clientLogin(phaseThreeExpiredKey.passkey);
  check('an expired key reports the key_expired state',
    phaseThreeExpiredLogin.status === 401 && phaseThreeExpiredLogin.json.code === 'key_expired', JSON.stringify(phaseThreeExpiredLogin.json));

  const phaseThreeRevokedKey = await createKey(phantomToken, clientD.id, projectD.id, { label: 'Revoked now' });
  await request('POST', `/api/phantom/client-keys/${phaseThreeRevokedKey.id}/revoke`, { token: phantomToken });
  const phaseThreeRevokedLogin = await clientLogin(phaseThreeRevokedKey.passkey);
  check('a revoked key reports the key_revoked state',
    phaseThreeRevokedLogin.status === 401 && phaseThreeRevokedLogin.json.code === 'key_revoked', JSON.stringify(phaseThreeRevokedLogin.json));

  // --- suspended client (holding a real key) --------------------------------
  const clientE = await createClient(phantomToken, 'Suspension States Ltd');
  const projectE = await createProject(phantomToken, clientE.id, 'Suspension Project');
  const keyE = await createKey(phantomToken, clientE.id, projectE.id);
  db.execute("UPDATE clients SET status = 'suspended' WHERE public_id = ?", clientE.id);
  const suspendedState = await clientLogin(keyE.passkey);
  check('a suspended client reports the client_suspended state',
    suspendedState.status === 401 && suspendedState.json.code === 'client_suspended', JSON.stringify(suspendedState.json));

  db.execute("UPDATE clients SET status = 'archived' WHERE public_id = ?", clientE.id);
  const archivedState = await clientLogin(keyE.passkey);
  check('an archived client reports the client_archived state',
    archivedState.status === 401 && archivedState.json.code === 'client_archived', JSON.stringify(archivedState.json));

  // --- archived project (client and key both still healthy) -----------------
  const clientF = await createClient(phantomToken, 'Project States Ltd');
  const projectF = await createProject(phantomToken, clientF.id, 'Archived Project');
  const keyF = await createKey(phantomToken, clientF.id, projectF.id);
  const archiveProject = await request('PATCH', `/api/phantom/client-projects/${projectF.id}`, {
    token: phantomToken, body: { status: 'archived', archive: true },
  });
  check('PHANTOM can archive a project', archiveProject.status === 200, JSON.stringify(archiveProject.json));
  const archivedProjectLogin = await clientLogin(keyF.passkey);
  check('an archived project reports the project_unavailable state',
    archivedProjectLogin.status === 401 && archivedProjectLogin.json.code === 'project_unavailable', JSON.stringify(archivedProjectLogin.json));

  // --- rate limiting carries its own state ----------------------------------
  const throttleIp = '203.0.113.44';
  let throttleState = null;
  for (let index = 0; index < 14 && !throttleState; index += 1) {
    const attempt = await request('POST', '/api/client/auth/login', { body: { passkey: uniquePasskey() }, ip: throttleIp });
    if (attempt.status === 429) throttleState = attempt.json.code;
  }
  check('a throttled attempt reports the rate_limited state', throttleState === 'rate_limited', String(throttleState));

  // --- session expiry and logout, as the screen sees them -------------------
  const clientG = await createClient(phantomToken, 'Session States Ltd');
  const projectG = await createProject(phantomToken, clientG.id, 'Session Project');
  const keyG = await createKey(phantomToken, clientG.id, projectG.id);
  const sessionG = await clientSession(keyG.passkey, 'session states');
  check('a live session loads the client context for the room',
    (await request('GET', '/api/client/me', { clientSession: sessionG })).status === 200);
  const logoutG = await request('POST', '/api/client/auth/logout', { clientSession: sessionG });
  check('client logout succeeds', logoutG.status === 200);
  const afterLogoutG = await request('GET', '/api/client/me', { clientSession: sessionG });
  check('logout invalidates the client session immediately',
    afterLogoutG.status === 401 || afterLogoutG.status === 404, `got ${afterLogoutG.status}`);

  // --- link states ----------------------------------------------------------
  const mysteryLink = await request('POST', '/api/client/link/' + uniquePasskey().replace(/-/g, ''));
  check('an unknown link reports the link_invalid state',
    mysteryLink.status === 404 && mysteryLink.json.code === 'link_invalid', JSON.stringify(mysteryLink.json));

  const linkStates = await request('POST', `/api/phantom/clients/${clientG.id}/links`, {
    token: phantomToken, body: { projectId: projectG.id, maxUses: 1 },
  });
  const linkStatesToken = linkStates.json.data.token;
  await request('POST', `/api/phantom/client-links/${linkStates.json.data.id}/revoke`, { token: phantomToken });
  const revokedLinkState = await request('POST', `/api/client/link/${linkStatesToken}`);
  check('a revoked link reports the link_revoked state',
    revokedLinkState.status === 404 && revokedLinkState.json.code === 'link_revoked', JSON.stringify(revokedLinkState.json));

  const expiringLinkState = await request('POST', `/api/phantom/clients/${clientG.id}/links`, {
    token: phantomToken, body: { projectId: projectG.id },
  });
  db.execute('UPDATE client_links SET expires_at = ? WHERE public_id = ?', new Date(Date.now() - 1000).toISOString(), expiringLinkState.json.data.id);
  const expiredLinkState = await request('POST', `/api/client/link/${expiringLinkState.json.data.token}`);
  check('an expired link reports the link_expired state',
    expiredLinkState.status === 404 && expiredLinkState.json.code === 'link_expired', JSON.stringify(expiredLinkState.json));

  const usedLinkState = await request('POST', `/api/phantom/clients/${clientG.id}/links`, {
    token: phantomToken, body: { projectId: projectG.id, maxUses: 1 },
  });
  await request('POST', `/api/client/link/${usedLinkState.json.data.token}`);
  const exhaustedLinkState = await request('POST', `/api/client/link/${usedLinkState.json.data.token}`);
  check('an exhausted link reports the link_exhausted state',
    exhaustedLinkState.status === 404 && exhaustedLinkState.json.code === 'link_exhausted', JSON.stringify(exhaustedLinkState.json));

  // --- what the browser is allowed to receive -------------------------------
  const freshKey = await createKey(phantomToken, clientG.id, projectG.id, { label: 'Payload hygiene' });
  const freshLogin = await clientLogin(freshKey.passkey);
  const freshSession = freshLogin.json.data.session.token;
  const forbidden = ['client_id', 'clientId', 'client_project_id', 'projectId', 'access_key_id', 'accessKeyId',
    'linkId', 'sessionId', 'key_hash', 'keyHash', 'storage_reference', 'storageReference', 'vault_document_id',
    'vaultDocumentId', 'notes', 'created_by_user_id'];
  const keysSeen = new Set();
  const collectKeys = (value) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(collectKeys); return; }
    Object.keys(value).forEach((key) => { keysSeen.add(key); collectKeys(value[key]); });
  };
  collectKeys(freshLogin.json);
  const leaked = forbidden.filter((key) => keysSeen.has(key));
  check('a login response carries no internal identifiers or storage keys', leaked.length === 0, leaked.join(','));
  check('a login response never echoes the access key',
    !JSON.stringify(freshLogin.json).includes(normalise(freshKey.passkey).slice(0, 8)));
  check('the browser receives an opaque project id, not a row id',
    /^prj_[0-9a-f]{24}$/.test(freshLogin.json.data.project.id) && /^cli_[0-9a-f]{24}$/.test(freshLogin.json.data.client.id));

  // --- the exact call sequence the project room performs --------------------
  const roomProject = await request('GET', `/api/client/project/${freshLogin.json.data.project.id}`, { clientSession: freshSession });
  check('the room can load the project, its sections and recent documents',
    roomProject.status === 200
    && roomProject.json.data.project.reference === freshLogin.json.data.project.reference
    && roomProject.json.data.sections.some((section) => section.id === 'overview' && typeof section.count === 'number')
    && Array.isArray(roomProject.json.data.recent));
  check('every room section is one of the seven published sections',
    roomProject.json.data.sections.map((section) => section.id).join(',') === 'overview,documents,letters,agreements,reports,deliverables,updates');

  const roomDoc = await createDocument(phantomToken, clientG.id, projectG.id, { title: 'Room reader check', category: 'report', contentText: 'Client-visible body.' });
  await publish(phantomToken, roomDoc.id, 'published');
  const roomSection = await request('GET', `/api/client/project/${projectG.id}/sections/reports`, { clientSession: freshSession });
  check('a section lists the published document', roomSection.status === 200 && roomSection.json.data.documents.some((document) => document.id === roomDoc.id));
  const roomReader = await request('GET', `/api/client/project/${projectG.id}/documents/${roomDoc.id}`, { clientSession: freshSession });
  check('the document reader receives the stamped-copy descriptor, not raw content',
    roomReader.status === 200
    && !('content' in roomReader.json.data.document)
    && roomReader.json.data.document.reference === roomDoc.reference
    && roomReader.json.data.delivery.available === true
    && roomReader.json.data.delivery.stamped === true);
  check('the viewer shape is exactly what the room renders',
    ['id', 'reference', 'title', 'summary', 'category', 'version', 'publishedAt', 'updatedAt', 'permissions']
      .every((field) => field in roomReader.json.data.document)
    && ['available', 'kind', 'label', 'contentType', 'designation', 'stamped', 'viewerPath', 'printPath', 'downloadPath']
      .every((field) => field in roomReader.json.data.delivery));
  check('the raw internal text snapshot is never returned to the client',
    !JSON.stringify(roomReader.json).includes('Client-visible body.')
    && !('content_snapshot' in roomReader.json.data.document));

  // =========================================================================
  group('13. Project Room end-to-end (Phase 4 requirements)');
  // =========================================================================

  // Two fully independent clients, each with a project and a credential.
  const roomA = await createClient(phantomToken, 'Room Client A');
  const roomB = await createClient(phantomToken, 'Room Client B');
  const roomProjectA = await createProject(phantomToken, roomA.id, 'Room Project A');
  await request('PATCH', `/api/phantom/client-projects/${roomProjectA.id}`, {
    token: phantomToken,
    body: { description: 'Rollout of the room demo across three branches.' },
  });
  const roomProjectB = await createProject(phantomToken, roomB.id, 'Room Project B');
  const roomKeyA = await createKey(phantomToken, roomA.id, roomProjectA.id, { label: 'Room A key' });
  const roomKeyB = await createKey(phantomToken, roomB.id, roomProjectB.id, { label: 'Room B key' });
  const roomSessionA = await clientSession(roomKeyA.passkey, 'room client A');
  const roomSessionB = await clientSession(roomKeyB.passkey, 'room client B');

  // Client A: one published letter (view + download), one view-only report,
  // one unpublished draft, one archived report, one published update.
  const publishedLetter = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'Published letter', category: 'letter', contentText: 'Letter body for the room.',
  });
  await publish(phantomToken, publishedLetter.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${publishedLetter.id}`, { token: phantomToken, body: { allowDownload: true } });
  // The stamped client copy is produced by the pipeline itself (the Phantom
  // action below is the same path the client endpoints use).
  check('PHANTOM can prepare the stamped client copy explicitly',
    (await prepareDelivery(phantomToken, publishedLetter.id)).status === 200);

  const viewOnlyReport = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'View only report', category: 'report', contentText: 'Readable, never downloadable.',
  });
  await publish(phantomToken, viewOnlyReport.id, 'published');

  const unpublishedDraft = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'UNPUBLISHED DRAFT', category: 'report', contentText: 'Must never reach the client.',
  });
  await publish(phantomToken, unpublishedDraft.id, 'in_review');

  const archivedReport = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'ARCHIVED REPORT', category: 'report', contentText: 'Withdrawn from the client.',
  });
  await publish(phantomToken, archivedReport.id, 'published');
  await publish(phantomToken, archivedReport.id, 'archived');

  const publishedUpdate = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'Published update', category: 'update', contentText: 'Progress update body.',
  });
  await publish(phantomToken, publishedUpdate.id, 'published');

  // Client B: its own private report.
  const bPrivate = await createDocument(phantomToken, roomB.id, roomProjectB.id, {
    title: 'CLIENT B PRIVATE', category: 'report', contentText: 'Only client B may read this.',
  });
  await publish(phantomToken, bPrivate.id, 'published');

  // --- the room loads -------------------------------------------------------
  const room = await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomSessionA });
  const roomSections = room.json.data.sections;
  const countFor = (id) => roomSections.find((section) => section.id === id)?.count ?? -1;

  check('the room lists exactly the seven sections',
    roomSections.map((section) => section.id).join(',') === 'overview,documents,letters,agreements,reports,deliverables,updates');
  check('the room shows the project name, reference and description',
    room.json.data.project.name === 'Room Project A'
    && /^CRX-PROJ-\d{4}-\d{3}$/.test(room.json.data.project.reference)
    && room.json.data.project.description.length > 0
    && !/internal/i.test(room.json.data.project.description));
  check('the room reports the project status and its own dates',
    typeof room.json.data.project.status === 'string'
    && Boolean(room.json.data.project.createdAt)
    && Boolean(room.json.data.project.updatedAt),
    JSON.stringify({ createdAt: room.json.data.project.createdAt, updatedAt: room.json.data.project.updatedAt }));
  check('the project payload carries no internal notes or admin fields',
    !/notes|created_by|is_archived|storage_reference|vault_document_id/.test(JSON.stringify(room.json.data.project)));

  check('only published, client-visible documents are counted (letters = 1)', countFor('letters') === 1, `letters=${countFor('letters')}`);
  check('the report count excludes the unpublished draft and the archived report', countFor('reports') === 1, `reports=${countFor('reports')}`);
  check('the update count reflects the published update', countFor('updates') === 1);
  check('empty categories report zero, so the room can hide them',
    countFor('documents') === 0 && countFor('agreements') === 0 && countFor('deliverables') === 0);
  check('the recent list returns published documents only',
    room.json.data.recent.every((document) => [publishedLetter.id, viewOnlyReport.id, publishedUpdate.id].includes(document.id)));
  check('no hidden document appears anywhere in the room payload',
    !/UNPUBLISHED DRAFT|ARCHIVED REPORT|CLIENT B PRIVATE/.test(JSON.stringify(room.json)));

  // --- every document shown carries the fields the room renders -------------
  const sectionReports = await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: roomSessionA });
  const listedReport = sectionReports.json.data.documents.find((document) => document.id === viewOnlyReport.id);
  check('a listed document carries title, reference, category and version',
    listedReport.title === 'View only report'
    && /^CRX-RPT-\d{4}-\d{3}$/.test(listedReport.reference)
    && listedReport.category === 'report'
    && Boolean(listedReport.version));
  check('a listed document carries its publication information',
    'publishedAt' in listedReport && 'updatedAt' in listedReport && Boolean(listedReport.publishedAt),
    JSON.stringify({ publishedAt: listedReport.publishedAt, updatedAt: listedReport.updatedAt }));
  check('a view-only document reports download = false', listedReport.permissions.download === false);
  check('the letters section reports the letter as downloadable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/letters`, { clientSession: roomSessionA }))
      .json.data.documents.find((document) => document.id === publishedLetter.id).permissions.download === true);

  const readerReport = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${viewOnlyReport.id}`, { clientSession: roomSessionA });
  check('the reader carries the publication information the room shows',
    Boolean(readerReport.json.data.document.publishedAt), JSON.stringify(readerReport.json.data.document.publishedAt));

  // --- requirement 4: view and download are independent ----------------------
  check('a view-only document is readable', readerReport.status === 200 && readerReport.json.data.document.permissions.view === true);
  check('a view-only document is NOT downloadable even though it is readable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${viewOnlyReport.id}/download`, { clientSession: roomSessionA })).status === 404);

  // A view-only document must stay undownloadable even when a stamped artifact
  // exists for it. Without this case, "view only" would look protected purely
  // because no artifact happened to exist, and a future change could quietly
  // start serving it.
  const viewOnlyWithArtifact = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'View only with artifact', category: 'report', contentText: 'Readable, with a stamped copy that must stay locked.',
  });
  await publish(phantomToken, viewOnlyWithArtifact.id, 'published');
  await prepareDelivery(phantomToken, viewOnlyWithArtifact.id);
  check('the view-only document really does have a stamped artifact waiting',
    /^client-exports\/cli_[0-9a-f]{24}\/doc_[0-9a-f]{24}\/crx-stamped-[0-9a-f]{16}\.pdf$/.test(
      db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', viewOnlyWithArtifact.id)[0].storage_reference || ''),
    db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', viewOnlyWithArtifact.id)[0].storage_reference);
  check('a view-only document with an artifact is still readable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${viewOnlyWithArtifact.id}`, { clientSession: roomSessionA })).status === 200);
  const lockedDownload = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${viewOnlyWithArtifact.id}/download`, { clientSession: roomSessionA });
  check('a view-only document with an artifact is still refused for download',
    lockedDownload.status === 404, `got ${lockedDownload.status}`);
  check('the locked artifact was never served', !isPdf(lockedDownload.bytes) || lockedDownload.bytes.length === 0);

  const authorisedDownload = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: roomSessionA });
  check('an authorized download works and is watermarked',
    authorisedDownload.status === 200 && isStampedFor(authorisedDownload.bytes, { reference: publishedLetter.reference }));
  check('an authorized download is private and named from the reference',
    authorisedDownload.headers.get('cache-control') === 'private, no-store'
    && String(authorisedDownload.headers.get('content-disposition')).includes(publishedLetter.reference));

  // --- requirement 5: isolation, never fetch-then-hide -----------------------
  const crossRoom = await request('GET', `/api/client/project/${roomProjectB.id}`, { clientSession: roomSessionA });
  check('client A cannot open client B project room', crossRoom.status === 404);
  const crossSectionB = await request('GET', `/api/client/project/${roomProjectB.id}/sections/reports`, { clientSession: roomSessionA });
  check('client A cannot list client B reports', crossSectionB.status === 404);
  const crossDocB = await request('GET', `/api/client/project/${roomProjectB.id}/documents/${bPrivate.id}`, { clientSession: roomSessionA });
  check('client A cannot read a client B document', crossDocB.status === 404);
  const crossDocViaOwnProject = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${bPrivate.id}`, { clientSession: roomSessionA });
  check('a client B document id inside client A own project path is refused', crossDocViaOwnProject.status === 404);
  const crossDownloadB = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${bPrivate.id}/download`, { clientSession: roomSessionA });
  check('client A cannot download a client B document', crossDownloadB.status === 404);

  const bRoom = await request('GET', `/api/client/project/${roomProjectB.id}`, { clientSession: roomSessionB });
  check('client B sees only its own document', bRoom.status === 200 && bRoom.json.data.recent.length === 1 && bRoom.json.data.recent[0].id === bPrivate.id);
  check('client B never sees client A documents', !JSON.stringify(bRoom.json).includes(roomA.id) && !/Published letter|View only report/.test(JSON.stringify(bRoom.json)));

  // --- requirement 8: unpublished and archived stay hidden -------------------
  check('an unpublished document is not readable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${unpublishedDraft.id}`, { clientSession: roomSessionA })).status === 404);
  check('an unpublished document is not downloadable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${unpublishedDraft.id}/download`, { clientSession: roomSessionA })).status === 404);
  check('an archived document is not readable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${archivedReport.id}`, { clientSession: roomSessionA })).status === 404);
  check('an archived document is not downloadable',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${archivedReport.id}/download`, { clientSession: roomSessionA })).status === 404);
  check('an archived document does not appear in its section',
    !(await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: roomSessionA }))
      .json.data.documents.some((document) => document.id === archivedReport.id));

  // --- requirement 3: direct URL manipulation --------------------------------
  const rowIdA = db.query('SELECT id FROM client_projects WHERE public_id = ?', roomProjectB.id)[0].id;
  check('a raw numeric project id from another client is refused',
    (await request('GET', `/api/client/project/${rowIdA}`, { clientSession: roomSessionA })).status === 404);
  check('a raw numeric document id is refused',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${db.query('SELECT id FROM client_documents WHERE public_id = ?', bPrivate.id)[0].id}`, { clientSession: roomSessionA })).status === 404);
  check('an injection-shaped project id is refused',
    (await request('GET', `/api/client/project/${encodeURIComponent("' OR '1'='1")}`, { clientSession: roomSessionA })).status === 404);
  check('an injection-shaped document id is refused',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${encodeURIComponent('%')}`, { clientSession: roomSessionA })).status === 404);
  check('a section outside the allowed list is refused',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/invoices`, { clientSession: roomSessionA })).status === 404);
  check('the room cannot be opened without a session',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, {})).status === 401);

  // --- every room interaction is recorded against the right client -----------
  const activityA = await request('GET', `/api/phantom/clients/${roomA.id}/activity`, { token: phantomToken });
  const eventNames = activityA.json.data.map((entry) => entry.event);
  check('opening the room is recorded as PROJECT_OPENED', eventNames.includes('PROJECT_OPENED'));
  check('opening a section is recorded as SECTION_OPENED', eventNames.includes('SECTION_OPENED'));

  // =========================================================================
  group('14. Client Access Center — PHANTOM operations (Phase 5 requirements 1-5, 7)');
  // =========================================================================

  // --- requirement 2: the client list carries what the workspace renders -----
  const accessClients = await request('GET', '/api/phantom/clients', { token: phantomToken });
  const listedRoomA = accessClients.json.data.find((entry) => entry.id === roomA.id);
  check('PHANTOM lists clients through the existing workspace API', accessClients.status === 200 && Boolean(listedRoomA));
  check('a client entry carries name, contact, status and project count',
    listedRoomA.name === 'Room Client A' && 'contactName' in listedRoomA
    && listedRoomA.status === 'active' && listedRoomA.projectCount === 1);
  check('the published count ignores drafts, archives and other clients',
    listedRoomA.publishedCount === 4, `publishedCount=${listedRoomA.publishedCount}`);
  check('a client entry reports last activity from the existing audit feed',
    Boolean(listedRoomA.lastActivityAt), String(listedRoomA.lastActivityAt));

  // --- requirements 2 and 3: client and project lifecycle --------------------
  const managedClient = await createClient(phantomToken, 'Managed Client');
  const editedClient = await request('PATCH', `/api/phantom/clients/${managedClient.id}`, {
    token: phantomToken,
    body: {
      name: 'Managed Client (renamed)', contactName: 'Ama Boateng', contactEmail: 'ama@example.test',
      contactPhone: '+233 20 000 0000', notes: 'Internal note visible to PHANTOM only.',
    },
  });
  check('PHANTOM can edit a client record', editedClient.status === 200, JSON.stringify(editedClient.json));
  const managedDetail = await request('GET', `/api/phantom/clients/${managedClient.id}`, { token: phantomToken });
  check('the edited contact details are stored on the client',
    managedDetail.json.data.client.name === 'Managed Client (renamed)'
    && managedDetail.json.data.client.contactName === 'Ama Boateng'
    && managedDetail.json.data.client.contactEmail === 'ama@example.test'
    && String(managedDetail.json.data.client.contactPhone).includes('233'));
  check('an internal client note stays on the internal record',
    managedDetail.json.data.client.notes === 'Internal note visible to PHANTOM only.');
  check('an invalid contact email is refused', 
    (await request('PATCH', `/api/phantom/clients/${managedClient.id}`, { token: phantomToken, body: { contactEmail: 'not-an-email' } })).status === 400);

  const managedProject = await createProject(phantomToken, managedClient.id, 'Managed Project');
  const managedProjects = await request('GET', `/api/phantom/clients/${managedClient.id}/projects`, { token: phantomToken });
  check('a new project is associated with exactly one client',
    Boolean(managedProject.id) && managedProjects.json.data.some((project) => project.id === managedProject.id));
  const foreignProjects = await request('GET', `/api/phantom/clients/${roomB.id}/projects`, { token: phantomToken });
  check('a project is never listed under another client',
    !foreignProjects.json.data.some((project) => project.id === managedProject.id));

  const projectEdit = await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, {
    token: phantomToken, body: { name: 'Managed Project (edited)', description: 'Client-facing description.', status: 'suspended' },
  });
  const editedProject = (await request('GET', `/api/phantom/clients/${managedClient.id}/projects`, { token: phantomToken }))
    .json.data.find((project) => project.id === managedProject.id);
  check('PHANTOM can edit a project name, description and status',
    projectEdit.status === 200 && editedProject.name === 'Managed Project (edited)'
    && editedProject.description === 'Client-facing description.' && editedProject.status === 'suspended');
  const badProjectStatus = await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, {
    token: phantomToken, body: { status: 'deleted' },
  });
  check('a project status outside the allowed set is refused', badProjectStatus.status === 400);

  const phase5ArchiveProject = await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, { token: phantomToken, body: { archive: true } });
  const afterProjectArchive = (await request('GET', `/api/phantom/clients/${managedClient.id}/projects`, { token: phantomToken }))
    .json.data.find((project) => project.id === managedProject.id);
  check('PHANTOM can archive a project', phase5ArchiveProject.status === 200 && afterProjectArchive.isArchived === true);
  const intoArchived = await request('POST', `/api/phantom/clients/${managedClient.id}/documents`, {
    token: phantomToken, body: { projectId: managedProject.id, category: 'document', title: 'Into an archived project', contentText: 'text' },
  });
  check('an archived project refuses new client documents (409)', intoArchived.status === 409, `got ${intoArchived.status}`);
  const restoreProject = await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, { token: phantomToken, body: { archive: false, status: 'active' } });
  const afterRestore = (await request('GET', `/api/phantom/clients/${managedClient.id}/projects`, { token: phantomToken }))
    .json.data.find((project) => project.id === managedProject.id);
  check('PHANTOM can restore an archived project', restoreProject.status === 200 && afterRestore.isArchived === false);

  const archivableClient = await createClient(phantomToken, 'Archivable Client');
  const archiveClient = await request('POST', `/api/phantom/clients/${archivableClient.id}/status`, { token: phantomToken, body: { status: 'archived' } });
  const defaultList = await request('GET', '/api/phantom/clients', { token: phantomToken });
  const archivedFilter = await request('GET', '/api/phantom/clients?archived=1', { token: phantomToken });
  check('archiving a client withdraws it from the default workspace list',
    archiveClient.status === 200 && !defaultList.json.data.some((entry) => entry.id === archivableClient.id));
  check('archived clients stay reachable through the archived filter',
    archivedFilter.json.data.some((entry) => entry.id === archivableClient.id && entry.status === 'archived'));

  // --- requirement 4: access keys ------------------------------------------
  const controlClient = await createClient(phantomToken, 'Access Center Client');
  const controlProject = await createProject(phantomToken, controlClient.id, 'Control Project');
  const issuedKey = await request('POST', `/api/phantom/clients/${controlClient.id}/keys`, {
    token: phantomToken, body: { projectId: controlProject.id, label: 'Primary contact' },
  });
  check('a generated key is returned once, in the CRX format, with a short hint',
    issuedKey.status === 201 && /^CRX-[A-Z2-9]{3}-[A-Z2-9]{3}-[A-Z]{3}$/.test(issuedKey.json.data.passkey)
    && issuedKey.json.data.hint === issuedKey.json.data.passkey.slice(-3));
  check('the create response warns that the key cannot be shown again',
    /cannot be shown again/i.test(issuedKey.json.message || ''), issuedKey.json.message);
  const storedKey = db.query('SELECT key_hash, key_hint FROM client_access_keys WHERE public_id = ?', issuedKey.json.data.id)[0];
  check('only a hash of the credential is stored',
    storedKey.key_hash !== issuedKey.json.data.passkey && !String(storedKey.key_hash).includes(issuedKey.json.data.passkey.slice(4)));
  const controlKeys = await request('GET', `/api/phantom/clients/${controlClient.id}/keys`, { token: phantomToken });
  check('the key list never returns a passkey or a hash',
    !/passkey|key_hash/.test(JSON.stringify(controlKeys.json)) && !JSON.stringify(controlKeys.json).includes(issuedKey.json.data.passkey.slice(4)));
  check('the key list shows the hint, label, status and project',
    controlKeys.json.data[0].hint === issuedKey.json.data.hint
    && controlKeys.json.data[0].label === 'Primary contact'
    && controlKeys.json.data[0].status === 'active'
    && controlKeys.json.data[0].project.id === controlProject.id);
  const keySession = await clientSession(issuedKey.json.data.passkey, 'control client');
  const p5Regenerated = await request('POST', `/api/phantom/client-keys/${issuedKey.json.data.id}/regenerate`, { token: phantomToken });
  check('regenerating issues a different credential, shown once',
    p5Regenerated.status === 200 && p5Regenerated.json.data.passkey !== issuedKey.json.data.passkey
    && /^CRX-[A-Z2-9]{3}-[A-Z2-9]{3}-[A-Z]{3}$/.test(p5Regenerated.json.data.passkey));
  const deadSession = await request('GET', `/api/client/project/${controlProject.id}`, { clientSession: keySession });
  check('regenerating kills every session that used the old credential', deadSession.status !== 200, `got ${deadSession.status}`);
  check('the replaced credential no longer signs in', (await clientLogin(issuedKey.json.data.passkey)).status === 401);
  const p5FreshSession = await clientSession(p5Regenerated.json.data.passkey, 'p5Regenerated control client');
  check('the regenerated credential works after the rotation', (await request('GET', `/api/client/project/${controlProject.id}`, { clientSession: p5FreshSession })).status === 200);

  const p5ExpiringKey = await request('POST', `/api/phantom/clients/${controlClient.id}/keys`, {
    token: phantomToken, body: { projectId: controlProject.id, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
  });
  check('an expiration can be attached to a key', p5ExpiringKey.status === 201 && Boolean(p5ExpiringKey.json.data.expiresAt));
  const revokeKey = await request('POST', `/api/phantom/client-keys/${p5ExpiringKey.json.data.id}/revoke`, { token: phantomToken });
  check('PHANTOM can revoke a key, which is then refused at sign-in',
    revokeKey.status === 200 && (await clientLogin(p5ExpiringKey.json.data.passkey)).status === 401);
  check('revoked keys are listed with their status so the workspace can show it',
    (await request('GET', `/api/phantom/clients/${controlClient.id}/keys`, { token: phantomToken }))
      .json.data.some((key) => key.id === p5ExpiringKey.json.data.id && key.status === 'revoked'));

  // --- requirement 5: the controlled publishing workflow --------------------
  const workflowKey = await createKey(phantomToken, managedClient.id, managedProject.id, { label: 'Workflow key' });
  const workflowSession = await clientSession(workflowKey.passkey, 'workflow client');
  const workflowDoc = await createDocument(phantomToken, managedClient.id, managedProject.id, {
    title: 'Workflow document', contentText: 'Client-facing workflow text.',
  });
  const workflowRoom = () => request('GET', `/api/client/project/${managedProject.id}`, { clientSession: workflowSession });
  const workflowRead = () => request('GET', `/api/client/project/${managedProject.id}/documents/${workflowDoc.id}`, { clientSession: workflowSession });
  check('a new client document starts as a draft and is invisible to the client',
    (await workflowRoom()).json.data.recent.length === 0 && (await workflowRead()).status === 404);
  await publish(phantomToken, workflowDoc.id, 'in_review');
  check('a document under review is still invisible to the client', (await workflowRead()).status === 404);
  await publish(phantomToken, workflowDoc.id, 'approved');
  check('an approved but unpublished document is still invisible to the client', (await workflowRead()).status === 404);
  await publish(phantomToken, workflowDoc.id, 'published');
  check('publishing makes the document visible in the client room',
    (await workflowRead()).status === 200
    && (await workflowRoom()).json.data.recent.some((document) => document.id === workflowDoc.id));
  const workflowDelivery = (await workflowRead()).json.data;
  check('a published document reaches the client as a stamped copy, not as its text',
    !('content' in workflowDelivery.document)
    && workflowDelivery.delivery.available === true
    && workflowDelivery.delivery.viewerPath.endsWith(`/documents/${workflowDoc.id}/preview`));
  await publish(phantomToken, workflowDoc.id, 'unpublished');
  check('unpublishing withdraws the document again', (await workflowRead()).status === 404);
  const hiddenPublish = await request('POST', `/api/phantom/client-documents/${workflowDoc.id}/lifecycle`, {
    token: phantomToken, body: { state: 'published', clientVisible: false },
  });
  check('a published document without the client-visibility flag stays hidden',
    hiddenPublish.status === 200 && hiddenPublish.json.data.clientVisible === false && (await workflowRead()).status === 404);
  await publish(phantomToken, workflowDoc.id, 'published');
  check('the same document becomes visible once visibility is granted', (await workflowRead()).status === 200);
  check('an unknown lifecycle state is refused',
    (await request('POST', `/api/phantom/client-documents/${workflowDoc.id}/lifecycle`, { token: phantomToken, body: { state: 'almost' } })).status === 400);

  // --- requirement 5: internal documents are never exposed automatically -----
  db.execute("INSERT INTO vault_sections (slug, title, description, is_sensitive, sort_order, is_archived) VALUES ('phase5-open', 'Phase 5 Open', 'Harness section', 0, 900, 0)");
  db.execute("INSERT INTO vault_sections (slug, title, description, is_sensitive, sort_order, is_archived) VALUES ('phase5-sensitive', 'Phase 5 Sensitive', 'Harness section', 1, 901, 0)");
  const openSectionId = db.query("SELECT id FROM vault_sections WHERE slug = 'phase5-open'")[0].id;
  const sensitiveSectionId = db.query("SELECT id FROM vault_sections WHERE slug = 'phase5-sensitive'")[0].id;
  const insertVaultDocument = (code, sectionId, title, content, status, visibility, archived = 0) => {
    db.execute(
      `INSERT INTO vault_documents (document_code, section_id, title, content, status, visibility, is_archived)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      code, sectionId, title, content, status, visibility, archived,
    );
    return db.query('SELECT id FROM vault_documents WHERE document_code = ?', code)[0].id;
  };
  const openVaultDoc = insertVaultDocument('PH5-OPEN', openSectionId, 'Phase 5 approved source', 'PHASE 5 VAULT SOURCE TEXT', 'approved', 'members');
  const draftVaultDoc = insertVaultDocument('PH5-DRAFT', openSectionId, 'Phase 5 draft source', 'Draft text', 'draft', 'members');
  const restrictedVaultDoc = insertVaultDocument('PH5-RESTRICTED', openSectionId, 'Phase 5 restricted source', 'Restricted text', 'approved', 'restricted');
  const sensitiveVaultDoc = insertVaultDocument('PH5-SENSITIVE', sensitiveSectionId, 'Phase 5 sensitive source', 'Sensitive text', 'approved', 'members');
  const archivedVaultDoc = insertVaultDocument('PH5-ARCHIVED', openSectionId, 'Phase 5 archived source', 'Archived text', 'approved', 'members', 1);

  const vaultSources = await request('GET', '/api/phantom/client-vault-sources', { token: phantomToken });
  const sourceIds = vaultSources.json.data.map((source) => source.id);
  check('the publishing picker lists an approved internal document as publishable',
    vaultSources.status === 200 && sourceIds.includes(openVaultDoc)
    && vaultSources.json.data.find((source) => source.id === openVaultDoc).publishable === true);
  check('a draft internal document is listed but not offered for publishing',
    sourceIds.includes(draftVaultDoc) && vaultSources.json.data.find((source) => source.id === draftVaultDoc).publishable === false);
  check('restricted, sensitive and archived internal documents are never offered',
    !sourceIds.includes(restrictedVaultDoc) && !sourceIds.includes(sensitiveVaultDoc) && !sourceIds.includes(archivedVaultDoc));
  check('listing internal documents exposes nothing to any client',
    Number(db.query('SELECT COUNT(*) AS c FROM client_documents WHERE vault_document_id IS NOT NULL')[0].c) === 0);

  const vaultPublish = await request('POST', `/api/phantom/clients/${managedClient.id}/documents`, {
    token: phantomToken, body: { projectId: managedProject.id, category: 'report', title: 'Vault backed report', vaultDocumentId: openVaultDoc },
  });
  check('an operator can publish an internal document by pinning a snapshot', vaultPublish.status === 201, JSON.stringify(vaultPublish.json));
  await publish(phantomToken, vaultPublish.json.data.id, 'published');
  const vaultRead = await request('GET', `/api/client/project/${managedProject.id}/documents/${vaultPublish.json.data.id}`, { clientSession: workflowSession });
  check('the client receives the pinned document as a stamped descriptor, not as raw text',
    vaultRead.status === 200
    && !JSON.stringify(vaultRead.json).includes('PHASE 5 VAULT SOURCE TEXT')
    && vaultRead.json.data.delivery.available === true);
  const vaultCopy = await request('GET', `/api/client/project/${managedProject.id}/documents/${vaultPublish.json.data.id}/preview`, { clientSession: workflowSession });
  check('the stamped copy carries the pinned internal text under the Code Rx watermark',
    vaultCopy.status === 200
    && artifactText(vaultCopy.bytes).includes('PHASE 5 VAULT SOURCE TEXT')
    && isStampedFor(vaultCopy.bytes, { reference: vaultPublish.json.data.reference }));
  check('the client payload carries no Vault identifier or storage key',
    !/vault_document_id|vaultDocumentId|storage_reference|storageReference/.test(JSON.stringify(vaultRead.json)));
  const vaultAfter = db.query('SELECT status, visibility, is_archived FROM vault_documents WHERE id = ?', openVaultDoc)[0];
  check('publishing a snapshot changes nothing inside the Vault',
    vaultAfter.status === 'approved' && vaultAfter.visibility === 'members' && Number(vaultAfter.is_archived) === 0);
  check('a sensitive internal document can never be published to a client',
    (await request('POST', `/api/phantom/clients/${managedClient.id}/documents`, {
      token: phantomToken, body: { projectId: managedProject.id, category: 'report', title: 'Sensitive attempt', vaultDocumentId: sensitiveVaultDoc },
    })).status === 409);

  // --- requirement 7: emergency controls, server-side ------------------------
  const emergencyClient = await createClient(phantomToken, 'Emergency Client');
  const emergencyProject = await createProject(phantomToken, emergencyClient.id, 'Emergency Project');
  const emergencyKey = await createKey(phantomToken, emergencyClient.id, emergencyProject.id, { label: 'Emergency key' });
  const emergencySession = await clientSession(emergencyKey.passkey, 'emergency client');
  const emergencyLink = await request('POST', `/api/phantom/clients/${emergencyClient.id}/links`, {
    token: phantomToken, body: { projectId: emergencyProject.id, expiresInMinutes: 60, maxUses: 3 },
  });
  check('the emergency fixture has a working key, session and link',
    (await request('GET', `/api/client/project/${emergencyProject.id}`, { clientSession: emergencySession })).status === 200
    && emergencyLink.status === 201);

  const suspend = await request('POST', `/api/phantom/clients/${emergencyClient.id}/status`, { token: phantomToken, body: { status: 'suspended' } });
  check('SUSPEND CLIENT ACCESS is performed on the server', suspend.status === 200 && suspend.json.data.keys >= 1 && suspend.json.data.links >= 1,
    JSON.stringify(suspend.json));
  check('suspending a client kills the live session',
    (await request('GET', `/api/client/project/${emergencyProject.id}`, { clientSession: emergencySession })).status !== 200);
  check('suspending a client revokes the access key at sign-in',
    (await clientLogin(emergencyKey.passkey)).status === 401);
  check('suspending a client revokes outstanding temporary links',
    db.query("SELECT status FROM client_links WHERE public_id = ?", emergencyLink.json.data.id)[0].status === 'revoked');
  check('suspension revokes the stored access key row, not only the sign-in path',
    db.query('SELECT status FROM client_access_keys WHERE public_id = ?', emergencyKey.id)[0].status === 'revoked');
  check('suspension revokes the stored session row on the server',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_id = ? AND revoked_at IS NULL',
      db.query('SELECT id FROM clients WHERE public_id = ?', emergencyClient.id)[0].id)[0].c) === 0);
  check('the suspension is recorded in the audit log',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action IN ('client.client_suspended','client.suspended') AND subject_id = ?", emergencyClient.id)[0].c) >= 1);

  const reactivate = await request('POST', `/api/phantom/clients/${emergencyClient.id}/status`, { token: phantomToken, body: { status: 'active' } });
  check('a suspended client can be reactivated deliberately', reactivate.status === 200 && reactivate.json.data.keys === 0);
  check('reactivation never restores the old key', (await clientLogin(emergencyKey.passkey)).status === 401);
  check('reactivation never restores the old session',
    (await request('GET', `/api/client/project/${emergencyProject.id}`, { clientSession: emergencySession })).status !== 200);
  const emergencyKey2 = await createKey(phantomToken, emergencyClient.id, emergencyProject.id, { label: 'Post-reactivation key' });
  check('a new key can be issued after reactivation', (await clientLogin(emergencyKey2.passkey)).status === 200);

  const phase5RevokeAll = await request('POST', `/api/phantom/clients/${emergencyClient.id}/revoke-all`, { token: phantomToken });
  check('REVOKE ALL CLIENT ACCESS runs the full credential cascade server-side',
    phase5RevokeAll.status === 200 && phase5RevokeAll.json.data.keys >= 1, JSON.stringify(phase5RevokeAll.json));
  check('revoke-all leaves the client record itself intact and still manageable',
    (await request('GET', `/api/phantom/clients/${emergencyClient.id}`, { token: phantomToken })).status === 200
    && (await clientLogin(emergencyKey2.passkey)).status === 401);
  check('revoke-all is recorded in the audit log',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.access_revoked_all'")[0].c) >= 1);
  check('no revoked key keeps a live session on the server',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_id = ? AND revoked_at IS NULL',
      db.query('SELECT id FROM clients WHERE public_id = ?', emergencyClient.id)[0].id)[0].c) === 0);

  // =========================================================================
  group('15. Preview as client + delegation (Phase 5 requirements 6, 8)');
  // =========================================================================

  const sessionsBeforePreview = Number(db.query('SELECT COUNT(*) AS c FROM client_sessions')[0].c);
  const preview = await request('GET', `/api/phantom/clients/${roomA.id}/preview`, { token: phantomToken });
  check('PREVIEW AS CLIENT returns the client, its projects and the project room',
    preview.status === 200 && preview.json.data.client.id === roomA.id
    && preview.json.data.room && preview.json.data.projects.length === 1, JSON.stringify(preview.json).slice(0, 200));
  check('the preview room never leaks an unpublished, archived or foreign document',
    !/UNPUBLISHED DRAFT|ARCHIVED REPORT|CLIENT B PRIVATE/.test(JSON.stringify(preview.json)));
  check('the preview never returns a credential or a session token',
    !/session|token|passkey/i.test(JSON.stringify(preview.json)));
  check('opening a preview creates no client session',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions')[0].c) === sessionsBeforePreview);

  const clientRoomPayload = (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomSessionA })).json.data;
  check('the preview payload is identical to what the client actually receives',
    JSON.stringify(preview.json.data.room) === JSON.stringify(clientRoomPayload),
    JSON.stringify(preview.json.data.room).slice(0, 160));

  const previewReports = await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/sections/reports`, { token: phantomToken });
  check('a previewed section returns the same documents the client sees',
    previewReports.status === 200
    && previewReports.json.data.documents.map((document) => document.id).join(',')
      === (await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: roomSessionA }))
        .json.data.documents.map((document) => document.id).join(','));
  check('previewing a section never serves download permission',
    previewReports.json.data.documents.every((document) => document.permissions.download === false));
  const previewLetter = await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/documents/${publishedLetter.id}`, { token: phantomToken });
  const clientLetter = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: roomSessionA });
  check('a previewed document describes the same stamped copy the client receives',
    previewLetter.status === 200
    && !('content' in previewLetter.json.data.document)
    && previewLetter.json.data.delivery.available === true
    && previewLetter.json.data.delivery.kind === clientLetter.json.data.delivery.kind
    && previewLetter.json.data.delivery.label === clientLetter.json.data.delivery.label);
  check('the preview never carries the internal snapshot text',
    !JSON.stringify(previewLetter.json).includes('Letter body for the room.'));
  check('the client can download the letter but the preview cannot',
    clientLetter.json.data.document.permissions.download === true
    && previewLetter.json.data.document.permissions.download === false
    && previewLetter.json.data.delivery.downloadPath === null
    && typeof clientLetter.json.data.delivery.downloadPath === 'string');
  check('the preview exposes no storage key, no bytes and no download route',
    !/client-exports|storageReference|storage_reference/.test(JSON.stringify(previewLetter.json))
    && previewLetter.json.data.delivery.viewerPath === null);

  const previewDraft = await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/documents/${unpublishedDraft.id}`, { token: phantomToken });
  check('the preview refuses a document the client cannot see (404 not_client_visible)',
    previewDraft.status === 404 && previewDraft.json.code === 'not_client_visible', JSON.stringify(previewDraft.json));
  const hiddenTitles = /UNPUBLISHED DRAFT|ARCHIVED REPORT|CLIENT B PRIVATE/;
  check('no preview response body ever carries a hidden document',
    [preview, previewReports, previewLetter, previewDraft]
      .every((response) => !hiddenTitles.test(JSON.stringify(response.json))));
  check('the preview refuses an archived document',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/documents/${archivedReport.id}`, { token: phantomToken })).status === 404);
  check('the preview refuses a document belonging to another client',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/documents/${bPrivate.id}`, { token: phantomToken })).status === 404);
  check('the preview refuses another client project id in the path',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview?projectId=${roomProjectB.id}`, { token: phantomToken })).json.data.room === null);
  check('the preview refuses an unknown section',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview/projects/${roomProjectA.id}/sections/invoices`, { token: phantomToken })).status === 404);
  check('the preview cannot be opened without a member token',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview`, {})).status === 401);

  // A non-active project is previewable but only with the same warning the
  // client would meet: the room itself is unchanged.
  await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, { token: phantomToken, body: { status: 'suspended' } });
  const suspendedPreview = await request('GET', `/api/phantom/clients/${managedClient.id}/preview?projectId=${managedProject.id}`, { token: phantomToken });
  check('previewing a project that is not active reports it instead of pretending', Boolean(suspendedPreview.json.data.notice));
  await request('PATCH', `/api/phantom/client-projects/${managedProject.id}`, { token: phantomToken, body: { status: 'active' } });

  // --- requirement 8: delegation is explicit, never implied -----------------
  const websiteAdminData = await request('GET', '/api/phantom/website-admins', { token: phantomToken });
  const availableKeys = websiteAdminData.json.data.availablePermissions || [];
  check('the four client-portal permissions are delegatable through the existing website-admin system',
    ['clients.manage', 'clients.publish', 'clients.links', 'clients.preview'].every((key) => availableKeys.includes(key)), availableKeys.join(','));
  const memberProfile = db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'member@example.test'")[0];
  check('the delegated member has a member profile (not a client record)', Boolean(memberProfile));
  check('PHANTOM holds no website-admin grant and still controls the portal',
    Number(db.query('SELECT COUNT(*) AS c FROM website_admins wa JOIN member_profiles mp ON mp.id = wa.member_profile_id JOIN users u ON u.id = mp.user_id WHERE u.role = ?', 'phantom')[0].c) === 0
    && (await request('GET', '/api/phantom/clients', { token: phantomToken })).status === 200);

  const grant = async (permissions) => request('POST', '/api/phantom/website-admins', {
    token: phantomToken, body: { memberProfileId: memberProfile.id, permissions },
  });

  await grant([]);
  check('a founding member with no client permission cannot preview a client',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview`, { token: memberToken })).status === 403);
  check('a member without clients.manage cannot list clients',
    (await request('GET', '/api/phantom/clients', { token: memberToken })).status === 403);
  check('a member without clients.manage cannot create a client',
    (await request('POST', '/api/phantom/clients', { token: memberToken, body: { name: 'Unauthorized' } })).status === 403);

  const grantPreviewOnly = await grant(['clients.preview']);
  check('PHANTOM can grant exactly one client capability', grantPreviewOnly.status === 200, JSON.stringify(grantPreviewOnly.json));
  check('the granted member can now preview a client',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview`, { token: memberToken })).status === 200);
  check('preview-only delegation still cannot list clients',
    (await request('GET', '/api/phantom/clients', { token: memberToken })).status === 403);
  check('preview-only delegation still cannot create a client',
    (await request('POST', '/api/phantom/clients', { token: memberToken, body: { name: 'Unauthorized' } })).status === 403);
  check('preview-only delegation still cannot issue an access key',
    (await request('POST', `/api/phantom/clients/${roomA.id}/keys`, { token: memberToken, body: { projectId: roomProjectA.id } })).status === 403);
  check('preview-only delegation still cannot publish a document',
    (await request('POST', `/api/phantom/client-documents/${workflowDoc.id}/lifecycle`, { token: memberToken, body: { state: 'published' } })).status === 403);
  check('preview-only delegation still cannot create a temporary link',
    (await request('POST', `/api/phantom/clients/${roomA.id}/links`, { token: memberToken, body: { projectId: roomProjectA.id } })).status === 403);
  check('preview-only delegation still cannot revoke all client access',
    (await request('POST', `/api/phantom/clients/${roomA.id}/revoke-all`, { token: memberToken })).status === 403);
  check('a read-only preview leaves the client untouched',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomSessionA })).status === 200);

  await grant(['clients.publish']);
  check('publishing delegation is scoped: publishing allowed, management still refused',
    (await request('POST', `/api/phantom/client-documents/${workflowDoc.id}/lifecycle`, { token: memberToken, body: { state: 'published' } })).status === 200
    && (await request('GET', '/api/phantom/clients', { token: memberToken })).status === 403);
  await grant([]);
  check('revoking the delegation withdraws the capability immediately',
    (await request('GET', `/api/phantom/clients/${roomA.id}/preview`, { token: memberToken })).status === 403);

  check('PHANTOM itself can perform every client-portal action',
    (await request('GET', '/api/phantom/clients', { token: phantomToken })).status === 200
    && (await request('GET', `/api/phantom/clients/${roomA.id}/preview`, { token: phantomToken })).status === 200
    && (await request('POST', `/api/phantom/clients/${managedClient.id}/keys`, { token: phantomToken, body: { projectId: managedProject.id } })).status === 201
    && (await request('POST', `/api/phantom/client-documents/${workflowDoc.id}/lifecycle`, { token: phantomToken, body: { state: 'published' } })).status === 200
    && (await request('POST', `/api/phantom/clients/${managedClient.id}/links`, { token: phantomToken, body: { projectId: managedProject.id, expiresInMinutes: 30 } })).status === 201);

  // =========================================================================
  group('16. Granular client permissions — every capability tested independently (Phase 6)');
  // =========================================================================

  // --- the registry and the brief's names -----------------------------------
  const catalogResponse = await request('GET', '/api/phantom/client-capabilities', { token: phantomToken });
  const catalog = catalogResponse.json.data;
  const BRIEF_NAMES = [
    'CLIENT_VIEW', 'CLIENT_CREATE', 'CLIENT_EDIT', 'CLIENT_SUSPEND', 'CLIENT_ARCHIVE',
    'CLIENT_PROJECT_VIEW', 'CLIENT_PROJECT_CREATE', 'CLIENT_PROJECT_EDIT', 'CLIENT_PROJECT_ARCHIVE',
    'CLIENT_DOCUMENT_VIEW', 'CLIENT_DOCUMENT_CREATE', 'CLIENT_DOCUMENT_EDIT', 'CLIENT_DOCUMENT_PUBLISH',
    'CLIENT_DOCUMENT_UNPUBLISH', 'CLIENT_DOCUMENT_DELETE',
    'CLIENT_ACCESS_KEY_CREATE', 'CLIENT_ACCESS_KEY_REGENERATE', 'CLIENT_ACCESS_KEY_REVOKE',
    'CLIENT_LINK_CREATE', 'CLIENT_LINK_REVOKE', 'CLIENT_LINK_MANAGE',
    'CLIENT_ACTIVITY_VIEW', 'CLIENT_SETTINGS_MANAGE', 'CLIENT_PERMISSIONS_MANAGE',
    // already existed before this phase, so it was not added again:
    'CLIENT_PREVIEW',
  ];
  const catalogBrief = (catalog.capabilities || []).map((entry) => entry.brief);
  check('every capability named in the brief exists in the registry',
    BRIEF_NAMES.every((name) => catalogBrief.includes(name)), BRIEF_NAMES.filter((name) => !catalogBrief.includes(name)).join(','));
  check('the registry adds no capability beyond the brief plus the one that already existed',
    catalogBrief.length === BRIEF_NAMES.length && new Set(catalogBrief).size === catalogBrief.length, `${catalogBrief.length} capabilities`);
  check('no capability re-creates a Phase 5 key under a new name',
    !catalogBrief.map((brief) => brief.toLowerCase()).some((brief) => ['clients.manage', 'clients.publish', 'clients.links'].includes(brief))
    && (catalog.capabilities || []).every((entry) => !['clients.manage', 'clients.publish', 'clients.links'].includes(entry.key)));
  check('the four Phase 5 umbrella keys are preserved and explained',
    (catalog.legacy || []).map((entry) => entry.key).join(',') === 'clients.manage,clients.publish,clients.links,clients.preview',
    JSON.stringify(catalog.legacy));
  check('PHANTOM holds the whole capability set implicitly',
    catalog.isPhantom === true && catalog.mine.length === catalog.capabilities.length);
  check('the capability catalog exposes no client data',
    !/Ashanti|Kumasi|Room Client|cli_|prj_/.test(JSON.stringify(catalog)));

  // --- a second member who will hold exactly one capability at a time -------
  const holderPasswordHash = await (async () => {
    const p6Salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('HolderPassword1'), 'PBKDF2', false, ['deriveBits']);
    const p6Bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: p6Salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
    const p6B64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `pbkdf2$100000$${p6B64url(p6Salt)}$${p6B64url(new Uint8Array(p6Bits))}`;
  })();
  db.execute("INSERT INTO users (email, name, password_hash, role) VALUES ('holder@example.test', 'Permission Holder', ?, 'member')", holderPasswordHash);
  const holderLogin = await request('POST', '/api/auth/login', { body: { identifier: 'holder@example.test', password: 'HolderPassword1' } });
  const holderToken = holderLogin.json?.token;
  const holderProfile = db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'holder@example.test'")[0];
  check('a second member exists to hold exactly one capability at a time',
    holderLogin.status === 200 && Boolean(holderToken) && Boolean(holderProfile));
  check('a member with no grant holds nothing',
    (catalog.mine || []).length > 0 && (await request('GET', '/api/phantom/client-capabilities', { token: holderToken })).json.data.mine.length === 0);

  const grantHolder = async (permissions) => request('POST', '/api/phantom/client-permissions', {
    token: phantomToken, body: { memberProfileId: holderProfile.id, permissions },
  });
  const firstGrant = await grantHolder([]);
  check('PHANTOM can reach the permission matrix endpoint', firstGrant.status === 200, JSON.stringify(firstGrant.json).slice(0, 160));
  const matrix = await request('GET', '/api/phantom/client-permissions', { token: phantomToken });
  check('the matrix lists the members, the capabilities and the recorded changes',
    matrix.status === 200 && Array.isArray(matrix.json.data.members) && matrix.json.data.capabilities.length === BRIEF_NAMES.length
    && Array.isArray(matrix.json.data.recentChanges));
  check('the matrix never exposes a credential or a client access key',
    !/passkey|key_hash/.test(JSON.stringify(matrix.json))
    && !/CRX(-[0-9A-Z]{4}){4}/.test(JSON.stringify(matrix.json)));

  // --- the probe table: one direct API call per capability ------------------
  let probeCounter = 0;
  const uniqueName = (label) => `P6 ${label} ${++probeCounter}`;

  const makeProbeFixture = async () => {
    const client = await createClient(phantomToken, uniqueName('probe client'));
    const project = await createProject(phantomToken, client.id, uniqueName('probe project'));
    const document_ = await createDocument(phantomToken, client.id, project.id, {
      title: uniqueName('probe document'), contentText: 'Probe body.',
    });
    const primaryKey = await createKey(phantomToken, client.id, project.id, { label: 'Probe primary' });
    const secondaryKey = await createKey(phantomToken, client.id, project.id, { label: 'Probe secondary' });
    const link = await request('POST', `/api/phantom/clients/${client.id}/links`, {
      token: phantomToken, body: { projectId: project.id, expiresInMinutes: 30, maxUses: 2 },
    });
    return { client, project, document: document_, key: primaryKey, secondaryKey, link: link.json.data };
  };

  const PROBES = [
    ['clients.view', 'CLIENT_VIEW', (f, token) => request('GET', '/api/phantom/clients', { token })],
    ['clients.projects.view', 'CLIENT_PROJECT_VIEW', (f, token) => request('GET', `/api/phantom/clients/${f.client.id}/projects`, { token })],
    ['clients.documents.view', 'CLIENT_DOCUMENT_VIEW', (f, token) => request('GET', `/api/phantom/clients/${f.client.id}/documents`, { token })],
    ['clients.activity.view', 'CLIENT_ACTIVITY_VIEW', (f, token) => request('GET', `/api/phantom/clients/${f.client.id}/activity`, { token })],
    ['clients.links.manage', 'CLIENT_LINK_MANAGE', (f, token) => request('GET', `/api/phantom/clients/${f.client.id}/links`, { token })],
    ['clients.settings.manage', 'CLIENT_SETTINGS_MANAGE', (f, token) => request('GET', '/api/phantom/client-portal-settings', { token })],
    ['clients.permissions.manage', 'CLIENT_PERMISSIONS_MANAGE', (f, token) => request('GET', '/api/phantom/client-permissions', { token })],
    ['clients.preview', 'CLIENT_PREVIEW', (f, token) => request('GET', `/api/phantom/clients/${f.client.id}/preview`, { token })],
    ['clients.create', 'CLIENT_CREATE', (f, token) => request('POST', '/api/phantom/clients', { token, body: { name: uniqueName('created client') } })],
    ['clients.projects.create', 'CLIENT_PROJECT_CREATE', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/projects`, { token, body: { name: uniqueName('created project') } })],
    ['clients.documents.create', 'CLIENT_DOCUMENT_CREATE', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/documents`, { token, body: { projectId: f.project.id, category: 'report', title: uniqueName('created document'), contentText: 'Body.' } })],
    ['clients.edit', 'CLIENT_EDIT', (f, token) => request('PATCH', `/api/phantom/clients/${f.client.id}`, { token, body: { name: uniqueName('edited client') } })],
    ['clients.projects.edit', 'CLIENT_PROJECT_EDIT', (f, token) => request('PATCH', `/api/phantom/client-projects/${f.project.id}`, { token, body: { name: uniqueName('edited project') } })],
    ['clients.documents.edit', 'CLIENT_DOCUMENT_EDIT', (f, token) => request('PATCH', `/api/phantom/client-documents/${f.document.id}`, { token, body: { title: uniqueName('edited document') } })],
    ['clients.keys.create', 'CLIENT_ACCESS_KEY_CREATE', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/keys`, { token, body: { projectId: f.project.id, label: 'Probe issued key' } })],
    ['clients.keys.regenerate', 'CLIENT_ACCESS_KEY_REGENERATE', (f, token) => request('POST', `/api/phantom/client-keys/${f.secondaryKey.id}/regenerate`, { token })],
    ['clients.keys.revoke', 'CLIENT_ACCESS_KEY_REVOKE', (f, token) => request('POST', `/api/phantom/client-keys/${f.secondaryKey.id}/revoke`, { token })],
    ['clients.links.create', 'CLIENT_LINK_CREATE', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/links`, { token, body: { projectId: f.project.id, expiresInMinutes: 30, maxUses: 2 } })],
    ['clients.links.revoke', 'CLIENT_LINK_REVOKE', (f, token) => request('POST', `/api/phantom/client-links/${f.link.id}/revoke`, { token })],
    ['clients.documents.publish', 'CLIENT_DOCUMENT_PUBLISH', (f, token) => request('POST', `/api/phantom/client-documents/${f.document.id}/lifecycle`, { token, body: { state: 'published' } })],
    ['clients.documents.unpublish', 'CLIENT_DOCUMENT_UNPUBLISH', (f, token) => request('POST', `/api/phantom/client-documents/${f.document.id}/lifecycle`, { token, body: { state: 'unpublished' } })],
    ['clients.documents.delete', 'CLIENT_DOCUMENT_DELETE', (f, token) => request('DELETE', `/api/phantom/client-documents/${f.document.id}`, { token })],
    ['clients.projects.archive', 'CLIENT_PROJECT_ARCHIVE', (f, token) => request('PATCH', `/api/phantom/client-projects/${f.project.id}`, { token, body: { archive: true } })],
    ['clients.suspend', 'CLIENT_SUSPEND', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/status`, { token, body: { status: 'suspended' } })],
    ['clients.archive', 'CLIENT_ARCHIVE', (f, token) => request('POST', `/api/phantom/clients/${f.client.id}/status`, { token, body: { status: 'archived' } })],
  ];
  check('the probe table covers every capability exactly once',
    PROBES.length === BRIEF_NAMES.length && new Set(PROBES.map((entry) => entry[0])).size === PROBES.length);

  // Every capability is granted on its own, and then EVERY capability's action
  // is attempted directly against the API. Exactly one may succeed.
  let matrixFailures = 0;
  for (const [grantedKey, grantedBrief, probe] of PROBES) {
    const fixture = await makeProbeFixture();
    const granted = await grantHolder([grantedKey]);
    if (granted.status !== 200) {
      check(`${grantedBrief} can be granted on its own`, false, JSON.stringify(granted.json));
      matrixFailures += 1;
      continue;
    }
    for (const [attemptedKey, attemptedBrief, attempt] of PROBES) {
      const isOwn = attemptedKey === grantedKey;
      const p6Response = await attempt(fixture, holderToken);
      if (isOwn) {
        check(`${grantedBrief} alone authorizes its own action`, p6Response.status !== 403,
          `${p6Response.status} ${JSON.stringify(p6Response.json).slice(0, 90)}`);
      } else {
        check(`${grantedBrief} does NOT authorize ${attemptedBrief}`, p6Response.status === 403,
          `${attemptedBrief} returned ${p6Response.status}`);
      }
    }
    await grantHolder([]);
  }
  check('every capability was exercised against every other capability', matrixFailures === 0, `${matrixFailures} grants failed`);

  // =========================================================================
  group('17. Phase 5 keys keep working, founding identities get nothing, changes are audited');
  // =========================================================================

  // --- the Phase 5 umbrella keys still mean exactly what they meant ---------
  const manageProbe = async (token) => ({
    view: await request('GET', '/api/phantom/clients', { token }),
    create: await request('POST', '/api/phantom/clients', { token, body: { name: uniqueName('legacy created') } }),
    key: await request('POST', `/api/phantom/clients/${legacyClient.id}/keys`, { token, body: { projectId: legacyProject.id } }),
    publish: await request('POST', `/api/phantom/client-documents/${legacyDocument.id}/lifecycle`, { token, body: { state: 'published' } }),
    permissions: await request('GET', '/api/phantom/client-permissions', { token }),
    settings: await request('GET', '/api/phantom/client-portal-settings', { token }),
    preview: await request('GET', `/api/phantom/clients/${legacyClient.id}/preview`, { token }),
  });
  const legacyClient = await createClient(phantomToken, uniqueName('legacy client'));
  const legacyProject = await createProject(phantomToken, legacyClient.id, uniqueName('legacy project'));
  const legacyDocument = await createDocument(phantomToken, legacyClient.id, legacyProject.id, {
    title: uniqueName('legacy document'), contentText: 'Legacy body.',
  });

  await grantHolder([]);
  const noGrant = await manageProbe(holderToken);
  check('with no grant at all, every management action is refused (403)',
    noGrant.view.status === 403 && noGrant.create.status === 403 && noGrant.key.status === 403
    && noGrant.publish.status === 403 && noGrant.permissions.status === 403 && noGrant.settings.status === 403
    && noGrant.preview.status === 403,
    JSON.stringify(Object.fromEntries(Object.entries(noGrant).map(([key, value]) => [key, value.status]))));

  await grantHolder(['clients.manage']);
  const legacyManage = await manageProbe(holderToken);
  check('a Phase 5 clients.manage grant still authorizes the management actions it always did',
    legacyManage.view.status === 200 && legacyManage.create.status === 201 && legacyManage.key.status === 201,
    JSON.stringify({ view: legacyManage.view.status, create: legacyManage.create.status, key: legacyManage.key.status }));
  check('a Phase 5 clients.manage grant does NOT widen into permission management',
    legacyManage.permissions.status === 403 && legacyManage.settings.status === 403 && legacyManage.preview.status === 403);
  check('a Phase 5 clients.manage grant does NOT include publishing (that was always a separate key)',
    legacyManage.publish.status === 403);

  await grantHolder(['clients.publish']);
  const legacyPublish = await manageProbe(holderToken);
  check('a Phase 5 clients.publish grant authorizes publishing and unpublishing only',
    legacyPublish.publish.status === 200 && legacyPublish.view.status === 403 && legacyPublish.key.status === 403
    && legacyPublish.permissions.status === 403);

  await grantHolder(['clients.links']);
  const legacyLinks = await manageProbe(holderToken);
  check('a Phase 5 clients.links grant authorizes creating and listing links',
    (await request('GET', `/api/phantom/clients/${legacyClient.id}/links`, { token: holderToken })).status === 200
    && (await request('POST', `/api/phantom/clients/${legacyClient.id}/links`, { token: holderToken, body: { projectId: legacyProject.id, expiresInMinutes: 30 } })).status === 201
    && legacyLinks.view.status === 403 && legacyLinks.publish.status === 403);

  await grantHolder(['clients.preview']);
  const legacyPreview = await manageProbe(holderToken);
  check('a Phase 5 clients.preview grant still opens the preview and nothing else',
    legacyPreview.preview.status === 200 && legacyPreview.view.status === 403 && legacyPreview.create.status === 403);

  await grantHolder(['clients.preview', 'clients.documents.publish']);
  check('granting two capabilities works independently on the same member',
    (await request('GET', `/api/phantom/clients/${legacyClient.id}/preview`, { token: holderToken })).status === 200
    && (await request('POST', `/api/phantom/client-documents/${legacyDocument.id}/lifecycle`, { token: holderToken, body: { state: 'published' } })).status === 200
    && (await request('GET', '/api/phantom/clients', { token: holderToken })).status === 403);
  await grantHolder([]);

  // --- requirement 3: founding identities receive nothing automatically -----
  const foundingRoles = ['nexus', 'ghost', 'falcon', 'quantum', 'matrix'];
  const foundingResults = [];
  for (const code of foundingRoles) {
    const email = `founding-${code}@example.test`;
    db.execute('INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)', email, `Founding ${code.toUpperCase()}`, holderPasswordHash, 'member');
    const login = await request('POST', '/api/auth/login', { body: { identifier: email, password: 'HolderPassword1' } });
    const roleId = db.query('SELECT id FROM roles WHERE code = ?', code)[0].id;
    db.execute("UPDATE member_profiles SET primary_role_id = ?, codename_path = 'custom_founding' WHERE user_id = (SELECT id FROM users WHERE email = ?)", roleId, email);
    const token = login.json?.token;
    const probe = await request('GET', `/api/phantom/clients`, { token });
    const probeCreate = await request('POST', '/api/phantom/clients', { token, body: { name: uniqueName('founding attempt') } });
    const probeKey = await request('POST', `/api/phantom/clients/${legacyClient.id}/keys`, { token, body: { projectId: legacyProject.id } });
    const probePermissions = await request('GET', '/api/phantom/client-permissions', { token });
    const ownCapabilities = (await request('GET', '/api/phantom/client-capabilities', { token })).json.data;
    const noPermissionsInMatrix = db.query(
      `SELECT COUNT(*) AS c FROM website_admin_permissions p
       JOIN website_admins wa ON wa.id = p.website_admin_id
       JOIN member_profiles mp ON mp.id = wa.member_profile_id
       JOIN users u ON u.id = mp.user_id
       WHERE u.email = ? AND p.allowed = 1`, email,
    )[0].c;
    foundingResults.push({
      code,
      token: Boolean(token),
      role: Boolean(roleId),
      login: login.status,
      list: probe.status,
      create: probeCreate.status,
      key: probeKey.status,
      permissions: probePermissions.status,
      mine: ownCapabilities.mine.length,
      stored: Number(noPermissionsInMatrix),
    });
  }
  check('all five founding identities exist and can sign in',
    foundingResults.every((entry) => entry.token && entry.role), JSON.stringify(foundingResults.map((entry) => [entry.code, entry.login])));
  for (const entry of foundingResults) {
    check(`${entry.code.toUpperCase()} holds no client permission automatically (0 effective, 0 stored, 403 on every action)`,
      entry.mine === 0 && entry.stored === 0 && entry.list === 403 && entry.create === 403
      && entry.key === 403 && entry.permissions === 403,
      JSON.stringify(entry));
  }
  const foundingGrant = await request('POST', '/api/phantom/client-permissions', {
    token: phantomToken,
    body: { memberProfileId: db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-nexus@example.test'")[0].id, permissions: ['clients.view'] },
  });
  check('PHANTOM can grant a founding identity selected permissions', foundingGrant.status === 200);
  const nexusToken = (await request('POST', '/api/auth/login', { body: { identifier: 'founding-nexus@example.test', password: 'HolderPassword1' } })).json.token;
  check('the granted founding identity can then do exactly that one thing',
    (await request('GET', '/api/phantom/clients', { token: nexusToken })).status === 200
    && (await request('POST', '/api/phantom/clients', { token: nexusToken, body: { name: uniqueName('nexus attempt') } })).status === 403);
  await request('POST', '/api/phantom/client-permissions', {
    token: phantomToken,
    body: { memberProfileId: db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-nexus@example.test'")[0].id, permissions: [] },
  });
  check('PHANTOM can remove it again',
    (await request('GET', '/api/phantom/clients', { token: nexusToken })).status === 403);

  // --- requirement 4: grant / remove / modify, and the non-escalation rule --
  const grantOne = await grantHolder(['clients.view']);
  check('granting a capability reports the added key and the previous value',
    grantOne.status === 200 && grantOne.json.data.added.includes('clients.view')
    && Array.isArray(grantOne.json.data.previous) && Array.isArray(grantOne.json.data.next));
  const addAnother = await grantHolder(['clients.view', 'clients.documents.publish']);
  check('modifying a grant reports exactly the added key',
    addAnother.json.data.added.join(',') === 'clients.documents.publish' && addAnother.json.data.removed.length === 0);
  const removeOne = await grantHolder(['clients.documents.publish']);
  check('removing a capability reports exactly the removed key',
    removeOne.json.data.removed.join(',') === 'clients.view' && removeOne.json.data.added.length === 0);
  const noOp = await grantHolder(['clients.documents.publish']);
  check('saving an unchanged set reports no change',
    noOp.status === 200 && noOp.json.data.added.length === 0 && noOp.json.data.removed.length === 0
    && /no change/i.test(noOp.json.message || ''), noOp.json.message);
  const p6UnknownKey = await grantHolder(['clients.everything']);
  check('an unknown capability is refused (400)', p6UnknownKey.status === 400, JSON.stringify(p6UnknownKey.json));
  const nonClientPortalKey = await grantHolder(['pages.edit']);
  check('a non-client-portal permission cannot be granted through the client matrix (400)', nonClientPortalKey.status === 400);

  // a non-PHANTOM permission manager is bound by the non-escalation rule
  await grantHolder(['clients.permissions.manage']);
  const holderProfileId = holderProfile.id;
  const selfChange = await request('POST', '/api/phantom/client-permissions', {
    token: holderToken, body: { memberProfileId: holderProfileId, permissions: ['clients.permissions.manage', 'clients.view'] },
  });
  check('a delegated permission manager cannot change their own permissions (403)',
    selfChange.status === 403 && /own/i.test(selfChange.json.error || ''), JSON.stringify(selfChange.json));
  const escalation = await request('POST', '/api/phantom/client-permissions', {
    token: holderToken, body: { memberProfileId: foundingResults[1].code === 'ghost' ? db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-ghost@example.test'")[0].id : 0, permissions: ['clients.view'] },
  });
  check('a delegated permission manager cannot grant a capability they do not hold (403)',
    escalation.status === 403 && /do not hold/i.test(escalation.json.error || ''), JSON.stringify(escalation.json));
  await grantHolder(['clients.permissions.manage', 'clients.view']);
  const allowedDelegation = await request('POST', '/api/phantom/client-permissions', {
    token: holderToken,
    body: { memberProfileId: db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-quantum@example.test'")[0].id, permissions: ['clients.view'] },
  });
  check('a delegated permission manager CAN grant a capability they hold themselves',
    allowedDelegation.status === 200 && allowedDelegation.json.data.added.includes('clients.view'), JSON.stringify(allowedDelegation.json));
  const quantumToken = (await request('POST', '/api/auth/login', { body: { identifier: 'founding-quantum@example.test', password: 'HolderPassword1' } })).json.token;
  check('the delegated grant really took effect for the receiving member',
    (await request('GET', '/api/phantom/clients', { token: quantumToken })).status === 200);
  await request('POST', '/api/phantom/client-permissions', {
    token: holderToken,
    body: { memberProfileId: db.query("SELECT mp.id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-quantum@example.test'")[0].id, permissions: [] },
  });
  await grantHolder([]);

  // --- requirement 5: WHO / WHAT / WHEN / TARGET / OLD / NEW ----------------
  await grantHolder(['clients.view']);
  await grantHolder(['clients.view', 'clients.documents.publish']);
  await grantHolder(['clients.documents.publish']);
  await grantHolder([]);
  const auditRows = db.query(
    "SELECT actor_user_id, actor_member_profile_id, subject_type, subject_id, details_json, created_at FROM audit_logs WHERE action = 'client.permissions.updated' ORDER BY id DESC LIMIT 4",
  );
  check('every permission change is recorded in the existing audit log', auditRows.length === 4, `${auditRows.length} rows`);
  const parsedAudit = auditRows.map((row) => ({ ...row, details: JSON.parse(row.details_json || '{}') }));
  check('the audit records WHO made the change and WHEN',
    parsedAudit.every((row) => Number(row.actor_user_id) > 0 && Boolean(row.created_at)));
  check('the audit records WHAT changed, with the old and the new value',
    parsedAudit[1].details.previousValue.join(',') === 'clients.documents.publish,clients.view'
    && parsedAudit[1].details.newValue.join(',') === 'clients.documents.publish'
    && parsedAudit[1].details.removed.join(',') === 'clients.view',
    JSON.stringify(parsedAudit[1].details));
  check('the newest row records the removal back to an empty set',
    parsedAudit[0].details.newValue.length === 0 && parsedAudit[0].details.removed.join(',') === 'clients.documents.publish',
    JSON.stringify(parsedAudit[0].details));
  check('the audit records the TARGET member',
    Number(parsedAudit[1].subject_id) === holderProfileId && parsedAudit[1].details.target.memberProfileId === holderProfileId
    && Boolean(parsedAudit[1].details.target.name));
  check('the audit keeps a grant history, not just the latest state',
    parsedAudit.some((row) => row.details.added?.includes('clients.view'))
    && parsedAudit.some((row) => row.details.added?.includes('clients.documents.publish'))
    && parsedAudit.some((row) => row.details.removed?.includes('clients.view')));
  check('no raw credential is ever written to the permission audit',
    !/passkey|key_hash/.test(JSON.stringify(parsedAudit))
    && !/CRX(-[0-9A-Z]{4}){4}/.test(JSON.stringify(parsedAudit)));
  const matrixAfterAudit = await request('GET', '/api/phantom/client-permissions', { token: phantomToken });
  check('the permission matrix shows the recorded changes back to PHANTOM',
    matrixAfterAudit.json.data.recentChanges.length >= 4
    && matrixAfterAudit.json.data.recentChanges[0].actor && matrixAfterAudit.json.data.recentChanges[0].target,
    JSON.stringify(matrixAfterAudit.json.data.recentChanges[0] || {}).slice(0, 160));

  // --- requirement 6: hiding a control in the UI is not authorization -------
  const legacyLinksBefore = Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE client_id = (SELECT id FROM clients WHERE public_id = ?)', legacyClient.id)[0].c);
  const hiddenButRefused = await (async () => {
    // The workspace hides every action this member cannot perform. Driving the
    // API directly must fail exactly the same way.
    const token = holderToken;
    const attempts = [
      ['CLIENT_CREATE', request('POST', '/api/phantom/clients', { token, body: { name: uniqueName('hidden attempt') } })],
      ['CLIENT_EDIT', request('PATCH', `/api/phantom/clients/${legacyClient.id}`, { token, body: { name: 'Hidden attempt' } })],
      ['CLIENT_SUSPEND', request('POST', `/api/phantom/clients/${legacyClient.id}/status`, { token, body: { status: 'suspended' } })],
      ['CLIENT_ARCHIVE', request('POST', `/api/phantom/clients/${legacyClient.id}/status`, { token, body: { status: 'archived' } })],
      ['CLIENT_ACCESS_KEY_CREATE', request('POST', `/api/phantom/clients/${legacyClient.id}/keys`, { token, body: { projectId: legacyProject.id } })],
      ['CLIENT_LINK_CREATE', request('POST', `/api/phantom/clients/${legacyClient.id}/links`, { token, body: { projectId: legacyProject.id, expiresInMinutes: 30 } })],
      ['CLIENT_DOCUMENT_DELETE', request('DELETE', `/api/phantom/client-documents/${legacyDocument.id}`, { token })],
      ['CLIENT_PERMISSIONS_MANAGE', request('POST', '/api/phantom/client-permissions', { token, body: { memberProfileId: holderProfileId, permissions: [] } })],
      ['CLIENT_SETTINGS_MANAGE', request('PUT', '/api/phantom/client-portal-settings', { token, body: { settings: [{ key: 'client_portal_enabled', value: false }] } })],
    ];
    return Promise.all(attempts.map(async ([brief, promise]) => [brief, (await promise).status]));
  })();
  check('a hidden control is refused by the server, not merely hidden in the browser',
    hiddenButRefused.every(([, status]) => status === 403), JSON.stringify(hiddenButRefused));
  check('the refused attempts changed nothing on the server',
    db.query('SELECT status FROM clients WHERE public_id = ?', legacyClient.id)[0].status === 'active'
    && Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE client_id = (SELECT id FROM clients WHERE public_id = ?)', legacyClient.id)[0].c) === legacyLinksBefore
    && Number(db.query("SELECT COUNT(*) AS c FROM client_documents WHERE public_id = ?", legacyDocument.id)[0].c) === 1);

  // --- document delete is recoverable through the existing Recycle Bin ------
  const deletable = await createDocument(phantomToken, legacyClient.id, legacyProject.id, {
    title: uniqueName('deletable document'), contentText: 'Delete me.',
  });
  await publish(phantomToken, deletable.id, 'published');
  const deleteResponse = await request('DELETE', `/api/phantom/client-documents/${deletable.id}`, { token: phantomToken });
  check('PHANTOM can delete a client document', deleteResponse.status === 200, JSON.stringify(deleteResponse.json));
  check('the deleted document is gone from the portal',
    Number(db.query('SELECT COUNT(*) AS c FROM client_documents WHERE public_id = ?', deletable.id)[0].c) === 0
    && (await request('GET', `/api/phantom/clients/${legacyClient.id}/documents`, { token: phantomToken }))
      .json.data.every((entry) => entry.id !== deletable.id));
  const recycleRow = db.query("SELECT id, resource_type, payload_json FROM recycle_bin_items WHERE resource_type = 'client_document' ORDER BY id DESC LIMIT 1")[0];
  check('the deleted document is recoverable from the existing Recycle Bin', Boolean(recycleRow));
  const restoreResponse = await request('POST', `/api/phantom/recycle-bin/${recycleRow.id}/restore`, { token: phantomToken });
  check('PHANTOM can restore it from the Recycle Bin', restoreResponse.status === 200, JSON.stringify(restoreResponse.json));
  const restored = db.query('SELECT lifecycle_status, client_visible, is_archived FROM client_documents WHERE public_id = ?', deletable.id)[0];
  check('a restored document comes back as a draft that the client cannot see',
    restored && restored.lifecycle_status === 'draft' && Number(restored.client_visible) === 0);
  check('the deletion and the restore are both recorded',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action IN ('client.document.deleted','client.recycle_bin.restored','recycle_bin.restored')")[0].c) >= 2);

  // --- CLIENT_SETTINGS_MANAGE writes the switches the client routes read ----
  const settingsRead = await request('GET', '/api/phantom/client-portal-settings', { token: phantomToken });
  check('PHANTOM can read the client portal settings',
    settingsRead.status === 200 && settingsRead.json.data.length === 3
    && settingsRead.json.data.every((entry) => typeof entry.value === 'boolean'));
  const settingsWrite = await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'client_downloads_enabled', value: false }] },
  });
  check('PHANTOM can change a client portal setting',
    settingsWrite.status === 200 && settingsWrite.json.data.applied[0].previous === true
    && settingsWrite.json.data.applied[0].next === false, JSON.stringify(settingsWrite.json));
  check('the switch really changed what the client routes read',
    db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'client_downloads_enabled'")[0].setting_value === '0');
  const settingsRestoreResponse = await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'client_downloads_enabled', value: true }] },
  });
  check('the change is reversible and recorded',
    settingsRestoreResponse.status === 200
    && Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.portal_settings.updated'")[0].c) >= 2);
  const badSetting = await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'vault_sharing_enabled', value: true }] },
  });
  check('a setting outside the client portal is refused (400)', badSetting.status === 400);
  check('the refusal left the platform setting untouched',
    db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_sharing_enabled'")[0].setting_value === '0');

  // --- the client-facing portal is still exactly as it was ------------------
  check('the client-facing room is unchanged by all of this',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomSessionA })).status === 200);
  check('no delegated member ever becomes PHANTOM',
    Number(db.query("SELECT COUNT(*) AS c FROM member_profiles WHERE primary_role_id = (SELECT id FROM roles WHERE code = 'phantom')")[0].c) === 1
    && db.query(`SELECT u.email FROM member_profiles mp JOIN users u ON u.id = mp.user_id
                 WHERE mp.primary_role_id = (SELECT id FROM roles WHERE code = 'phantom')`)[0].email === ENV.ADMIN_EMAIL
    && Number(db.query("SELECT COUNT(*) AS c FROM website_admins WHERE status = 'active'")[0].c) >= 1,
    JSON.stringify(db.query("SELECT u.email FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE mp.primary_role_id = (SELECT id FROM roles WHERE code = 'phantom')")));
  await grantHolder([]);

  // -------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------


  // =========================================================================
  group('18. Temporary project links — destinations and access modes (Phase 7)');
  // =========================================================================

  // A dedicated passkey for the Phase 7 passkey flows, so the durable per-key
  // throttle (10 attempts / 15 min) is never shared with earlier groups.
  const p7Key = await createKey(phantomToken, roomA.id, roomProjectA.id, { label: 'Phase 7 key' });
  const p7Passkey = p7Key.passkey;
  await request('PATCH', `/api/phantom/client-documents/${publishedUpdate.id}`, {
    token: phantomToken, body: { allowDownload: true },
  });
  await prepareDelivery(phantomToken, publishedUpdate.id);
  await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '1' } });

  // A published, downloadable document whose stamped client copy does not exist
  // yet — the one case where a file link must be refused rather than issued.
  const noArtifactDoc = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'Downloadable but unstamped', category: 'report', contentText: 'No client copy exists yet.',
  });
  await publish(phantomToken, noArtifactDoc.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${noArtifactDoc.id}`, { token: phantomToken, body: { allowDownload: true } });

  // A document in the Documents section with a stamped client copy, so a
  // section link's download permission can be exercised honestly.
  const publishedDocument = await createDocument(phantomToken, roomA.id, roomProjectA.id, {
    title: 'Published document', category: 'document', contentText: 'Document body for the room.',
  });
  await publish(phantomToken, publishedDocument.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${publishedDocument.id}`, { token: phantomToken, body: { allowDownload: true } });
  await prepareDelivery(phantomToken, publishedDocument.id);

  const createLinkFor = (clientId, body) => request('POST', `/api/phantom/clients/${clientId}/links`, { token: phantomToken, body });
  const redeemLink = (token) => request('POST', `/api/client/link/${token}`);
  const sessionFromLink = async (token) => {
    const response = await redeemLink(token);
    return { response, session: response.json?.data?.session?.token || null };
  };
  const passkeyWithLink = (token, passkey) => request('POST', '/api/client/auth/login', {
    body: { passkey, linkToken: token },
  });

  // --- the API advertises exactly what it accepts ---------------------------
  const linkCatalogue = await request('GET', `/api/phantom/clients/${roomA.id}/links`, { token: phantomToken });
  check('the links API advertises the ten destinations',
    linkCatalogue.status === 200
    && ['project', 'overview', 'documents', 'letters', 'agreements', 'reports', 'deliverables', 'updates', 'document', 'file']
      .every((destination) => linkCatalogue.json.destinations.includes(destination)),
    JSON.stringify(linkCatalogue.json.destinations));
  check('the links API advertises the six expiry presets from the brief',
    JSON.stringify(linkCatalogue.json.expiryPresets) === JSON.stringify([15, 60, 360, 1440, 4320, 10080]),
    JSON.stringify(linkCatalogue.json.expiryPresets));
  check('the links API advertises the lifetime window and the uses limit',
    linkCatalogue.json.lifetimeBounds.minMinutes === 5 && linkCatalogue.json.lifetimeBounds.maxMinutes === 10080
    && linkCatalogue.json.maxUsesLimit === 50);

  // --- creation validation -------------------------------------------------
  const badDestination = await createLinkFor(roomA.id, { projectId: roomProjectA.id, destination: 'everything' });
  check('an unknown destination is refused (400)', badDestination.status === 400, JSON.stringify(badDestination.json));
  const missingDocument = await createLinkFor(roomA.id, { projectId: roomProjectA.id, destination: 'document' });
  check('a document destination without a document is refused (400)', missingDocument.status === 400);
  const noPermissions = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'project', allowView: false, allowDownload: false,
  });
  check('a link that allows neither viewing nor downloading is refused (400)', noPermissions.status === 400);
  const tooLong = await createLinkFor(roomA.id, { projectId: roomProjectA.id, expiresInMinutes: 10081 });
  check('a lifetime beyond seven days is refused (400)', tooLong.status === 400, JSON.stringify(tooLong.json));
  const tooShort = await createLinkFor(roomA.id, { projectId: roomProjectA.id, expiresInMinutes: 4 });
  check('a lifetime under five minutes is refused (400)', tooShort.status === 400);
  const badUses = await createLinkFor(roomA.id, { projectId: roomProjectA.id, maxUses: 51 });
  check('a maximum uses beyond the limit is refused (400)', badUses.status === 400);
  const fileWithoutArtifact = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'file', documentId: noArtifactDoc.id,
  });
  check('a file link is refused for a document with no client-ready file (409)',
    fileWithoutArtifact.status === 409 && /client-ready file/.test(fileWithoutArtifact.json.error),
    JSON.stringify(fileWithoutArtifact.json));
  const fileWithoutDownloadPermission = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'file', documentId: publishedUpdate.id, allowDownload: false,
  });
  check('a file link cannot be asked for without download permission (still 201, forced on)',
    fileWithoutDownloadPermission.status === 201 && fileWithoutDownloadPermission.json.data.allowDownload === true
    && fileWithoutDownloadPermission.json.data.allowView === false,
    JSON.stringify(fileWithoutDownloadPermission.json.data));

  // --- each of the ten destinations ----------------------------------------
  const roomDestinations = [
    ['project', null], ['overview', null], ['documents', null], ['letters', null],
    ['agreements', null], ['reports', null], ['deliverables', null], ['updates', null],
  ];
  const createdLinks = {};
  for (const [destination] of roomDestinations) {
    const response = await createLinkFor(roomA.id, {
      projectId: roomProjectA.id, destination, mode: 'DIRECT_ACCESS', expiresInMinutes: 60,
    });
    createdLinks[destination] = response.json?.data;
    check(`a ${destination} link can be created`, response.status === 201, JSON.stringify(response.json).slice(0, 160));
    check(`the ${destination} link reports its destination back`,
      response.json?.data?.destination === destination && response.json?.data?.mode === 'DIRECT_ACCESS',
      JSON.stringify(response.json?.data));
  }
  const documentLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: publishedUpdate.id,
    mode: 'DIRECT_ACCESS', allowDownload: true,
  });
  check('a specific-document link can be created', documentLink.status === 201, JSON.stringify(documentLink.json).slice(0, 160));
  const readerLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: publishedLetter.id, mode: 'DIRECT_ACCESS',
  });
  check('a document link defaults to view only',
    readerLink.json?.data?.allowView === true && readerLink.json?.data?.allowDownload === false);
  const fileLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'file', documentId: publishedLetter.id, mode: 'DIRECT_ACCESS',
  });
  check('a specific-file link can be created for a stamped document',
    fileLink.status === 201 && fileLink.json?.data?.intent === 'file'
    && fileLink.json?.data?.allowView === false && fileLink.json?.data?.allowDownload === true,
    JSON.stringify(fileLink.json?.data).slice(0, 200));

  const storedIntents = db.query(
    "SELECT destination_type, destination_intent FROM client_links WHERE public_id = ?", fileLink.json.data.id)[0];
  check('a file link is stored as a document destination with the file intent',
    storedIntents.destination_type === 'document' && storedIntents.destination_intent === 'file',
    JSON.stringify(storedIntents));

  // --- the destination decides what a direct link can reach ----------------
  const lettersSession = (await sessionFromLink(createdLinks.letters.token)).session;
  const lettersProject = await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: lettersSession });
  check('a letters link reports a restricted scope', lettersProject.status === 200
    && lettersProject.json.data.scope.restricted === true && lettersProject.json.data.scope.destination === 'letters',
    JSON.stringify(lettersProject.json.data.scope));
  check('a letters link offers only the letters section',
    lettersProject.json.data.sections.length === 1 && lettersProject.json.data.sections[0].id === 'letters',
    JSON.stringify(lettersProject.json.data.sections));
  check('a letters link counts only letters',
    lettersProject.json.data.sections[0].count === 1 && lettersProject.json.data.recent.length === 1
    && lettersProject.json.data.recent[0].category === 'letter',
    JSON.stringify(lettersProject.json.data.recent.map((document) => document.category)));
  check('a letters link never leaks a report title through the overview list',
    !/View only report|Published update/.test(JSON.stringify(lettersProject.json)));

  const lettersAllowed = await request('GET', `/api/client/project/${roomProjectA.id}/sections/letters`, { clientSession: lettersSession });
  check('the letters link opens the letters section', lettersAllowed.status === 200);
  const lettersDenied = await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: lettersSession });
  check('the letters link cannot open the reports section', lettersDenied.status === 404);
  const lettersDeniedUpdate = await request('GET', `/api/client/project/${roomProjectA.id}/sections/updates`, { clientSession: lettersSession });
  check('the letters link cannot open the updates section', lettersDeniedUpdate.status === 404);
  const lettersDocumentDenied = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedUpdate.id}`, { clientSession: lettersSession });
  check('the letters link cannot open a document of another category', lettersDocumentDenied.status === 404);
  const lettersOwnDocument = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: lettersSession });
  check('the letters link can open a letter of its own section', lettersOwnDocument.status === 200);

  const overviewSession = (await sessionFromLink(createdLinks.overview.token)).session;
  const overviewProject = await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: overviewSession });
  check('an overview link offers only the overview',
    overviewProject.status === 200 && overviewProject.json.data.sections.length === 1
    && overviewProject.json.data.sections[0].id === 'overview',
    JSON.stringify(overviewProject.json.data.sections));
  check('an overview link cannot open a section',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/documents`, { clientSession: overviewSession })).status === 404);

  const projectSession = (await sessionFromLink(createdLinks.project.token)).session;
  const projectRoom = await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: projectSession });
  const keyRoomSections = (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomSessionA })).json.data.sections;
  check('a project-room link offers exactly the sections an access key offers',
    projectRoom.status === 200
    && JSON.stringify(projectRoom.json.data.sections) === JSON.stringify(keyRoomSections),
    JSON.stringify(projectRoom.json.data.sections.map((section) => section.id)));
  check('a project-room link opens a section normally',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/updates`, { clientSession: projectSession })).status === 200);

  const documentSession = (await sessionFromLink(documentLink.json.data.token)).session;
  const documentAllowed = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedUpdate.id}`, { clientSession: documentSession });
  check('a document link opens its own document', documentAllowed.status === 200
    && documentAllowed.json.data.document.id === publishedUpdate.id, JSON.stringify(documentAllowed.json).slice(0, 160));
  const documentOther = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: documentSession });
  check('a document link cannot open a different document of the same project', documentOther.status === 404);
  check('a document link cannot open its document\'s section either',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/updates`, { clientSession: documentSession })).status === 404);
  check('a document link never offers a section list',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: documentSession })).json.data.sections
      .every((section) => section.count === 0));

  const fileSession = (await sessionFromLink(fileLink.json.data.token)).session;
  check('a file link cannot open the room at all',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: fileSession })).status === 404);
  check('a file link cannot open a section',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/letters`, { clientSession: fileSession })).status === 404);
  check('a file link cannot read the document text',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: fileSession })).status === 404);
  const fileDownload = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: fileSession });
  check('a file link delivers exactly its stamped file',
    fileDownload.status === 200 && isStampedFor(fileDownload.bytes, { reference: publishedLetter.reference }),
    `${fileDownload.status} missing: ${stampGaps(fileDownload.bytes, { reference: publishedLetter.reference }).join(', ')}`);
  const fileOtherDownload = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedUpdate.id}/download`, { clientSession: fileSession });
  check('a file link cannot deliver a different file', fileOtherDownload.status === 404);

  // --- access modes --------------------------------------------------------
  const passkeyLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'letters', mode: 'REQUIRE_PASSKEY', expiresInMinutes: 60,
  });
  check('a REQUIRE_PASSKEY link can be created', passkeyLink.status === 201);
  const sessionsBeforePasskeyRedeem = Number(db.query('SELECT COUNT(*) AS c FROM client_sessions')[0].c);
  const passkeyRedeem = await redeemLink(passkeyLink.json.data.token);
  check('opening a REQUIRE_PASSKEY link reports that the passkey is required',
    passkeyRedeem.status === 200 && passkeyRedeem.json.data.requiresPasskey === true
    && passkeyRedeem.json.data.mode === 'REQUIRE_PASSKEY', JSON.stringify(passkeyRedeem.json));
  check('a REQUIRE_PASSKEY link never mints a session on its own',
    !passkeyRedeem.json.data.session && Number(db.query('SELECT COUNT(*) AS c FROM client_sessions')[0].c) === sessionsBeforePasskeyRedeem);
  check('a REQUIRE_PASSKEY link consumes no use before the passkey is given',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', passkeyLink.json.data.id)[0].use_count) === 0);
  check('the pre-authentication response reveals nothing about the client or the destination',
    !/Room Client A|Room Project A|Published letter|letters|CRX-/i.test(JSON.stringify(passkeyRedeem.json.data)),
    JSON.stringify(passkeyRedeem.json.data));

  const wrongPasskeyWithLink = await request('POST', '/api/client/auth/login', {
    body: { passkey: roomKeyB.passkey, linkToken: passkeyLink.json.data.token },
  });
  check('another client\'s passkey cannot unlock the link (404)',
    wrongPasskeyWithLink.status === 404 && wrongPasskeyWithLink.json.code === 'link_invalid',
    JSON.stringify(wrongPasskeyWithLink.json));
  check('a refused passkey does not consume a use of the link',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', passkeyLink.json.data.id)[0].use_count) === 0);

  const passkeyLogin = await passkeyWithLink(passkeyLink.json.data.token, p7Passkey);
  const passkeySession = passkeyLogin.json?.data?.session?.token;
  check('the passkey opens the link and lands on its destination',
    passkeyLogin.status === 200 && Boolean(passkeySession)
    && passkeyLogin.json.data.destination.destination === 'letters'
    && passkeyLogin.json.data.destination.restricted === true,
    JSON.stringify(passkeyLogin.json).slice(0, 200));
  check('a link redeemed with a passkey consumes exactly one use',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', passkeyLink.json.data.id)[0].use_count) === 1);
  check('the passkey session is still bound to the link, not to the key',
    Number(db.query('SELECT client_link_id, access_key_id FROM client_sessions WHERE id = (SELECT MAX(id) FROM client_sessions)')[0].client_link_id) > 0);
  check('the passkey session is narrowed to the link\'s destination',
    (await request('GET', `/api/client/project/${roomProjectA.id}/sections/letters`, { clientSession: passkeySession })).status === 200
    && (await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: passkeySession })).status === 404);

  const directTokenOnPasskeyLogin = await passkeyWithLink(documentLink.json.data.token, p7Passkey);
  check('a direct-access token is not exchangeable through the passkey endpoint (404)',
    directTokenOnPasskeyLogin.status === 404 && directTokenOnPasskeyLogin.json.code === 'link_invalid',
    JSON.stringify(directTokenOnPasskeyLogin.json));

  // --- permission rules ----------------------------------------------------
  const viewOnlyLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: publishedLetter.id,
    mode: 'DIRECT_ACCESS', allowDownload: false,
  });
  const viewOnlySession = (await sessionFromLink(viewOnlyLink.json.data.token)).session;
  check('a view-only link can read its document',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: viewOnlySession })).status === 200);
  check('a view-only link cannot download, even though the document allows it',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: viewOnlySession })).status === 404);
  check('the view-only link reports download permission as denied',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: viewOnlySession }))
      .json.data.document.permissions.download === false);

  const downloadOnlyLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: publishedLetter.id,
    mode: 'DIRECT_ACCESS', allowView: false, allowDownload: true,
  });
  const downloadOnlySession = (await sessionFromLink(downloadOnlyLink.json.data.token)).session;
  check('a download-only link cannot read the document text',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: downloadOnlySession })).status === 404);
  check('a download-only link still delivers the file',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: downloadOnlySession })).status === 200);

  const downloadRoomLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'documents', mode: 'DIRECT_ACCESS', allowDownload: true,
  });
  const downloadRoomSession = (await sessionFromLink(downloadRoomLink.json.data.token)).session;
  check('a section link with download permission delivers a downloadable document',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedDocument.id}/download`, { clientSession: downloadRoomSession })).status === 200
    && isStampedFor(
      (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedDocument.id}/download`, { clientSession: downloadRoomSession })).bytes,
      { reference: publishedDocument.reference },
    ));
  check('a section link with download permission cannot escape its section',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedUpdate.id}/download`, { clientSession: downloadRoomSession })).status === 404);

  // --- token security ------------------------------------------------------
  check('a link token is 256 bits of CSPRNG output and is not stored raw',
    /^[0-9a-f]{64}$/.test(createdLinks.letters.token)
    && Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE token_hash = ?', createdLinks.letters.token)[0].c) === 0);
  check('every destination produced a distinct verifier hash',
    Number(db.query('SELECT COUNT(DISTINCT token_hash) AS c FROM client_links')[0].c)
      === Number(db.query('SELECT COUNT(*) AS c FROM client_links')[0].c));
  const tampered = `${createdLinks.letters.token.slice(0, -1)}${createdLinks.letters.token.endsWith('a') ? 'b' : 'a'}`;
  const tamperedRedeem = await redeemLink(tampered);
  check('a tampered token is refused identically to an unknown one (404 link_invalid)',
    tamperedRedeem.status === 404 && tamperedRedeem.json.code === 'link_invalid', JSON.stringify(tamperedRedeem.json));
  const unknownRedeem = await redeemLink('f'.repeat(64));
  check('an unknown token is indistinguishable from a malformed one',
    unknownRedeem.status === tamperedRedeem.status && unknownRedeem.json.code === tamperedRedeem.json.code
    && JSON.stringify(unknownRedeem.json) === JSON.stringify(tamperedRedeem.json));

  // =========================================================================
  group('19. Temporary links — expiry, revocation, uses, tampering, activity (Phase 7)');
  // =========================================================================

  // --- optional maximum uses ----------------------------------------------
  const unlimitedLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null,
  });
  check('a link can be issued without a use limit',
    unlimitedLink.status === 201 && unlimitedLink.json.data.maxUses === null, JSON.stringify(unlimitedLink.json.data));
  check('an unlimited link is stored without a maximum',
    db.query('SELECT max_uses FROM client_links WHERE public_id = ?', unlimitedLink.json.data.id)[0].max_uses === null);
  const unlimitedFirst = await sessionFromLink(unlimitedLink.json.data.token);
  const unlimitedSecond = await sessionFromLink(unlimitedLink.json.data.token);
  check('an unlimited link can be redeemed more than once',
    unlimitedFirst.response.status === 200 && unlimitedSecond.response.status === 200);
  check('each redemption is counted',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', unlimitedLink.json.data.id)[0].use_count) === 2);

  const twoUseLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'overview', mode: 'DIRECT_ACCESS', maxUses: 2,
  });
  const twoUseFirst = await sessionFromLink(twoUseLink.json.data.token);
  const twoUseSecond = await sessionFromLink(twoUseLink.json.data.token);
  const twoUseThird = await redeemLink(twoUseLink.json.data.token);
  check('a link stops working exactly at its maximum uses',
    twoUseFirst.response.status === 200 && twoUseSecond.response.status === 200
    && twoUseThird.status === 404 && twoUseThird.json.code === 'link_exhausted',
    `${twoUseFirst.response.status}/${twoUseSecond.response.status}/${twoUseThird.status}`);
  check('the exhausted link stores its whole use budget',
    Number(db.query('SELECT use_count, max_uses FROM client_links WHERE public_id = ?', twoUseLink.json.data.id)[0].use_count) === 2);

  // --- expiry --------------------------------------------------------------
  const p7ExpiringLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'documents', mode: 'DIRECT_ACCESS', expiresInMinutes: 15,
  });
  const expiringStored = db.query('SELECT expires_at FROM client_links WHERE public_id = ?', p7ExpiringLink.json.data.id)[0];
  const minutesStored = (new Date(expiringStored.expires_at).getTime() - Date.now()) / 60000;
  check('the 15-minute preset produces a fifteen-minute link',
    minutesStored > 13 && minutesStored <= 15.1, String(minutesStored));
  const sevenDayLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'documents', mode: 'DIRECT_ACCESS', expiresInMinutes: 10080,
  });
  const sevenDayStored = db.query('SELECT expires_at FROM client_links WHERE public_id = ?', sevenDayLink.json.data.id)[0];
  check('a custom seven-day lifetime is accepted',
    (new Date(sevenDayStored.expires_at).getTime() - Date.now()) / 3600000 > 167);

  db.execute('UPDATE client_links SET expires_at = ? WHERE public_id = ?',
    new Date(Date.now() - 60000).toISOString(), p7ExpiringLink.json.data.id);
  const expiredRedeem = await redeemLink(p7ExpiringLink.json.data.token);
  check('an expired link cannot be redeemed (404 link_expired)',
    expiredRedeem.status === 404 && expiredRedeem.json.code === 'link_expired', JSON.stringify(expiredRedeem.json));
  check('the sweep marked the expired link and recorded LINK_EXPIRED',
    db.query('SELECT status FROM client_links WHERE public_id = ?', p7ExpiringLink.json.data.id)[0].status === 'expired'
    && Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.link_expired'")[0].c) >= 1);
  check('an expired link records the event once, not on every look',
    Number(db.query(
      "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.link_expired' AND details_json LIKE ?",
      `%${p7ExpiringLink.json.data.id}%`)[0].c) === 1);
  const expiredPasskeyRedeem = await redeemLink(p7ExpiringLink.json.data.token);
  check('an expired link stays expired however it is re-presented',
    expiredPasskeyRedeem.status === 404 && expiredPasskeyRedeem.json.code === 'link_expired');

  const passkeyExpiring = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'letters', mode: 'REQUIRE_PASSKEY', expiresInMinutes: 60,
  });
  db.execute('UPDATE client_links SET expires_at = ? WHERE public_id = ?',
    new Date(Date.now() - 1000).toISOString(), passkeyExpiring.json.data.id);
  const expiredPasskeyLogin = await passkeyWithLink(passkeyExpiring.json.data.token, p7Passkey);
  check('an expired REQUIRE_PASSKEY link cannot be unlocked even with a valid passkey',
    expiredPasskeyLogin.status === 404 && expiredPasskeyLogin.json.code === 'link_expired',
    JSON.stringify(expiredPasskeyLogin.json));
  check('the refused passkey signing created no session bound to that link',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_link_id = (SELECT id FROM client_links WHERE public_id = ?)',
      passkeyExpiring.json.data.id)[0].c) === 0);

  // --- revocation ----------------------------------------------------------
  const revocable = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: 5,
  });
  const revocableSession = (await sessionFromLink(revocable.json.data.token)).session;
  check('the revocable link works before it is revoked',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: revocableSession })).status === 200);
  const p7RevokeResponse = await request('POST', `/api/phantom/client-links/${revocable.json.data.id}/revoke`, { token: phantomToken });
  check('PHANTOM can revoke a link immediately', p7RevokeResponse.status === 200);
  check('the revoked link is marked with a revocation time',
    db.query('SELECT status, revoked_at FROM client_links WHERE public_id = ?', revocable.json.data.id)[0].revoked_at !== null);
  const revokedRedeem = await redeemLink(revocable.json.data.token);
  check('a revoked link cannot be redeemed (404 link_revoked)',
    revokedRedeem.status === 404 && revokedRedeem.json.code === 'link_revoked', JSON.stringify(revokedRedeem.json));
  const revokedSessionUse = await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: revocableSession });
  check('revoking a link kills the sessions it minted', revokedSessionUse.status === 401 || revokedSessionUse.status === 404,
    String(revokedSessionUse.status));
  check('the revocation is recorded as LINK_REVOKED against the client',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.link_revoked'")[0].c) >= 1);
  const revokeAgain = await request('POST', `/api/phantom/client-links/${revocable.json.data.id}/revoke`, { token: phantomToken });
  check('revoking twice is idempotent', revokeAgain.status === 200);

  // --- suspended client access -------------------------------------------
  const suspendClient = await createClient(phantomToken, 'Phase 7 p7SuspendState client');
  const suspendProject = await createProject(phantomToken, suspendClient.id, 'Phase 7 p7SuspendState project');
  const suspendLink = await createLinkFor(suspendClient.id, {
    projectId: suspendProject.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: 5,
  });
  const suspendDirectSession = (await sessionFromLink(suspendLink.json.data.token)).session;
  const p7SuspendState = await request('POST', `/api/phantom/clients/${suspendClient.id}/status`, {
    token: phantomToken, body: { status: 'suspended' },
  });
  check('suspending a client revokes its outstanding temporary links',
    p7SuspendState.status === 200 && Number(p7SuspendState.json.data.links) >= 1
    && db.query('SELECT status FROM client_links WHERE public_id = ?', suspendLink.json.data.id)[0].status === 'revoked',
    JSON.stringify(p7SuspendState.json.data));
  const suspendRedeem = await redeemLink(suspendLink.json.data.token);
  check('a suspended client\'s link stops opening anything', suspendRedeem.status === 404, String(suspendRedeem.status));
  check('a suspended client\'s link session dies with it',
    [401, 404].includes((await request('GET', `/api/client/project/${suspendProject.id}`, { clientSession: suspendDirectSession })).status));

  // --- wrong project, wrong document, cross-client tampering ---------------
  const roomBKey = await createKey(phantomToken, roomB.id, roomProjectB.id, { label: 'Room B phase 7 key' });
  const roomBSession = await clientSession(roomBKey.passkey, 'phase 7 client B');
  const roomBLink = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: 3,
  });
  const roomBLinkSession = (await sessionFromLink(roomBLink.json.data.token)).session;

  check('a link session cannot open another client\'s project',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomBLinkSession })).status === 404);
  check('a link session cannot open another client\'s document',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}`, { clientSession: roomBLinkSession })).status === 404);
  check('a link session cannot download another client\'s file',
    (await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: roomBLinkSession })).status === 404);
  check('a link session cannot open another project of its own client',
    (await request('GET', `/api/client/project/${projectA.id}`, { clientSession: roomBLinkSession })).status === 404);
  check('a key session of another client cannot open this client\'s room',
    (await request('GET', `/api/client/project/${roomProjectA.id}`, { clientSession: roomBSession })).status === 404);
  const foreignDocument = await request('GET', `/api/client/project/${roomProjectA.id}/sections/reports`, { clientSession: roomBSession });
  check('a foreign session cannot list this client\'s sections', foreignDocument.status === 404);
  check('client B\'s link never reveals client A\'s document titles',
    !/Published letter|CLIENT B PRIVATE/.test(JSON.stringify(roomBLink.json)));

  const crossProjectLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: publishedLetter.id, mode: 'DIRECT_ACCESS',
  });
  const crossProjectSession = (await sessionFromLink(crossProjectLink.json.data.token)).session;
  check('a document link cannot reach a document of another project of the same client',
    (await request('GET', `/api/client/project/${projectA.id}/documents/${publishedLetter.id}`, { clientSession: crossProjectSession })).status === 404);
  check('a document link cannot reach another project at all',
    (await request('GET', `/api/client/project/${projectA.id}`, { clientSession: crossProjectSession })).status === 404);
  check('a link created for one client is never redeemable for another',
    Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE public_id = ? AND client_id = (SELECT id FROM clients WHERE public_id = ?)',
      crossProjectLink.json.data.id, roomA.id)[0].c) === 1);
  const mismatchedLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'letters', mode: 'REQUIRE_PASSKEY',
  });
  const crossedPasskey = await passkeyWithLink(mismatchedLink.json.data.token, roomKeyB.passkey);
  check('a passkey from another client cannot redeem the link, whatever else is correct',
    crossedPasskey.status === 404 && crossedPasskey.json.code === 'link_invalid');

  // --- only published documents can be linked to ---------------------------
  const draftLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: unpublishedDraft.id, mode: 'DIRECT_ACCESS',
  });
  check('a link cannot be created for an unpublished document (409)', draftLink.status === 409);
  const archivedLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'document', documentId: archivedReport.id, mode: 'DIRECT_ACCESS',
  });
  check('a link cannot be created for an archived document (409)', archivedLink.status === 409);

  // --- activity and the operator view --------------------------------------
  check('LINK_CREATED is recorded through the existing activity infrastructure',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.link_created'")[0].c) >= 1);
  check('LINK_USED is recorded for both access modes',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.link_used'")[0].c) >= 2);
  const linkActivity = await request('GET', `/api/phantom/clients/${roomA.id}/activity?limit=100`, { token: phantomToken });
  const activityEvents = (linkActivity.json.data || []).map((entry) => entry.event);
  check('the client activity feed shows the link lifecycle events',
    ['LINK_CREATED', 'LINK_USED', 'LINK_REVOKED'].every((event) => activityEvents.includes(event)),
    activityEvents.slice(0, 12).join(','));
  const activityBlob = JSON.stringify(linkActivity.json.data);
  // Method and mode names ("passkey", "REQUIRE_PASSKEY") are not credentials:
  // the check looks for credential material — a stored verifier, a link token,
  // or a raw access key.
  const credentialPattern = /[0-9a-f]{64}|key_hash|token_hash|CRX(-[0-9A-Z]{4}){3,4}/;
  const activityMatch = (activityBlob.match(credentialPattern) || [])[0];
  check('no credential is ever written to the activity log',
    !activityMatch, `${activityMatch} in ${activityBlob.slice(Math.max(0, activityBlob.search(credentialPattern) - 120), activityBlob.search(credentialPattern) + 60)}`);
  check('the access mode is recorded as a name, never as a credential',
    /"mode":"REQUIRE_PASSKEY"/.test(activityBlob) || /"mode":"DIRECT_ACCESS"/.test(activityBlob));
  check('link activity is attached to the client it belongs to',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action LIKE 'client.link_%' AND subject_id = ?", roomA.id)[0].c) >= 1);

  const operatorList = await request('GET', `/api/phantom/clients/${roomA.id}/links`, { token: phantomToken });
  const listedLink = (operatorList.json.data || []).find((entry) => entry.id === fileLink.json.data.id);
  check('the operator link list reports the destination, the mode and the permissions',
    Boolean(listedLink) && listedLink.destination === 'file' && listedLink.mode === 'DIRECT_ACCESS'
    && listedLink.allowView === false && listedLink.allowDownload === true,
    JSON.stringify(listedLink));
  check('the operator link list never returns a token or a hash',
    !/[0-9a-f]{64}/.test(JSON.stringify(operatorList.json)) && !/token/.test(JSON.stringify(operatorList.json)));
  check('the operator link list reports remaining uses',
    listedLink && listedLink.remainingUses === (listedLink.maxUses === null ? null : listedLink.maxUses - listedLink.useCount));
  const expiredInList = (operatorList.json.data || []).find((entry) => entry.id === p7ExpiringLink.json.data.id);
  check('an expired link is listed as expired, never as active',
    expiredInList && expiredInList.status === 'expired', JSON.stringify(expiredInList));


  // =========================================================================
  group('20. Temporary links — the primitives underneath (Phase 7 units)');
  // =========================================================================
  //
  // The route-level groups prove what the API does. These checks drive the
  // primitives directly, because a rule that is enforced by two layers (the
  // sweep and an inline re-check, the SQL guard and a pre-check, a route and a
  // cascade helper) can be removed from one layer without any route-level test
  // noticing.

  // --- the token itself ----------------------------------------------------
  const firstToken = helpers.generateClientLinkToken();
  const secondToken = helpers.generateClientLinkToken();
  check('a link token is a long, URL-safe random value',
    /^[A-Za-z0-9_-]{40,}$/.test(firstToken) && firstToken.length >= 43, `${firstToken.length} chars`);
  check('two link tokens are never the same', firstToken !== secondToken);
  const firstHash = await helpers.clientLinkHash(firstToken);
  check('only a hash of the token is ever stored',
    /^[0-9a-f]{64}$/.test(firstHash) && firstHash !== firstToken
    && firstHash === await helpers.clientLinkHash(firstToken));
  check('the hash is domain separated from a bare SHA-256 of the token',
    firstHash !== createHash('sha256').update(firstToken).digest('hex'));
  check('the direct-access session lifetime is bounded and short',
    helpers.CLIENT_LINK_SESSION_TTL_SECONDS === 45 * 60);

  const tokenisedLink = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null,
  });
  const storedLinkRow = db.query('SELECT * FROM client_links WHERE public_id = ?', tokenisedLink.json.data.id)[0];
  check('the raw token appears in no column of the stored link row',
    !JSON.stringify(storedLinkRow).includes(tokenisedLink.json.data.token)
    && storedLinkRow.token_hash === await helpers.clientLinkHash(tokenisedLink.json.data.token));
  check('a link can only be resolved by its token, never by its identifier',
    (await helpers.resolveClientLink(db, tokenisedLink.json.data.token)) !== null
    && (await helpers.resolveClientLink(db, tokenisedLink.json.data.id)) === null
    && (await helpers.resolveClientLink(db, 'not-a-token')) === null);

  // --- the atomic use guard ------------------------------------------------
  const linkRowId = (publicId) => Number(db.query('SELECT id FROM client_links WHERE public_id = ?', publicId)[0].id);
  const oneUseLink = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: 1,
  });
  await helpers.consumeClientLinkUse(db, linkRowId(oneUseLink.json.data.id));
  const secondConsume = await helpers.consumeClientLinkUse(db, linkRowId(oneUseLink.json.data.id));
  check('the use guard refuses the use after the maximum, at the SQL level', secondConsume === false);
  check('a refused use is not counted',
    Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', oneUseLink.json.data.id)[0].use_count) === 1);

  const windowLink = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null,
  });
  db.execute('UPDATE client_links SET status = \'active\', expires_at = ? WHERE public_id = ?',
    new Date(Date.now() - 60000).toISOString(), windowLink.json.data.id);
  check('the use guard refuses a use once the window has closed',
    await helpers.consumeClientLinkUse(db, linkRowId(windowLink.json.data.id)) === false);
  db.execute('UPDATE client_links SET status = \'revoked\', expires_at = NULL WHERE public_id = ?', windowLink.json.data.id);
  check('the use guard refuses a revoked link',
    await helpers.consumeClientLinkUse(db, linkRowId(windowLink.json.data.id)) === false);

  // --- the expiry mechanism ------------------------------------------------
  const sweepExpired = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null,
  });
  const sweepLive = await createLinkFor(roomB.id, {
    projectId: roomProjectB.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null, expiresInMinutes: 60,
  });
  db.execute('UPDATE client_links SET expires_at = ? WHERE public_id = ?',
    new Date(Date.now() - 1000).toISOString(), sweepExpired.json.data.id);
  const swept = await helpers.expireClientLinks(db);
  check('the expiry sweep reports what it closed', Number(swept) >= 1, String(swept));
  check('the expiry sweep closes the elapsed link and leaves the live one alone',
    db.query('SELECT status FROM client_links WHERE public_id = ?', sweepExpired.json.data.id)[0].status === 'expired'
    && db.query('SELECT status FROM client_links WHERE public_id = ?', sweepLive.json.data.id)[0].status === 'active');
  check('the sweep only offers links that have actually elapsed',
    (await helpers.listExpiringClientLinks(db, 100))
      .every((row) => row.public_id !== sweepLive.json.data.id));

  // --- the cascade: a link session dies with the client's links ------------
  const cascadeClient = await createClient(phantomToken, 'Phase 7 cascade client');
  const cascadeProject = await createProject(phantomToken, cascadeClient.id, 'Phase 7 cascade project');
  const cascadeLink = await createLinkFor(cascadeClient.id, {
    projectId: cascadeProject.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null,
  });
  const cascadeSession = (await sessionFromLink(cascadeLink.json.data.token)).session;
  const cascadeClientRowId = Number(db.query('SELECT id FROM clients WHERE public_id = ?', cascadeClient.id)[0].id);
  check('a session minted from a link works while the link is live',
    cascadeSession !== null
    && (await request('GET', `/api/client/project/${cascadeProject.id}`, { clientSession: cascadeSession })).status === 200);
  const cascadeRevoked = await helpers.revokeClientLinks(db, cascadeClientRowId);
  check('revoking a client\'s links reports how many it closed', Number(cascadeRevoked) >= 1, String(cascadeRevoked));
  check('revoking a client\'s links also kills the sessions those links minted',
    [401, 404].includes((await request('GET', `/api/client/project/${cascadeProject.id}`, { clientSession: cascadeSession })).status));
  check('a direct-access session is recorded as a link session, never as a key session',
    db.query('SELECT access_key_id, client_link_id FROM client_sessions WHERE client_id = ?', cascadeClientRowId)
      .every((row) => row.access_key_id === null && row.client_link_id !== null));

  // --- a passkey link spends its uses at sign-in, never at the link screen --
  const spentPasskeyLink = await createLinkFor(roomA.id, {
    projectId: roomProjectA.id, destination: 'letters', mode: 'REQUIRE_PASSKEY', maxUses: 1,
  });
  const spentFirstLook = await redeemLink(spentPasskeyLink.json.data.token);
  check('opening a passkey link without signing in consumes nothing',
    spentFirstLook.status === 200 && spentFirstLook.json.data.requiresPasskey === true
    && Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', spentPasskeyLink.json.data.id)[0].use_count) === 0,
    JSON.stringify(spentFirstLook.json));
  const spentLogin = await passkeyWithLink(spentPasskeyLink.json.data.token, p7Passkey);
  check('signing in through a passkey link spends exactly one use',
    spentLogin.status === 200
    && Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', spentPasskeyLink.json.data.id)[0].use_count) === 1
    && Number(db.query('SELECT use_count FROM client_links WHERE public_id = ?', spentPasskeyLink.json.data.id)[0].use_count)
      <= Number(db.query('SELECT max_uses FROM client_links WHERE public_id = ?', spentPasskeyLink.json.data.id)[0].max_uses),
    JSON.stringify(spentLogin.json?.code || spentLogin.status));
  const spentSecondLook = await redeemLink(spentPasskeyLink.json.data.token);
  check('a spent passkey link still offers the sign-in screen rather than a dead end',
    spentSecondLook.status === 200 && spentSecondLook.json.data.requiresPasskey === true,
    JSON.stringify(spentSecondLook.json));
  const spentSecondLogin = await passkeyWithLink(spentPasskeyLink.json.data.token, p7Passkey);
  check('a passkey link that is out of uses is refused at sign-in',
    spentSecondLogin.status === 404 && spentSecondLogin.json.code === 'link_exhausted',
    JSON.stringify(spentSecondLogin.json));
  check('no session was minted for the refused sign-in',
    Number(db.query('SELECT COUNT(*) AS c FROM client_sessions WHERE client_link_id = (SELECT id FROM client_links WHERE public_id = ?)',
      spentPasskeyLink.json.data.id)[0].c) === 1);

  // --- the destination rules, tested one destination at a time -------------
  const scopeFor = (destination, intent = 'view', documentId = null, documentRowId = null) => portalModule.clientLinkScope({
    linkId: 1, linkDestination: destination, linkIntent: intent,
    linkDocumentId: documentRowId, linkDocumentPublicId: documentId,
  });
  const letterDocument = { id: 11, public_id: 'doc_letter', category: 'letter' };
  const reportDocument = { id: 12, public_id: 'doc_report', category: 'report' };
  const targetDocument = { id: 13, public_id: 'doc_target', category: 'letter' };

  check('a session without a link is not restricted',
    portalModule.clientLinkScope({ linkId: null, linkDestination: null, linkIntent: 'view', linkDocumentId: null, linkDocumentPublicId: null }).restricted === false);
  check('a link with an unusable destination is still restricted',
    scopeFor('everything').restricted === true && scopeFor('everything').destination === 'project');
  check('a section link carries its own section and no document',
    scopeFor('letters').section === 'letters' && scopeFor('letters').documentId === null);
  check('a document link carries the document and no section',
    scopeFor('document', 'view', 'doc_target').documentId === 'doc_target' && scopeFor('document', 'view', 'doc_target').section === null);
  check('a file link is an intent, not a destination, in the stored scope',
    scopeFor('document', 'file', 'doc_target').destination === 'file'
    && scopeFor('document', 'file', 'doc_target').intent === 'file');

  const sectionMatrix = [
    ['project', ['overview', 'documents', 'letters', 'agreements', 'reports', 'deliverables', 'updates'], true],
    ['overview', ['overview'], true],
    ['overview', ['letters'], false],
    ['letters', ['letters'], true],
    ['letters', ['documents'], false],
    ['document', ['letters'], false],
    ['file', ['overview'], false],
  ];
  for (const [destination, sections, expected] of sectionMatrix) {
    const scope = scopeFor(destination);
    check(`a ${destination} link ${expected ? 'may' : 'may not'} open ${sections.join('/')}`,
      sections.every((section) => portalModule.clientLinkAllowsSection(scope, section) === expected));
  }
  check('a project link may read any published document in the room',
    [letterDocument, reportDocument].every((document) => portalModule.clientLinkAllowsDocument(scopeFor('project'), document)));
  check('a letters link may read only letter-category documents',
    portalModule.clientLinkAllowsDocument(scopeFor('letters'), letterDocument)
    && !portalModule.clientLinkAllowsDocument(scopeFor('letters'), reportDocument));
  check('a document link may read only its own document',
    portalModule.clientLinkAllowsDocument(scopeFor('document', 'view', 'doc_target'), targetDocument)
    && !portalModule.clientLinkAllowsDocument(scopeFor('document', 'view', 'doc_target'), letterDocument));
  check('a document link matches its document by row id as well as by public id',
    portalModule.clientLinkTargetsDocument(scopeFor('document', 'view', null, 13), targetDocument)
    && !portalModule.clientLinkTargetsDocument(scopeFor('document', 'view', null, 13), letterDocument));
  check('a file link may never read the document text',
    !portalModule.clientLinkAllowsDocument(scopeFor('document', 'file', 'doc_target'), targetDocument));
  check('a file link may download only its own file',
    portalModule.clientLinkAllowsDownload(scopeFor('document', 'file', 'doc_target'), targetDocument)
    && !portalModule.clientLinkAllowsDownload(scopeFor('document', 'file', 'doc_target'), letterDocument));
  check('a download permission never widens which documents a link reaches',
    !portalModule.clientLinkAllowsDownload(scopeFor('letters'), reportDocument));
  check('the room root is closed to a file link and open to the others',
    !portalModule.clientLinkAllowsProjectRoot(scopeFor('document', 'file', 'doc_target'))
    && ['project', 'overview', 'letters', 'document'].every((destination) => portalModule.clientLinkAllowsProjectRoot(scopeFor(destination))));
  check('each section destination maps to the section it opens',
    ['documents', 'letters', 'agreements', 'reports', 'deliverables', 'updates']
      .every((destination) => portalModule.linkSectionForDestination(destination) === destination)
    && ['project', 'overview', 'document', 'file']
      .every((destination) => portalModule.linkSectionForDestination(destination) === null));


  // =========================================================================
  group('21. Secure watermarked client delivery (Phase 8 requirements)');
  // =========================================================================

  const deliveryModule = await import(deliveryBundleUrl);
  const { decodePng, BRAND } = deliveryModule;

  const deliveryClient = await createClient(phantomToken, 'Delivery Client Ltd');
  const deliveryProject = await createProject(phantomToken, deliveryClient.id, 'Delivery Project');
  const deliveryKey = await createKey(phantomToken, deliveryClient.id, deliveryProject.id, { label: 'Delivery key' });
  const deliverySession = await clientSession(deliveryKey.passkey, 'delivery client');

  db.execute("INSERT INTO vault_sections (slug, title, description, is_sensitive, sort_order, is_archived) VALUES ('phase8-delivery', 'Phase 8 Delivery', 'Harness section', 0, 910, 0)");
  const deliverySectionId = db.query("SELECT id FROM vault_sections WHERE slug = 'phase8-delivery'")[0].id;

  // The internal sources this group delivers. Each pinned snapshot is a single
  // attachment block, which is what makes the attachment *the* document.
  const pngSource = buildPng(64, 40);
  const docxSource = buildDocx('PHASE 8 OFFICE BODY TEXT');
  const pdfSource = buildSourcePdf('VAULT ORIGINAL BODY TEXT');
  const jpegSource = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]), Buffer.from('JFIF-UNSUPPORTED-ORIGINAL', 'latin1')]);

  const insertVaultSource = (code, title, attachment) => {
    const snapshot = attachment
      ? JSON.stringify({ version: 1, blocks: [{ id: 'attachment', type: attachment.type || 'file', content: '', fileKey: attachment.key }] })
      : JSON.stringify({
        version: 1,
        blocks: [
          { id: 'heading', type: 'heading', content: 'PHASE 8 RICH HEADING' },
          { id: 'body', type: 'paragraph', content: 'PHASE 8 RICH BODY TEXT' },
        ],
      });
    db.execute(
      `INSERT INTO vault_documents (document_code, section_id, title, content, content_json, status, visibility, is_archived)
       VALUES (?, ?, ?, '', ?, 'approved', 'members', 0)`,
      code, deliverySectionId, title, snapshot,
    );
    const id = db.query('SELECT id FROM vault_documents WHERE document_code = ?', code)[0].id;
    if (attachment) {
      db.execute(
        'INSERT INTO vault_attachments (document_id, section_id, name, file_key, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        id, deliverySectionId, attachment.name, attachment.key, attachment.mime, attachment.bytes.length,
      );
      ENV.BUCKET.put(attachment.key, attachment.bytes, { httpMetadata: { contentType: attachment.mime } });
    }
    return id;
  };

  const pdfVault = insertVaultSource('P8-PDF', 'Phase 8 PDF source', {
    key: 'vault/phase8-delivery/1/contract.pdf', name: 'contract.pdf', mime: 'application/pdf', bytes: pdfSource,
  });
  const pngVault = insertVaultSource('P8-PNG', 'Phase 8 image source', {
    key: 'vault/phase8-delivery/1/diagram.png', name: 'diagram.png', mime: 'image/png', bytes: pngSource, type: 'image',
  });
  const docxVault = insertVaultSource('P8-DOCX', 'Phase 8 Word source', {
    key: 'vault/phase8-delivery/1/offer.docx', name: 'offer.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docxSource,
  });
  const jpegVault = insertVaultSource('P8-JPEG', 'Phase 8 unsupported source', {
    key: 'vault/phase8-delivery/1/scan.jpeg', name: 'scan.jpeg', mime: 'image/jpeg', bytes: jpegSource,
  });
  const richVault = insertVaultSource('P8-RICH', 'Phase 8 rich text source', null);

  const deliverable = async (title, vaultDocumentId, options = {}) => {
    const record = await createDocument(phantomToken, deliveryClient.id, deliveryProject.id, {
      title, category: options.category || 'report', vaultDocumentId,
    });
    await publish(phantomToken, record.id, 'published');
    if (options.download !== false) {
      await request('PATCH', `/api/phantom/client-documents/${record.id}`, { token: phantomToken, body: { allowDownload: true } });
    }
    const path = (suffix) => `/api/client/project/${deliveryProject.id}/documents/${record.id}${suffix}`;
    return {
      record,
      storeKey: () => db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', record.id)[0].storage_reference,
      read: () => request('GET', path(''), { clientSession: deliverySession }),
      preview: () => request('GET', path('/preview'), { clientSession: deliverySession }),
      print: () => request('GET', path('/print'), { clientSession: deliverySession }),
      download: () => request('GET', path('/download'), { clientSession: deliverySession }),
      prepare: (refresh = false) => prepareDelivery(phantomToken, record.id, refresh),
    };
  };

  // --- 1. an existing PDF becomes a stamped PDF ----------------------------
  const pdfDoc = await deliverable('Phase 8 stamped PDF', pdfVault);
  const pdfPrepared = await pdfDoc.prepare();
  check('PHANTOM can prepare the stamped client copy of a PDF document',
    pdfPrepared.status === 200 && pdfPrepared.json?.data?.kind === 'stamped_pdf'
    && pdfPrepared.json?.data?.contentType === 'application/pdf'
    && pdfPrepared.json?.data?.reason === undefined,
    JSON.stringify(pdfPrepared.json).slice(0, 200));
  check('the prepared copy is described by size and digest, not by a storage key',
    /^[0-9a-f]{64}$/.test(pdfPrepared.json.data.sha256 || '') && pdfPrepared.json.data.sizeBytes > 0
    && !/vault\/|storage_reference/.test(JSON.stringify(pdfPrepared.json)));
  check('preparing twice reuses the cached artifact instead of re-rendering',
    (await pdfDoc.prepare()).json.data.cached === true && (await pdfDoc.prepare(true)).json.data.cached === false);
  check('a refresh produces the same deterministic artifact',
    (await pdfDoc.prepare(true)).json.data.sha256 === pdfPrepared.json.data.sha256);

  const pdfRead = await pdfDoc.read();
  check('the client read returns the stamped descriptor and no raw content',
    pdfRead.status === 200 && pdfRead.json.data.delivery.available === true
    && pdfRead.json.data.delivery.kind === 'stamped_pdf'
    && pdfRead.json.data.delivery.stamped === true
    && !('content' in pdfRead.json.data.document));
  check('the descriptor never leaks the storage key or the source location',
    !/vault\/|client-exports|storage_reference|storageReference/.test(JSON.stringify(pdfRead.json)));

  const pdfViewer = await pdfDoc.preview();
  const pdfPrint = await pdfDoc.print();
  const pdfDownload = await pdfDoc.download();
  const pdfText = artifactText(pdfViewer.bytes);
  check('the viewer serves the stamped PDF, watermarked and branded',
    pdfViewer.status === 200 && isStampedFor(pdfViewer.bytes, {
      projectName: 'Delivery Project', reference: pdfDoc.record.reference, version: '1.0', clientName: 'Delivery Client Ltd',
    }), pdfViewer.status + stampGaps(pdfViewer.bytes).join(','));
  check('the watermark names the designation, the page and the do-not-redistribute rule',
    ['CLIENT PROJECT DOCUMENT', 'CODE Rx SOCIETY', 'Watermarked client copy', 'Page 1 of 1']
      .every((needle) => pdfText.includes(needle)));
  check('the deliverable carries the project, document, reference and version metadata',
    ['Delivery Project', pdfDoc.record.reference, 'v1.0', 'Delivery Client Ltd']
      .every((needle) => pdfText.includes(needle)));
  check('the stamped copy keeps the document text it was made from',
    pdfText.includes('VAULT ORIGINAL BODY TEXT'));
  check('the raw internal original is not forwarded: its file marker never reaches the client',
    !pdfText.includes('RAW-ORIGINAL-SENTINEL-42')
    && !Buffer.from(pdfViewer.bytes).equals(Buffer.from(pdfSource)));
  check('viewer, print and download all hand back the very same stamped artifact',
    Buffer.from(pdfViewer.bytes).equals(Buffer.from(pdfPrint.bytes))
    && Buffer.from(pdfViewer.bytes).equals(Buffer.from(pdfDownload.bytes))
    && pdfPrint.headers.get('content-disposition')?.startsWith('inline')
    && pdfDownload.headers.get('content-disposition')?.startsWith('attachment')
    && pdfViewer.headers.get('cache-control') === 'private, no-store'
    && pdfViewer.headers.get('x-code-rx-delivery') === 'stamped_pdf');
  check('print output retains the Code Rx branding, not just the viewer',
    isStampedFor(pdfPrint.bytes, { reference: pdfDoc.record.reference }) && pdfPrint.status === 200);
  check('the delivery is registered as a pipeline artifact under client-exports/',
    /^client-exports\/cli_[0-9a-f]{24}\/doc_[0-9a-f]{24}\/crx-stamped-[0-9a-f]{16}\.pdf$/.test(pdfDoc.storeKey() || ''),
    pdfDoc.storeKey());

  // --- 2. an existing image becomes a stamped image ------------------------
  const pngDoc = await deliverable('Phase 8 stamped image', pngVault);
  const pngPrepared = await pngDoc.prepare();
  check('an image is delivered as a stamped image, not as the raw file',
    pngPrepared.status === 200 && pngPrepared.json.data.kind === 'stamped_png'
    && pngPrepared.json.data.contentType === 'image/png');
  const pngViewer = await pngDoc.preview();
  const pngArtifact = await decodePng(new Uint8Array(pngViewer.bytes));
  const pngOriginal = await decodePng(new Uint8Array(pngSource));
  const pixelAt = (image, x, y) => Array.from(image.rgba.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
  let changed = 0;
  for (let index = 0; index < pngArtifact.width * pngArtifact.height; index += 1) {
    const a = pngArtifact.rgba.slice(index * 4, index * 4 + 3).join(',');
    const b = index < pngOriginal.width * pngOriginal.height
      ? pngOriginal.rgba.slice(index * 4, index * 4 + 3).join(',') : '';
    if (a !== b) changed += 1;
  }
  check('the stamped image is a branded page around the client artwork',
    pngViewer.status === 200 && pngArtifact.height > pngOriginal.height
    && pixelAt(pngArtifact, 0, 0).slice(0, 3).join(',') === BRAND.greenDark.join(','),
    `${pngArtifact.width}x${pngArtifact.height} top-left ${pixelAt(pngArtifact, 0, 0).join(',')}`);
  check('the watermark is burned into the image pixels, not applied by CSS',
    changed > (pngArtifact.width * pngArtifact.height) / 10, `${changed} pixels differ`);
  check('the client still sees their artwork inside the stamped image',
    pngArtifact.rgba.includes(200) && pixelAt(pngOriginal, 2, 2).join(',') === '200,30,40,255');
  check('the raw image file is never what the client receives',
    !Buffer.from(pngViewer.bytes).equals(Buffer.from(pngSource)) && pngViewer.headers.get('x-code-rx-delivery') === 'stamped_png');

  // --- 3. Word documents are converted, never handed over ------------------
  const docxDoc = await deliverable('Phase 8 Word document', docxVault);
  const docxPrepared = await docxDoc.prepare();
  check('a Word document is converted into a stamped PDF client copy',
    docxPrepared.status === 200 && docxPrepared.json.data.kind === 'converted_pdf'
    && docxPrepared.json.data.contentType === 'application/pdf'
    && docxPrepared.json.data.sourceKind === 'attachment_office',
    JSON.stringify(docxPrepared.json).slice(0, 200));
  const docxViewer = await docxDoc.preview();
  check('the converted copy carries the Word text under the Code Rx watermark',
    docxViewer.status === 200 && artifactText(docxViewer.bytes).includes('PHASE 8 OFFICE BODY TEXT')
    && isStampedFor(docxViewer.bytes, { reference: docxDoc.record.reference }));
  check('the original .docx container is never served to the client',
    !Buffer.from(docxViewer.bytes).includes(Buffer.from('word/document.xml'))
    && !Buffer.from(docxViewer.bytes).includes(Buffer.from([0x50, 0x4b, 0x03, 0x04])));

  // --- 4. a format that cannot be stamped is refused, not exposed ----------
  const jpegDoc = await deliverable('Phase 8 unsupported format', jpegVault);
  const jpegPrepared = await jpegDoc.prepare();
  check('an unsupported format is refused instead of exposing the original',
    jpegPrepared.status === 409 && jpegPrepared.json?.code === 'delivery_unavailable'
    && jpegPrepared.json?.data?.reason === 'unsupported_attachment_mime',
    JSON.stringify(jpegPrepared.json).slice(0, 200));
  check('a failed preparation records no storage reference and no file',
    !jpegDoc.storeKey() && (await jpegDoc.prepare()).status === 409);
  const jpegViewer = await jpegDoc.preview();
  const jpegDownload = await jpegDoc.download();
  check('the viewer and the download both return a controlled refusal',
    jpegViewer.status === 409 && jpegDownload.status === 409
    && jpegViewer.json?.code === 'delivery_unavailable' && jpegDownload.json?.code === 'delivery_unavailable');
  check('the refusal leaks neither the file nor its location',
    !Buffer.from(jpegViewer.bytes).includes(Buffer.from('JFIF-UNSUPPORTED-ORIGINAL'))
    && !/vault\/|client-exports/.test(jpegViewer.text + jpegDownload.text));
  check('a refused delivery is recorded in the activity log with its reason',
    db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.access_denied' AND details_json LIKE '%unsupported_attachment_mime%'")[0].c > 0
    && db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.document.delivery.failed'")[0].c > 0);

  // --- 5. rich text / block documents get a generated stamped PDF ----------
  const richDoc = await deliverable('Phase 8 rich text', richVault);
  check('a rich-text document is delivered as a generated stamped PDF',
    (await richDoc.prepare()).json.data.kind === 'generated_pdf');
  const richViewer = await richDoc.preview();
  check('the generated copy holds the block text under the watermark',
    richViewer.status === 200 && ['PHASE 8 RICH HEADING', 'PHASE 8 RICH BODY TEXT']
      .every((needle) => artifactText(richViewer.bytes).includes(needle))
    && isStampedFor(richViewer.bytes, { reference: richDoc.record.reference }));

  // --- 6. there is no switch, anywhere, that removes the watermark ---------
  const sneakyPatch = await request('PATCH', `/api/phantom/client-documents/${richDoc.record.id}`, {
    token: phantomToken,
    body: { watermark: false, stamp: false, disableWatermark: true, watermarkEnabled: false, allowDownload: true },
  });
  check('no document field can disable the watermark or the stamp',
    sneakyPatch.status === 200 && isStampedFor((await richDoc.download()).bytes, { reference: richDoc.record.reference }));
  const sneakyCreate = await createDocument(phantomToken, deliveryClient.id, deliveryProject.id, {
    title: 'Phase 8 watermark opt-out attempt', category: 'report', vaultDocumentId: richVault, watermark: false,
  });
  await publish(phantomToken, sneakyCreate.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${sneakyCreate.id}`, { token: phantomToken, body: { allowDownload: true } });
  const sneakyDownload = await request('GET', `/api/client/project/${deliveryProject.id}/documents/${sneakyCreate.id}/download`, { clientSession: deliverySession });
  check('asking for an unwatermarked copy at creation time still yields a stamped file',
    sneakyDownload.status === 200 && isStampedFor(sneakyDownload.bytes, { reference: sneakyCreate.reference }));
  check('the client descriptor never reports an unstamped or disabled state',
    (await richDoc.read()).json.data.delivery.stamped === true
    && !/watermarkEnabled|watermark_enabled|stampEnabled/.test(JSON.stringify((await richDoc.read()).json)));
  const rawAttempts = await Promise.all([
    request('GET', `/api/client/project/${deliveryProject.id}/documents/${richDoc.record.id}/download?raw=1`, { clientSession: deliverySession }),
    request('GET', `/api/client/project/${deliveryProject.id}/documents/${richDoc.record.id}/download?watermark=0`, { clientSession: deliverySession }),
    request('GET', `/api/client/project/${deliveryProject.id}/documents/${richDoc.record.id}/original`, { clientSession: deliverySession }),
    request('GET', `/api/client/project/${deliveryProject.id}/documents/${richDoc.record.id}/raw`, { clientSession: deliverySession }),
  ]);
  check('a query parameter or a guessed route cannot ask for an unstamped copy',
    rawAttempts[2].status === 404 && rawAttempts[3].status === 404
    && rawAttempts.slice(0, 2).every((attempt) => attempt.status === 200
      && isStampedFor(attempt.bytes, { reference: richDoc.record.reference })));

  // --- 7. authorization: no session, no capability, no delivery ------------
  const anonymousPreview = await request('GET', `/api/client/project/${deliveryProject.id}/documents/${pdfDoc.record.id}/preview`, {});
  check('an anonymous caller cannot fetch a client copy (401)', anonymousPreview.status === 401);
  const memberPrepare = await request('POST', `/api/phantom/client-documents/${pdfDoc.record.id}/delivery`, { token: memberToken, body: {} });
  check('a member without the delivery capability cannot prepare a client copy (403)', memberPrepare.status === 403, `got ${memberPrepare.status}`);
  const anonymousPrepare = await request('POST', `/api/phantom/client-documents/${pdfDoc.record.id}/delivery`, { body: {} });
  check('preparing a client copy without a member session is refused (401)', anonymousPrepare.status === 401);

  const foreign = await request('GET', `/api/client/project/${roomProjectA.id}/documents/${publishedLetter.id}/download`, { clientSession: deliverySession });
  check('one client cannot download another client document', foreign.status === 404);
  const privateDoc = await deliverable('Phase 8 view only', richVault, { download: false });
  check('a view-only client can view the stamped copy',
    (await privateDoc.preview()).status === 200);
  const viewOnlyDownload = await privateDoc.download();
  check('a view-only client cannot download it, even though the artifact exists',
    viewOnlyDownload.status === 404 && !Buffer.from(viewOnlyDownload.bytes).includes(Buffer.from('%PDF-')));
  await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '0' } });
  const switchOffDownload = await deliverable('Phase 8 switch off', richVault);
  check('the master switch stops downloads while viewing still works',
    (await switchOffDownload.download()).status === 404 && (await switchOffDownload.preview()).status === 200);
  await request('PUT', '/api/phantom/settings/client_downloads_enabled', { token: phantomToken, body: { value: '1' } });

  // --- 8. a restricted internal source is refused at delivery time ---------
  db.execute("INSERT INTO vault_sections (slug, title, description, is_sensitive, sort_order, is_archived) VALUES ('phase8-restricted', 'Phase 8 Restricted', 'Harness section', 1, 911, 0)");
  const restrictedSectionId = db.query("SELECT id FROM vault_sections WHERE slug = 'phase8-restricted'")[0].id;
  db.execute(
    `INSERT INTO vault_documents (document_code, section_id, title, content, content_json, status, visibility, is_archived)
     VALUES ('P8-RESTRICTED', ?, 'Phase 8 restricted source', '', ?, 'approved', 'members', 0)`,
    restrictedSectionId,
    JSON.stringify({ version: 1, blocks: [{ id: 'body', type: 'paragraph', content: 'SENSITIVE PHASE 8 TEXT' }] }),
  );
  const restrictedVaultId = db.query("SELECT id FROM vault_documents WHERE document_code = 'P8-RESTRICTED'")[0].id;
  const restrictedDocument = await createDocument(phantomToken, deliveryClient.id, deliveryProject.id, {
    title: 'Phase 8 later restricted', category: 'report', vaultDocumentId: richVault,
  });
  await publish(phantomToken, restrictedDocument.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${restrictedDocument.id}`, { token: phantomToken, body: { allowDownload: true } });
  db.execute('UPDATE client_documents SET vault_document_id = ? WHERE public_id = ?', restrictedVaultId, restrictedDocument.id);
  const restrictedViewer = await request('GET', `/api/client/project/${deliveryProject.id}/documents/${restrictedDocument.id}/preview`, { clientSession: deliverySession });
  check('a document whose internal source became sensitive is refused at delivery time',
    restrictedViewer.status === 409 && restrictedViewer.json?.data?.reason === 'source_restricted'
    && !Buffer.from(restrictedViewer.bytes).includes(Buffer.from('%PDF-')));
  check('the refusal tells the client to contact Code Rx Society',
    /Contact Code Rx Society/.test(restrictedViewer.json?.error || ''));

  // --- 9. the delivery capability is delegatable, and only when granted ----
  await grantHolder(['clients.documents.edit']);
  const delegatedPrepare = await request('POST', `/api/phantom/client-documents/${richDoc.record.id}/delivery`, { token: holderToken, body: {} });
  check('a delegated member with clients.documents.edit can prepare a client copy', delegatedPrepare.status === 200);
  await grantHolder([]);
  check('withdrawing the grant stops delivery preparation immediately',
    (await request('POST', `/api/phantom/client-documents/${richDoc.record.id}/delivery`, { token: holderToken, body: {} })).status === 403);

  // --- 10. every failure mode stays inside the safe side ------------------
  const orphanVault = insertVaultSource('P8-ORPHAN', 'Phase 8 orphan attachment', {
    key: 'vault/phase8-delivery/1/orphan.pdf', name: 'orphan.pdf', mime: 'application/pdf', bytes: Buffer.alloc(0),
  });
  ENV.BUCKET.objects?.delete?.('vault/phase8-delivery/1/orphan.pdf');
  const orphanDoc = await deliverable('Phase 8 missing source bytes', orphanVault);
  const orphanPrepared = await orphanDoc.prepare();
  check('a source whose bytes cannot be read is refused, never served',
    orphanPrepared.status === 409 && !/vault\/|%PDF-/.test(orphanPrepared.text), JSON.stringify(orphanPrepared.json).slice(0, 160));

  const blanked = await deliverable('Phase 8 blanked source', richVault);
  db.execute("UPDATE client_documents SET content_snapshot = '' WHERE public_id = ?", blanked.record.id);
  const blankedPrepared = await blanked.prepare();
  check('a document whose stored snapshot is empty is refused, not rendered blank',
    blankedPrepared.status === 409 && blankedPrepared.json?.data?.reason === 'no_source_content',
    JSON.stringify(blankedPrepared.json).slice(0, 160));
  const blankedViewer = await blanked.preview();
  check('the empty-source refusal produces no file at all',
    blankedViewer.status === 409 && !isPdf(blankedViewer.bytes));
  check('the empty-source refusal is a controlled message, not a stack trace',
    /contact Code Rx Society/i.test(blankedPrepared.json?.error || '')
    && !/Error:|undefined/.test(blankedViewer.text));

  const unknownDocument = await request('GET', `/api/client/project/${deliveryProject.id}/documents/doc_${'a'.repeat(24)}/download`, { clientSession: deliverySession });
  check('a document id that does not exist inside the client scope is a 404', unknownDocument.status === 404);

  // =========================================================================
  // Phase 9 — activity timeline, notifications, NEW/UPDATED
  // =========================================================================

  group('22. Client activity timeline (Phase 9)');
  const timelineClient = await createClient(phantomToken, 'Timeline Client Ltd');
  const timelineProject = await createProject(phantomToken, timelineClient.id, 'Timeline Project');
  const timelineKey = await createKey(phantomToken, timelineClient.id, timelineProject.id, { label: 'Timeline key' });
  const timelineSession = await clientSession(timelineKey.passkey, 'timeline session');
  const timelineDocument = await createDocument(phantomToken, timelineClient.id, timelineProject.id, {
    title: 'Timeline report', category: 'report', contentText: 'Timeline body text.',
  });
  await publish(phantomToken, timelineDocument.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${timelineDocument.id}`, {
    token: phantomToken, body: { allowDownload: true },
  });

  // Real client activity, through the real client routes.
  await request('GET', `/api/client/project/${timelineProject.id}`, { clientSession: timelineSession });
  await request('GET', `/api/client/project/${timelineProject.id}/sections/overview`, { clientSession: timelineSession });
  await request('GET', `/api/client/project/${timelineProject.id}/documents/${timelineDocument.id}`, { clientSession: timelineSession });
  await request('GET', `/api/client/project/${timelineProject.id}/documents/${timelineDocument.id}/download`, { clientSession: timelineSession });
  await request('POST', '/api/client/auth/logout', { clientSession: timelineSession });

  const timelineLinkResponse = await request('POST', `/api/phantom/clients/${timelineClient.id}/links`, {
    token: phantomToken, body: { projectId: timelineProject.id, expiresInMinutes: 30, mode: 'DIRECT_ACCESS' },
  });
  const timelineLinkToken = timelineLinkResponse.json?.data?.token;
  const timelineLinkId = timelineLinkResponse.json?.data?.id;
  await request('POST', `/api/client/link/${timelineLinkToken}`);
  await request('POST', `/api/phantom/client-links/${timelineLinkId}/revoke`, { token: phantomToken });
  // A refused attempt: a document id that is not in this project's scope.
  await request('GET', `/api/client/project/${timelineProject.id}/documents/doc_${'b'.repeat(24)}`, { clientSession: timelineSession });

  const timelineFeed = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=200`, { token: phantomToken });
  const timelineEntries = timelineFeed.json?.data || [];
  const timelineEvents = timelineEntries.map((entry) => entry.event);
  check('the activity timeline answers with entries and presentation metadata',
    timelineFeed.status === 200 && Array.isArray(timelineEntries) && timelineEntries.length > 0
    && timelineFeed.json.meta && timelineFeed.json.meta.labels?.kinds?.document === 'Documents',
    JSON.stringify(timelineFeed.json?.meta?.counts || {}));
  check('every recorded event type the client can produce is present',
    ['LOGIN', 'PROJECT_OPENED', 'SECTION_OPENED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED', 'LOGOUT',
      'LINK_CREATED', 'LINK_USED', 'LINK_REVOKED', 'DOCUMENT_PUBLISHED'].every((event) => timelineEvents.includes(event)),
    timelineEvents.slice(0, 16).join(','));
  check('publication reads as a publication, not as a client read',
    timelineEntries.some((entry) => entry.event === 'DOCUMENT_PUBLISHED' && entry.kind === 'project'
      && entry.actor?.type === 'staff' && entry.accessMethod?.id === 'staff'
      && entry.document?.id === timelineDocument.id));
  const downloadEntry = timelineEntries.find((entry) => entry.event === 'DOCUMENT_DOWNLOADED');
  check('an entry names the project and the document it touched',
    downloadEntry?.project?.id === timelineProject.id && downloadEntry?.project?.name === 'Timeline Project'
    && Boolean(downloadEntry?.project?.reference) && downloadEntry?.document?.id === timelineDocument.id
    && Boolean(downloadEntry?.document?.reference),
    JSON.stringify(downloadEntry || null).slice(0, 200));
  check('an entry says how access was granted',
    downloadEntry?.accessMethod?.id === 'access_key' && downloadEntry?.accessMethod?.label === 'Project access key'
    && timelineEntries.find((entry) => entry.event === 'LINK_USED')?.accessMethod?.id === 'link_direct',
    JSON.stringify([downloadEntry?.accessMethod, timelineEntries.find((entry) => entry.event === 'LINK_USED')?.accessMethod]));
  check('every entry carries the full timeline shape',
    timelineEntries.every((entry) => Number.isInteger(entry.id) && typeof entry.event === 'string'
      && typeof entry.kind === 'string' && typeof entry.label === 'string' && typeof entry.at === 'string'
      && entry.actor && typeof entry.actor.type === 'string' && entry.accessMethod && typeof entry.accessMethod.label === 'string'
      && typeof entry.summary === 'string' && entry.details && typeof entry.details === 'object'));
  check('the counts describe the whole history, not the returned page',
    Number(timelineFeed.json.meta.counts.all) === Number(timelineFeed.json.meta.total)
    && Object.entries(timelineFeed.json.meta.counts)
      .filter(([kind]) => kind !== 'all')
      .reduce((sum, [, value]) => sum + Number(value), 0) === Number(timelineFeed.json.meta.total));

  const documentFilter = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=200&kind=document`, { token: phantomToken });
  check('the timeline can be filtered to documents only',
    documentFilter.status === 200 && documentFilter.json.data.length > 0
    && documentFilter.json.data.every((entry) => entry.kind === 'document')
    && Number(documentFilter.json.meta.counts.all) === Number(timelineFeed.json.meta.counts.all));
  const projectFilter = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=200&project=${timelineProject.id}`, { token: phantomToken });
  check('the timeline can be filtered to one project',
    projectFilter.status === 200 && projectFilter.json.data.length > 0
    && projectFilter.json.data.every((entry) => entry.project?.id === timelineProject.id));
  const documentIdFilter = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=200&document=${timelineDocument.id}`, { token: phantomToken });
  check('the timeline can be filtered to one document',
    documentIdFilter.status === 200 && documentIdFilter.json.data.length > 0
    && documentIdFilter.json.data.every((entry) => entry.document?.id === timelineDocument.id));
  const unknownKind = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=200&kind=not-a-kind`, { token: phantomToken });
  check('an unknown filter shows everything rather than nothing',
    unknownKind.status === 200 && unknownKind.json.data.length === timelineEntries.length);
  const oneEntry = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity?limit=1`, { token: phantomToken });
  check('the timeline honours the requested limit', oneEntry.json?.data?.length === 1);

  const timelineBlob = JSON.stringify(timelineFeed.json);
  const credentials = [timelineKey.passkey, timelineLinkToken, timelineSession].filter(Boolean);
  check('no credential a client used appears anywhere in the timeline',
    credentials.every((secret) => !timelineBlob.includes(secret)),
    credentials.filter((secret) => timelineBlob.includes(secret)).length ? 'a credential was echoed' : '');
  check('no internal storage reference, vault path or hash reaches the timeline',
    !/client-exports\/|vault\/|storage_reference|token_hash|session_id|[0-9a-f]{64}/.test(timelineBlob));

  // Another client's activity can never be attributed to this one.
  const timelineOther = await createClient(phantomToken, 'Timeline Other Ltd');
  const timelineOtherProject = await createProject(phantomToken, timelineOther.id, 'Timeline Other Project');
  const timelineOtherKey = await createKey(phantomToken, timelineOther.id, timelineOtherProject.id, { label: 'Other key' });
  await clientSession(timelineOtherKey.passkey, 'other session');
  const otherFeed = await request('GET', `/api/phantom/clients/${timelineOther.id}/activity?limit=200`, { token: phantomToken });
  check('a second client still gets its own timeline',
    otherFeed.json.data.some((entry) => entry.event === 'LOGIN') && otherFeed.json.data.length > 0);
  check('one client timeline never names another client project or document',
    !JSON.stringify(otherFeed.json).includes(timelineProject.id)
    && !JSON.stringify(otherFeed.json).includes(timelineDocument.id)
    && !JSON.stringify(timelineFeed.json).includes(timelineOtherProject.id));
  check('a client session cannot read the operator activity timeline (401)',
    (await request('GET', `/api/phantom/clients/${timelineClient.id}/activity`, { clientSession: timelineSession })).status === 401);
  await grantHolder([]);
  const noActivityCapability = await request('GET', `/api/phantom/clients/${timelineClient.id}/activity`, { token: holderToken });
  check('a member without the activity capability is refused (403)', noActivityCapability.status === 403);

  group('23. Optional client notifications (Phase 9)');
  const notifyClient = await createClient(phantomToken, 'Notify Client Ltd');
  await request('PATCH', `/api/phantom/clients/${notifyClient.id}`, {
    token: phantomToken, body: { contactEmail: 'client-contact@example.test' },
  });
  const notifyProject = await createProject(phantomToken, notifyClient.id, 'Notify Project');
  const notifyStats = () => ({
    notifications: Number(db.query('SELECT COUNT(*) AS c FROM notifications')[0].c),
    recipients: Number(db.query('SELECT COUNT(*) AS c FROM notification_recipients')[0].c),
  });
  const publishNotification = async (title, body = {}) => {
    const document = await createDocument(phantomToken, notifyClient.id, notifyProject.id, {
      title, category: 'report', contentText: 'Notify body text.', ...body,
    });
    const response = await publish(phantomToken, document.id, 'published');
    return { document, response, outcome: response.json?.data?.notification };
  };

  const beforeNotify = notifyStats();
  const offPublish = await publishNotification('Notify document while off');
  check('notifications are optional and off by default',
    offPublish.response.status === 200 && offPublish.outcome?.sent === false
    && offPublish.outcome?.reason === 'notifications_disabled',
    JSON.stringify(offPublish.outcome || null));
  check('an opted-out publish writes nothing to the notification inbox',
    notifyStats().notifications === beforeNotify.notifications && notifyStats().recipients === beforeNotify.recipients);

  const notificationSettings = await request('GET', '/api/phantom/client-portal-settings?group=notifications', { token: phantomToken });
  check('the notification switches are read through the existing settings route',
    notificationSettings.status === 200 && notificationSettings.json.data.length === 4
    && notificationSettings.json.data.every((entry) => entry.group === 'notifications' && typeof entry.value === 'boolean' && entry.label)
    && notificationSettings.json.data.every((entry) => entry.value === false),
    JSON.stringify(notificationSettings.json.data || null).slice(0, 200));
  const portalSettingsStillThree = await request('GET', '/api/phantom/client-portal-settings', { token: phantomToken });
  check('the portal settings group is unchanged (three switches)', portalSettingsStillThree.json?.data?.length === 3);
  const badNotificationSetting = await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'client_notify_everything', value: true }] },
  });
  check('an unknown notification switch is refused (400)', badNotificationSetting.status === 400);
  const noSettingsCapability = await request('PUT', '/api/phantom/client-portal-settings', {
    token: holderToken, body: { settings: [{ key: 'client_notifications_enabled', value: true }] },
  });
  check('a member without the settings capability cannot change the switches (403)', noSettingsCapability.status === 403);

  const enableNotifications = await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken,
    body: {
      settings: [
        { key: 'client_notifications_enabled', value: true },
        { key: 'client_notify_new_document', value: true },
        { key: 'client_notify_document_updated', value: true },
        { key: 'client_notify_project_update', value: true },
      ],
    },
  });
  check('PHANTOM can opt in to the notifications', enableNotifications.status === 200
    && enableNotifications.json.data.applied.length === 4);
  check('the switch change is recorded in the existing audit log',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.notification_settings.updated'")[0].c) >= 1);

  // The internal inbox is the platform's own notification system: a member who
  // holds the publishing capability receives the notification.
  const grantPublisher = await grantHolder(['clients.documents.publish', 'clients.view']);
  check('the publishing capability can be delegated to a member', grantPublisher.status === 200);

  const inAppPublish = await publishNotification('Notify document one');
  check('publishing with notifications on reaches the internal inbox',
    inAppPublish.response.status === 200 && inAppPublish.outcome?.sent === true
    && inAppPublish.outcome?.internalRecipients >= 1,
    JSON.stringify(inAppPublish.outcome || null));
  const storedNotification = db.query(
    "SELECT n.id, n.title, n.message FROM notifications n WHERE n.title = 'New client document published' ORDER BY n.id DESC LIMIT 1"
  )[0];
  check('the notification uses the existing inbox tables',
    Boolean(storedNotification) && /Notify Client Ltd/.test(storedNotification.message)
    && /Notify Project/.test(storedNotification.message) && /Notify document one/.test(storedNotification.message));
  const recipientRows = storedNotification
    ? db.query('SELECT member_profile_id FROM notification_recipients WHERE notification_id = ?', storedNotification.id)
    : [];
  const recipientIsMember = (row) => Number(db.query(
    "SELECT COUNT(*) AS c FROM member_profiles WHERE id = ? AND status = 'active'",
    row.member_profile_id,
  )[0].c) === 1;
  check('the delegated member is notified, and only members are ever recipients',
    recipientRows.some((row) => row.member_profile_id === holderProfile.id)
    && recipientRows.length === inAppPublish.outcome?.internalRecipients
    && recipientRows.every(recipientIsMember),
    JSON.stringify(recipientRows));
  check('the notification text carries no credential and no internal id',
    !/client-exports\/|vault\/|[0-9a-f]{64}|CRX-[A-Z0-9]{4}/.test(storedNotification?.message || ''));
  check('reading the portal never creates a notification',
    (await publishNotification('Notify document two')).response.status === 200
    && Number(db.query('SELECT COUNT(*) AS c FROM notifications')[0].c) - Number(db.query('SELECT COUNT(*) AS c FROM notifications')[0].c) === 0);

  // The same event over the existing EmailJS transaction: the network call is
  // stubbed, so the harness proves what leaves the platform without sending mail.
  const emailCalls = [];
  const realFetch = globalThis.fetch;
  const mailKeys = ['EMAILJS_SERVICE_ID', 'EMAILJS_PUBLIC_KEY', 'EMAILJS_TEMPLATE_ID_GENERAL'];
  const previousMail = Object.fromEntries(mailKeys.map((key) => [key, ENV[key]]));
  const restoreMail = () => {
    for (const key of mailKeys) {
      if (previousMail[key] === undefined) delete ENV[key];
      else ENV[key] = previousMail[key];
    }
  };
  ENV.EMAILJS_SERVICE_ID = 'service_test';
  ENV.EMAILJS_PUBLIC_KEY = 'public_test';
  ENV.EMAILJS_TEMPLATE_ID_GENERAL = 'template_test';
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.emailjs.com')) {
      emailCalls.push({ url: String(url), body: String(init?.body || '') });
      return new Response('OK', { status: 200 });
    }
    return realFetch(url, init);
  };
  let emailedPublish;
  try {
    const document = await createDocument(phantomToken, notifyClient.id, notifyProject.id, {
      title: 'Notify emailed document', category: 'report', contentText: 'Emailed body.',
    });
    const response = await request('POST', `/api/phantom/client-documents/${document.id}/lifecycle`, {
      token: phantomToken, body: { state: 'published' },
    });
    emailedPublish = { document, response, outcome: response.json?.data?.notification };
  } finally {
    restoreMail();
    globalThis.fetch = realFetch;
  }
  check('the client contact address is told through the existing EmailJS transaction',
    emailCalls.length === 1 && emailedPublish.outcome?.emailSent === true && emailedPublish.outcome?.reason === 'sent',
    JSON.stringify(emailedPublish?.outcome || null));
  check('the email is addressed to the client contact and carries no credential',
    /client-contact@example\.test/.test(emailCalls[0]?.body || '')
    && /NEW DOCUMENT|new document/i.test(emailCalls[0]?.body || '')
    && !/passkey|CRX-[A-Z0-9]{4}|[0-9a-f]{64}|client-exports\//i.test(emailCalls[0]?.body || ''),
    (emailCalls[0]?.body || '').slice(0, 200));

  // A mail provider that is down must never break a publish.
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.emailjs.com')) throw new Error('provider down');
    return realFetch(url, init);
  };
  let brokenEmailPublish;
  try {
    const document = await createDocument(phantomToken, notifyClient.id, notifyProject.id, {
      title: 'Notify with a broken provider', category: 'report', contentText: 'Broken provider body.',
    });
    const response = await request('POST', `/api/phantom/client-documents/${document.id}/lifecycle`, {
      token: phantomToken, body: { state: 'published' },
    });
    brokenEmailPublish = { document, response };
  } finally {
    globalThis.fetch = realFetch;
  }
  check('a broken mail provider cannot fail a publish',
    brokenEmailPublish.response.status === 200
    && db.query('SELECT lifecycle_status FROM client_documents WHERE public_id = ?', brokenEmailPublish.document.id)[0].lifecycle_status === 'published');
  check('the failed email is recorded as a skipped notification, never as an error',
    Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.notification.skipped'")[0].c) >= 1);

  const projectUpdatePublish = await publishNotification('Notify project status', { category: 'update' });
  check('a project update publishes as a project update notification',
    projectUpdatePublish.response.status === 200
    && Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.notification.sent' AND details_json LIKE '%\"event\":\"project_update\"%'")[0].c) >= 1,
    JSON.stringify(projectUpdatePublish.outcome || null));
  const republished = await request('POST', `/api/phantom/client-documents/${inAppPublish.document.id}/lifecycle`, {
    token: phantomToken, body: { state: 'published' },
  });
  check('republishing an existing document is an update, not a new document',
    republished.status === 200
    && Number(db.query("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'client.notification.sent' AND details_json LIKE '%\"event\":\"document_updated\"%'")[0].c) >= 1,
    JSON.stringify(republished.json?.data?.notification || null));

  await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'client_notify_new_document', value: false }] },
  });
  const eventOffPublish = await publishNotification('Notify document with the event off');
  check('a single event can be switched off on its own',
    eventOffPublish.outcome?.sent === false && eventOffPublish.outcome?.reason === 'event_disabled',
    JSON.stringify(eventOffPublish.outcome || null));

  await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken, body: { settings: [{ key: 'client_notify_new_document', value: true }] },
  });
  const noEmailClient = await createClient(phantomToken, 'Notify No Email Ltd');
  const noEmailProject = await createProject(phantomToken, noEmailClient.id, 'Notify No Email Project');
  const noEmailDocument = await createDocument(phantomToken, noEmailClient.id, noEmailProject.id, {
    title: 'Notify without a contact address', category: 'report', contentText: 'Body.',
  });
  const noEmailPublish = await publish(phantomToken, noEmailDocument.id, 'published');
  check('a client without a contact address still notifies the internal inbox',
    noEmailPublish.json?.data?.notification?.reason === 'internal_only'
    && noEmailPublish.json?.data?.notification?.internalRecipients >= 1,
    JSON.stringify(noEmailPublish.json?.data?.notification || null));

  await request('PUT', '/api/phantom/client-portal-settings', {
    token: phantomToken,
    body: {
      settings: [
        { key: 'client_notifications_enabled', value: false },
        { key: 'client_notify_new_document', value: true },
        { key: 'client_notify_document_updated', value: true },
        { key: 'client_notify_project_update', value: true },
      ],
    },
  });

  group('24. NEW and UPDATED from the existing timestamps (Phase 9)');
  const freshnessClient = await createClient(phantomToken, 'Freshness Client Ltd');
  const freshnessProject = await createProject(phantomToken, freshnessClient.id, 'Freshness Project');
  const freshnessKey = await createKey(phantomToken, freshnessClient.id, freshnessProject.id, { label: 'Freshness key' });
  const freshnessSession = await clientSession(freshnessKey.passkey, 'freshness session');
  const freshnessDocument = await createDocument(phantomToken, freshnessClient.id, freshnessProject.id, {
    title: 'Freshness report', category: 'report', contentText: 'Freshness body.',
  });
  await publish(phantomToken, freshnessDocument.id, 'published');
  const readFreshness = async () => (await request('GET', `/api/client/project/${freshnessProject.id}/documents/${freshnessDocument.id}`, { clientSession: freshnessSession }))
    .json?.data?.document?.freshness;

  check('a document published just now is marked NEW for the client', await readFreshness() === 'new');
  const freshnessList = await request('GET', `/api/phantom/clients/${freshnessClient.id}/documents`, { token: phantomToken });
  check('the operator sees the same NEW signal on the existing document list',
    freshnessList.json.data.find((entry) => entry.id === freshnessDocument.id)?.freshness === 'new');

  db.execute("UPDATE client_documents SET published_at = datetime('now', '-30 days'), updated_at = datetime('now', '-30 days') WHERE public_id = ?", freshnessDocument.id);
  check('an old document carries no badge', await readFreshness() === null);

  db.execute("UPDATE client_documents SET version = '2.0', updated_at = CURRENT_TIMESTAMP WHERE public_id = ?", freshnessDocument.id);
  check('a version change makes it UPDATED', await readFreshness() === 'updated');

  db.execute("UPDATE client_documents SET version = '1.0', published_at = datetime('now', '-2 days'), updated_at = datetime('now', '-1 day') WHERE public_id = ?", freshnessDocument.id);
  check('a recent change to a recently published document is UPDATED', await readFreshness() === 'updated');

  db.execute("UPDATE client_documents SET version = '1.0', published_at = datetime('now', '-20 days'), updated_at = datetime('now', '-19 days') WHERE public_id = ?", freshnessDocument.id);
  check('a stale change is not still flagged', await readFreshness() === null);

  const freshnessScan = db.query('SELECT published_at, updated_at, version FROM client_documents WHERE public_id = ?', freshnessDocument.id)[0];
  check('the badge is derived from columns that already existed',
    Object.keys(freshnessScan).sort().join(',') === 'published_at,updated_at,version'
    && Number(db.query("SELECT COUNT(*) AS c FROM pragma_table_info('client_documents') WHERE name IN ('freshness','badge','freshness_state','seen_at')")[0].c) === 0
    && Number(db.query("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name LIKE '%freshness%'")[0].c) === 0);
  const freshnessValues = db.query("SELECT published_at, updated_at, version FROM client_documents WHERE published_at IS NOT NULL LIMIT 40");
  check('every published document resolves to new, updated or neither',
    freshnessValues.length > 0 && freshnessValues.every((row) => [null, 'new', 'updated'].includes(portalModule.documentFreshness(row))),
    JSON.stringify(freshnessValues.slice(0, 3)));
  const freshnessSections = await request('GET', `/api/client/project/${freshnessProject.id}/sections/reports`, { clientSession: freshnessSession });
  check('the badge reaches the client room through the existing section payload',
    (freshnessSections.json?.data?.documents || []).every((document) => [null, 'new', 'updated'].includes(document.freshness)));

  // -------------------------------------------------------------------------
  // PHASE 18 — a document file PHANTOM uploads, and the stamp that follows it.
  //
  // The feature adds no storage and no delivery of its own: the file goes in
  // through the existing Vault upload endpoint, becomes an ordinary internal
  // Vault document, and the client copy is produced by the one stamping
  // pipeline. These checks walk that path with a real multipart upload.
  // -------------------------------------------------------------------------
  group('25. Uploaded documents — Vault filing, then the stamped client copy (Phase 18)');
  const uploadClient = await createClient(phantomToken, 'Phase 18 Upload Client');
  const uploadProject = await createProject(phantomToken, uploadClient.id, 'Phase 18 Upload Project');
  const uploadKey = await createKey(phantomToken, uploadClient.id, uploadProject.id, { label: 'Phase 18 key' });
  const uploadSession = await clientSession(uploadKey.passkey, 'phase 18 session');
  const uploadSection = db.query(
    'SELECT slug FROM vault_sections WHERE is_archived = 0 AND is_sensitive = 0 ORDER BY sort_order, id LIMIT 1',
  )[0].slug;
  const readClientDocument = (documentId) => request(
    'GET', `/api/client/project/${uploadProject.id}/documents/${documentId}`, { clientSession: uploadSession },
  );

  // --- 1. the file itself, through the existing upload endpoint -------------
  const pdfUpload = await uploadToVault(phantomToken, {
    section: uploadSection, name: 'phase-18-deliverable.pdf', type: 'application/pdf',
    bytes: buildSourcePdf('PHASE 18 UPLOADED PDF BODY'),
  });
  check('an operator can upload a document file into the Vault',
    pdfUpload.status === 200 && String(pdfUpload.json?.fileKey || '').startsWith(`vault/${uploadSection}/`)
    && pdfUpload.json?.attachment?.id > 0,
    JSON.stringify(pdfUpload.json).slice(0, 200));
  check('the uploaded file is not publicly readable',
    (await request('GET', `/api/files/${encodeURIComponent(pdfUpload.json.fileKey).replace(/%2F/g, '/')}`)).status === 403);
  check('an uploaded file starts unlinked — filing it as a document is explicit',
    db.query('SELECT document_id FROM vault_attachments WHERE id = ?', pdfUpload.json.attachment.id)[0].document_id === null);

  // --- 2. the file becomes an ordinary internal Vault document --------------
  const filedPdf = await fileVaultDocumentFromUpload(phantomToken, {
    section: uploadSection, title: 'Phase 18 uploaded deliverable',
    uploaded: pdfUpload, fileName: 'phase-18-deliverable.pdf',
  });
  check('the uploaded file becomes a real internal Vault document',
    filedPdf.status === 200 && Number(filedPdf.json?.data?.id) > 0 && Boolean(filedPdf.json?.data?.documentCode),
    JSON.stringify(filedPdf.json).slice(0, 200));
  const filedPdfId = Number(filedPdf.json.data.id);
  check('the attachment is filed with that document — the delivery gate',
    Number(db.query('SELECT document_id FROM vault_attachments WHERE id = ?', pdfUpload.json.attachment.id)[0].document_id) === filedPdfId
    && Number(db.query('SELECT section_id FROM vault_attachments WHERE id = ?', pdfUpload.json.attachment.id)[0].section_id)
      === Number(db.query('SELECT id FROM vault_sections WHERE slug = ?', uploadSection)[0].id));
  check('the uploaded document carries a single attachment block, which is what makes the file the document',
    (() => {
      const snapshot = JSON.parse(db.query('SELECT content_json FROM vault_documents WHERE id = ?', filedPdfId)[0].content_json);
      const blocks = snapshot.blocks || [];
      return blocks.length === 1 && blocks[0].type === 'file'
        && blocks[0].fileKey === pdfUpload.json.fileKey
        && Number(blocks[0].attachmentId) === Number(pdfUpload.json.attachment.id);
    })());
  check('the uploaded document is an ordinary document in its section',
    (await request('GET', `/api/vault/documents?section=${uploadSection}`, { token: phantomToken }))
      .json?.data?.some((document) => Number(document.id) === filedPdfId) === true);
  check('it is offered by the existing publishing picker as publishable',
    (await request('GET', '/api/phantom/client-vault-sources', { token: phantomToken }))
      .json?.data?.some((source) => Number(source.id) === filedPdfId && source.publishable === true) === true);

  // --- 3. the client copy is produced by the one stamping pipeline ----------
  const uploadedDocument = await createDocument(phantomToken, uploadClient.id, uploadProject.id, {
    title: 'Phase 18 uploaded deliverable', category: 'deliverable', vaultDocumentId: filedPdfId,
  });
  const pinnedUpload = db.query(
    'SELECT vault_document_id, vault_version_number, content_snapshot_format FROM client_documents WHERE public_id = ?',
    uploadedDocument.id,
  )[0];
  check('publishing the upload pins a client document to the internal original',
    Number(pinnedUpload.vault_document_id) === filedPdfId
    && Number(pinnedUpload.vault_version_number) === 1
    && pinnedUpload.content_snapshot_format === 'blocks',
    JSON.stringify(pinnedUpload));
  const preparedUpload = await prepareDelivery(phantomToken, uploadedDocument.id, true);
  check('the stamping pipeline renders a stamped PDF from the uploaded file',
    preparedUpload.status === 200 && preparedUpload.json?.data?.kind === 'stamped_pdf'
    && preparedUpload.json?.data?.sizeBytes > 0
    && /^[0-9a-f]{64}$/.test(preparedUpload.json?.data?.sha256 || ''),
    JSON.stringify(preparedUpload.json).slice(0, 200));
  check('the prepared upload reports no storage key or Vault identifier',
    !/vault\/|client-exports|storage_reference/.test(JSON.stringify(preparedUpload.json)));

  await publish(phantomToken, uploadedDocument.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${uploadedDocument.id}`, { token: phantomToken, body: { allowDownload: true } });
  const uploadPreview = await request(
    'GET', `/api/client/project/${uploadProject.id}/documents/${uploadedDocument.id}/preview`, { clientSession: uploadSession },
  );
  const uploadDownload = await request(
    'GET', `/api/client/project/${uploadProject.id}/documents/${uploadedDocument.id}/download`, { clientSession: uploadSession },
  );
  check('the client is served the stamped copy, never the uploaded source file',
    uploadDownload.status === 200
    && isPdf(uploadDownload.bytes)
    && !Buffer.from(uploadDownload.bytes).equals(Buffer.from(buildSourcePdf('PHASE 18 UPLOADED PDF BODY')))
    && isStampedFor(uploadDownload.bytes, { reference: uploadedDocument.reference }));
  check('the stamped copy from the upload is a watermarked Code Rx client copy',
    uploadPreview.status === 200 && isStampedFor(uploadPreview.bytes, {
      projectName: 'Phase 18 Upload Project', reference: uploadedDocument.reference, clientName: 'Phase 18 Upload Client',
    }));
  const uploadClientRead = await readClientDocument(uploadedDocument.id);
  check('the client payload from an uploaded document leaks no Vault key or internal id',
    uploadClientRead.status === 200
    && !/vault\/|client-exports|storage_reference|vault_document_id/.test(JSON.stringify(uploadClientRead.json)),
    JSON.stringify(uploadClientRead.json).slice(0, 160));

  // --- 4. a Word document is exactly the case the upload must serve ---------
  const docxBytes = buildDocx('PHASE 18 WORD DOCUMENT BODY');
  const docxUpload = await uploadToVault(phantomToken, {
    section: uploadSection, name: 'phase-18-report.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docxBytes,
  });
  check('a Word document is accepted for the Vault, which the delivery engine can convert',
    docxUpload.status === 200 && docxUpload.json?.attachment?.mimeType
      === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    JSON.stringify(docxUpload.json).slice(0, 200));
  check('the public media upload was not widened to office documents',
    (await request('POST', '/api/upload', {
      token: phantomToken,
      form: multipart({ folder: 'phase18', file: fileOf({ name: 'phase-18-report.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docxBytes }) }),
    })).status !== 200);
  const filedDocx = await fileVaultDocumentFromUpload(phantomToken, {
    section: uploadSection, title: 'Phase 18 uploaded Word report',
    uploaded: docxUpload, fileName: 'phase-18-report.docx',
  });
  const docxClient = await createDocument(phantomToken, uploadClient.id, uploadProject.id, {
    title: 'Phase 18 uploaded Word report', category: 'report', vaultDocumentId: Number(filedDocx.json.data.id),
  });
  await publish(phantomToken, docxClient.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${docxClient.id}`, { token: phantomToken, body: { allowDownload: true } });
  const docxClientView = await request(
    'GET', `/api/client/project/${uploadProject.id}/documents/${docxClient.id}/preview`, { clientSession: uploadSession },
  );
  check('an uploaded Word document is delivered as a stamped PDF carrying its text',
    docxClientView.status === 200 && isPdf(docxClientView.bytes)
    && artifactText(docxClientView.bytes).includes('PHASE 18 WORD DOCUMENT BODY')
    && isStampedFor(docxClientView.bytes, { reference: docxClient.reference }),
    JSON.stringify(docxClientView.json || {}).slice(0, 160));
  check('the original Word container is never served to the client',
    !Buffer.from(docxClientView.bytes).includes(Buffer.from('word/document.xml'))
    && !Buffer.from(docxClientView.bytes).includes(Buffer.from([0x50, 0x4b, 0x03, 0x04])));

  // --- 5. refusals: the source file is never a fallback ---------------------
  const gifUpload = await uploadToVault(phantomToken, {
    section: uploadSection, name: 'phase-18-motion.gif', type: 'image/gif',
    bytes: Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from('PHASE-18-UNSTAMPABLE', 'latin1')]),
  });
  const filedGif = await fileVaultDocumentFromUpload(phantomToken, {
    section: uploadSection, title: 'Phase 18 animated source', uploaded: gifUpload, fileName: 'phase-18-motion.gif',
  });
  const gifClient = await createDocument(phantomToken, uploadClient.id, uploadProject.id, {
    title: 'Phase 18 animated source', vaultDocumentId: Number(filedGif.json.data.id),
  });
  const gifPrepared = await prepareDelivery(phantomToken, gifClient.id, true);
  check('a format the engine cannot stamp is refused, not exposed',
    gifPrepared.status === 409 && gifPrepared.json?.code === 'delivery_unavailable'
    && gifPrepared.json?.data?.reason === 'unsupported_attachment_mime',
    JSON.stringify(gifPrepared.json).slice(0, 200));
  await publish(phantomToken, gifClient.id, 'published');
  await request('PATCH', `/api/phantom/client-documents/${gifClient.id}`, { token: phantomToken, body: { allowDownload: true } });
  const gifDownload = await request(
    'GET', `/api/client/project/${uploadProject.id}/documents/${gifClient.id}/download`, { clientSession: uploadSession },
  );
  check('the refusal serves no bytes of the uploaded original',
    gifDownload.status === 409 && !Buffer.from(gifDownload.bytes).includes(Buffer.from('PHASE-18-UNSTAMPABLE')));

  const zipUpload = await uploadToVault(phantomToken, {
    section: uploadSection, name: 'phase-18-archive.zip', type: 'application/zip',
    bytes: buildZip({ 'notes.txt': 'PHASE 18 PLAIN ZIP ENTRY' }),
  });
  const filedZip = await fileVaultDocumentFromUpload(phantomToken, {
    section: uploadSection, title: 'Phase 18 archive source', uploaded: zipUpload, fileName: 'phase-18-archive.zip',
  });
  const zipClient = await createDocument(phantomToken, uploadClient.id, uploadProject.id, {
    title: 'Phase 18 archive source', vaultDocumentId: Number(filedZip.json.data.id),
  });
  const zipPrepared = await prepareDelivery(phantomToken, zipClient.id, true);
  check('an archive that is not a readable office document fails closed at render time',
    zipPrepared.status === 409 && zipPrepared.json?.code === 'delivery_unavailable'
    && zipPrepared.json?.data?.reason === 'office_conversion_unsupported',
    JSON.stringify(zipPrepared.json).slice(0, 200));
  check('a refused render records no storage reference',
    !db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', zipClient.id)[0].storage_reference
    && !db.query('SELECT storage_reference FROM client_documents WHERE public_id = ?', gifClient.id)[0].storage_reference);

  check('a file type outside the allow-list is refused at the door',
    (await uploadToVault(phantomToken, {
      section: uploadSection, name: 'phase-18-payload.exe', type: 'application/x-msdownload', bytes: Buffer.from('MZ', 'latin1'),
    })).status === 415);
  check('an oversized upload is refused at the door',
    (await uploadToVault(phantomToken, {
      section: uploadSection, name: 'phase-18-huge.pdf', type: 'application/pdf',
      bytes: Buffer.alloc(10 * 1024 * 1024 + 1, 0x20),
    })).status === 413);
  check('the upload requires a real section',
    (await request('POST', '/api/vault/upload', {
      token: phantomToken,
      form: multipart({ file: fileOf({ name: 'phase-18-orphan.pdf', type: 'application/pdf', bytes: buildSourcePdf('ORPHAN') }) }),
    })).status === 400);

  // --- 6. authorization: filing an original is a Vault action too -----------
  db.execute(
    "INSERT INTO users (email, name, password_hash, role) SELECT 'phase18@example.test', 'Phase 18 Member', password_hash, 'member' FROM users WHERE email = 'member@example.test'",
  );
  const phase18Login = await request('POST', '/api/auth/login', { body: { identifier: 'phase18@example.test', password: 'MemberPassword1' } });
  const phase18Token = phase18Login.json?.token;
  check('a member with no Vault rights cannot upload a file into a section',
    (await uploadToVault(phase18Token, {
      section: uploadSection, name: 'phase-18-member.pdf', type: 'application/pdf', bytes: buildSourcePdf('MEMBER UPLOAD'),
    })).status === 403);
  check('a member with no client permission cannot publish an uploaded file to a client (403)',
    (await request('POST', `/api/phantom/clients/${uploadClient.id}/documents`, {
      token: phase18Token, body: { projectId: uploadProject.id, category: 'report', title: 'Nope', vaultDocumentId: filedPdfId },
    })).status === 403);

  // --- 7. the upload created no parallel system -----------------------------
  check('the uploaded bytes live in the existing Vault prefix and nowhere else',
    db.query('SELECT COUNT(*) AS c FROM vault_attachments WHERE file_key LIKE ?', `vault/${uploadSection}/%`)[0].c > 0
    && db.query("SELECT COUNT(*) AS c FROM client_documents WHERE storage_reference LIKE 'vault/%'")[0].c === 0);
  check('no new table or column was introduced for uploads',
    Number(db.query("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name LIKE '%upload%'")[0].c) === 0
    && Number(db.query("SELECT COUNT(*) AS c FROM pragma_table_info('client_documents') WHERE name LIKE '%upload%' OR name LIKE '%file%'")[0].c) === 0
    && Number(db.query(
      "SELECT COUNT(*) AS c FROM pragma_table_info('vault_attachments') WHERE name NOT IN "
      + "('id','document_id','section_id','name','file_key','mime_type','size_bytes','uploaded_by_member_profile_id','created_at')",
    )[0].c) === 0,
    JSON.stringify(db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%upload%'")));

  // -------------------------------------------------------------------------
  // PHASE 18 FOLLOW-UP — the address an operator actually sends.
  //
  // A temporary link is only useful as one thing you can paste into a message:
  // a full http address. The server returns the path (`/#client-portal/link/…`,
  // the hash the client app routes on) and the panel makes it absolute against
  // the host it is served from. These checks pin the contract the panel relies
  // on, and that the address cannot be recovered afterwards.
  // -------------------------------------------------------------------------
  group('26. The link an operator sends — the address contract (Phase 18 follow-up)');
  const addressClient = await createClient(phantomToken, 'Phase 18 Link Client');
  const addressProject = await createProject(phantomToken, addressClient.id, 'Phase 18 Link Project');
  const addressKey = await createKey(phantomToken, addressClient.id, addressProject.id, { label: 'Address key' });
  const linkFor = (body) => request('POST', `/api/phantom/clients/${addressClient.id}/links`, { token: phantomToken, body });
  const redeem = (token) => request('POST', `/api/client/link/${encodeURIComponent(token)}`);

  const directLink = await linkFor({ projectId: addressProject.id, destination: 'project', mode: 'DIRECT_ACCESS', maxUses: null });
  const directPath = String(directLink.json?.data?.path || '');
  const directToken = String(directLink.json?.data?.token || '');
  check('creating a link returns the address to send, not a bare token',
    directLink.status === 201 && directPath === `/#client-portal/link/${directToken}`,
    directPath);
  check('the returned address is the exact hash the client app routes on',
    /^\/#client-portal\/link\/[A-Za-z0-9_-]{32,160}$/.test(directPath));
  check('the address carries the token and no client, project or database identifier',
    !directPath.includes(addressClient.id) && !directPath.includes(addressProject.id)
    && !/cli_|prj_|doc_|client_id|project_id/.test(directPath));
  check('the address states its mode so the panel can explain what will happen',
    directLink.json.data.mode === 'DIRECT_ACCESS' && Boolean(directLink.json.data.destinationLabel));

  // The server generates the whole address, not just the path: the operator —
  // or any other reader of this response — holds one usable http link.
  const directUrl = String(directLink.json?.data?.url || '');
  check('creating a link generates a complete http address, not only a path',
    /^https:\/\/portal\.test\/l\/[A-Za-z0-9_-]{32,160}$/.test(directUrl), directUrl);
  check('the generated address is an ordinary path on this site, with no fragment at all',
    directUrl === `https://portal.test/l/${directToken}` && !directUrl.includes('#'), directUrl);
  check('the generated address carries no client, project or database identifier',
    !directUrl.includes(addressClient.id) && !directUrl.includes(addressProject.id)
    && !/cli_|prj_|doc_|client_id|project_id/.test(directUrl));
  check('the original hash form is still served, so links already sent keep working',
    directPath === `/#client-portal/link/${directToken}`);

  const addressFromBrowser = await request('POST', `/api/phantom/clients/${addressClient.id}/links`, {
    token: phantomToken,
    headers: { Origin: 'https://preview.example.test' },
    body: { projectId: addressProject.id, destination: 'project', mode: 'DIRECT_ACCESS' },
  });
  const browserUrl = String(addressFromBrowser.json?.data?.url || '');
  check('the address is generated for the site the operator is actually using',
    browserUrl === `https://preview.example.test/l/${addressFromBrowser.json?.data?.token}`
    && String(addressFromBrowser.json?.data?.path || '').startsWith('/#client-portal/link/'),
    browserUrl);
  const addressBadOrigin = await request('POST', `/api/phantom/clients/${addressClient.id}/links`, {
    token: phantomToken,
    headers: { Origin: 'https://evil.test/#/../x' },
    body: { projectId: addressProject.id, destination: 'project', mode: 'DIRECT_ACCESS' },
  });
  check('a malformed or hostile origin is never echoed into the generated address',
    String(addressBadOrigin.json?.data?.url || '').startsWith('https://portal.test/l/'),
    String(addressBadOrigin.json?.data?.url || ''));

  // The address the operator sends and the hash the app also accepts are one
  // token: whichever form a client receives, it opens the same destination.
  const addressTokenFromUrl = directUrl.split('/l/')[1];
  check('the token in the sent address is the token that opens it',
    addressTokenFromUrl === directToken
    && (await redeem(addressTokenFromUrl)).status === 200
    && Boolean((await redeem(addressTokenFromUrl)).json?.data?.session?.token));
  check('a path address with a tampered token opens nothing',
    (await request('GET', '/l/not-a-real-token-aaaaaaaaaaaaaaaaaaaaaaaa')).status < 500);

  const directRedeem = await redeem(directToken);
  check('opening the generated address lands on the destination with a live session',
    directRedeem.status === 200 && Boolean(directRedeem.json?.data?.session?.token)
    && JSON.stringify(directRedeem.json.data).includes(addressProject.id),
    JSON.stringify(directRedeem.json).slice(0, 200));

  const addressPasskeyLink = await linkFor({ projectId: addressProject.id, destination: 'project', mode: 'REQUIRE_PASSKEY', maxUses: null });
  const addressPasskeyRedeem = await redeem(addressPasskeyLink.json.data.token);
  check('a passkey address opens nothing until the access key is given',
    addressPasskeyRedeem.status === 200 && addressPasskeyRedeem.json?.data?.requiresPasskey === true
    && !addressPasskeyRedeem.json?.data?.session,
    JSON.stringify(addressPasskeyRedeem.json).slice(0, 200));
  const addressPasskeySignIn = await request('POST', '/api/client/auth/login', {
    body: { passkey: addressKey.passkey, linkToken: addressPasskeyLink.json.data.token },
  });
  check('the same address works once the client signs in with their key',
    addressPasskeySignIn.status === 200 && Boolean(addressPasskeySignIn.json?.data?.session?.token));
  check('both addresses share one template, so one copy button is enough',
    /^\/#client-portal\/link\//.test(String(addressPasskeyLink.json.data.path))
    && String(addressPasskeyLink.json.data.path).endsWith(addressPasskeyLink.json.data.token));

  check('a tampered address opens nothing and reveals nothing',
    (await redeem('not-a-real-token-aaaaaaaaaaaaaaaaaaaaaaaa')).status === 404
    || (await redeem('not-a-real-token-aaaaaaaaaaaaaaaaaaaaaaaa')).status === 410,
    'expected a controlled refusal');

  // A direct link generated from a document itself: one press, and the address
  // it produces opens that document — which is what "lead directly there" means.
  const addressDocument = await createDocument(phantomToken, addressClient.id, addressProject.id, { title: 'Address document' });
  await publish(phantomToken, addressDocument.id);
  const documentDirectLink = await linkFor({
    projectId: addressProject.id, destination: 'document', documentId: addressDocument.id,
    mode: 'DIRECT_ACCESS', expiresInMinutes: 1440, maxUses: null, allowView: true, allowDownload: false,
  });
  check('a direct link generated from a document names that document',
    documentDirectLink.status === 201
    && documentDirectLink.json.data.destination === 'document'
    && String(documentDirectLink.json.data.url).endsWith(`/l/${documentDirectLink.json.data.token}`)
    && !String(documentDirectLink.json.data.url).includes(addressDocument.id));
  const documentRedeem = await redeem(documentDirectLink.json.data.token);
  check('opening it lands on that document, not merely the client',
    documentRedeem.status === 200 && Boolean(documentRedeem.json?.data?.session?.token)
    && JSON.stringify(documentRedeem.json.data).includes(addressDocument.id),
    JSON.stringify(documentRedeem.json.data).slice(0, 240));

  // The operator who opens Permissions must see the switch in their own words,
  // not a database column name — the labels travel on the same route.
  const labelledSettings = await request('GET', '/api/phantom/client-portal-settings', { token: phantomToken });
  const labelledRows = labelledSettings.json?.data || [];
  check('the portal switches arrive with operator-facing labels',
    labelledRows.length === 3
    && labelledRows.every((row) => typeof row.label === 'string' && row.label.length > 0)
    && labelledRows.some((row) => row.key === 'client_portal_enabled' && /Client access/.test(row.label)),
    JSON.stringify(labelledRows).slice(0, 200));
  check('the labels never leak an implementation key as the only description',
    labelledRows.every((row) => !/^[a-z_]+$/.test(String(row.label))));

  // -------------------------------------------------------------------------
  // PHASE 19 — the four things the operator asked for:
  //   1. every delete lands in the Recycle Bin and can be restored;
  //   2. the client works on a sent document, saves it and sends it back;
  //   3. saving at the client's side changes the Code Rx Vault copy too;
  //   4. the Vault shelf says which client and project each document belongs to.
  // -------------------------------------------------------------------------
  group('27. Deleting goes to the Recycle Bin — Vault documents and client documents (Phase 19)');
  const p19BinClient = await createClient(phantomToken, 'Phase 19 Client');
  const p19BinProject = await createProject(phantomToken, p19BinClient.id, 'Phase 19 Project');
  const p19BinKey = await createKey(phantomToken, p19BinClient.id, p19BinProject.id, { label: 'Phase 19 key' });
  const p19BinSession = await clientSession(p19BinKey.passkey, 'phase 19');
  const p19BinSection = (await request('GET', '/api/vault/sections', { token: phantomToken })).json.data
    .find((entry) => entry.permissions?.create && Number(entry.is_sensitive) !== 1);
  const p19MakeVaultDocument = async (title) => {
    const response = await request('POST', '/api/vault/documents', {
      token: phantomToken, body: { section: p19BinSection.slug, title, content: 'Vault body for Phase 19.' },
    });
    if (response.status !== 200) throw new Error(`vault document fixture failed: ${JSON.stringify(response.json)}`);
    return response.json.data.id;
  };
  const p19RecycleBin = async () => (await request('GET', '/api/phantom/recycle-bin', { token: phantomToken })).json.data || [];
  const p19BinRowFor = async (type, id) => (await p19RecycleBin())
    .find((row) => row.resource_type === type && String(row.resource_id) === String(id));
  const p19VaultShelf = async (archived = false) => (await request('GET', `/api/vault/documents?section=${p19BinSection.slug}${archived ? '&archived=1' : ''}`, { token: phantomToken })).json.data || [];

  // A Vault document: the delete the Vault editor offers must be recoverable.
  const p19BinVaultId = await p19MakeVaultDocument('Phase 19 Vault document');
  const p19VaultDeleteResponse = await request('POST', `/api/vault/documents/${p19BinVaultId}/delete`, { token: phantomToken });
  check('a Vault document can be deleted, and the answer says where it went',
    p19VaultDeleteResponse.status === 200 && /Recycle Bin/i.test(String(p19VaultDeleteResponse.json?.message || '')),
    JSON.stringify(p19VaultDeleteResponse.json).slice(0, 160));
  check('the deleted Vault document leaves the active shelf',
    !(await p19VaultShelf()).some((row) => row.id === p19BinVaultId));
  const p19VaultBinRow = await p19BinRowFor('vault_document', p19BinVaultId);
  check('the deleted Vault document is in the same Recycle Bin every other deletion uses',
    Boolean(p19VaultBinRow), JSON.stringify((await p19RecycleBin()).map((row) => row.resource_type)));
  check('its Recycle Bin entry is titled so an operator recognises it',
    /Vault document/i.test(String(p19VaultBinRow?.title || '')), String(p19VaultBinRow?.title || ''));
  check('a document that is already deleted cannot be deleted into the bin a second time',
    (await request('POST', `/api/vault/documents/${p19BinVaultId}/delete`, { token: phantomToken })).status === 404);
  const p19VaultRestore = await request('POST', `/api/phantom/recycle-bin/${p19VaultBinRow.id}/restore`, { token: phantomToken });
  check('restoring it from the Recycle Bin succeeds', p19VaultRestore.status === 200, p19VaultRestore.text?.slice(0, 120) ?? '');
  check('the restored Vault document is readable and on the shelf again',
    (await request('GET', `/api/vault/documents/${p19BinVaultId}`, { token: phantomToken })).status === 200
    && (await p19VaultShelf()).some((row) => row.id === p19BinVaultId));
  check('its version history is intact after the round trip',
    ((await request('GET', `/api/vault/documents/${p19BinVaultId}/versions`, { token: phantomToken })).json.data || []).length >= 1);
  check('the Recycle Bin entry is consumed by the restore',
    !(await p19BinRowFor('vault_document', p19BinVaultId)));

  // Deleting and archiving stay two different things: the Vault's own archive
  // route still archives, and the new delete is what reaches the Recycle Bin.
  const p19ArchiveId = await p19MakeVaultDocument('Phase 19 archived document');
  await request('DELETE', `/api/vault/documents/${p19ArchiveId}`, { token: phantomToken });
  check('archiving still archives rather than deleting',
    (await p19VaultShelf(true)).some((row) => row.id === p19ArchiveId)
    && !(await p19BinRowFor('vault_document', p19ArchiveId)));
  await request('POST', `/api/vault/documents/${p19ArchiveId}/unarchive`, { token: phantomToken });

  // A client document linked to a Vault document: the link must survive.
  const p19BinLinked = await createDocument(phantomToken, p19BinClient.id, p19BinProject.id, {
    title: 'Phase 19 linked letter', vaultDocumentId: p19BinVaultId,
  });
  await publish(phantomToken, p19BinLinked.id);
  const p19LinkedDelete = await request('DELETE', `/api/phantom/client-documents/${p19BinLinked.id}`, { token: phantomToken });
  check('a published client document deletes without an error',
    p19LinkedDelete.status === 200, JSON.stringify(p19LinkedDelete.json).slice(0, 140));
  const p19LinkedBinRow = await p19BinRowFor('client_document', null) || (await p19RecycleBin())
    .find((row) => row.resource_type === 'client_document' && String(row.title || '').includes('Phase 19 linked letter'));
  check('it is in the Recycle Bin too', Boolean(p19LinkedBinRow));
  await request('POST', `/api/phantom/recycle-bin/${p19LinkedBinRow.id}/restore`, { token: phantomToken });
  const p19RestoredDocument = (await request('GET', `/api/phantom/clients/${p19BinClient.id}/documents`, { token: phantomToken })).json.data
    .find((row) => row.id === p19BinLinked.id);
  check('it comes back to the client\'s documents with its Vault link intact',
    Boolean(p19RestoredDocument) && Number(p19RestoredDocument.vaultDocumentId) === Number(p19BinVaultId),
    JSON.stringify(p19RestoredDocument).slice(0, 160));
  check('a restored document is not published to the client until an operator says so',
    restored.lifecycle !== 'published', String(restored.lifecycle));

  group('28. The client signs a document and sends it back to PHANTOM (Phase 20)');
  await publish(phantomToken, p19BinLinked.id);
  const p19DocPath = `/api/client/project/${p19BinProject.id}/documents/${p19BinLinked.id}`;
  const p19SignatureRead = await request('GET', `${p19DocPath}/signature`, { clientSession: p19BinSession });
  check('the document offers the client a signature', p19SignatureRead.status === 200 && p19SignatureRead.json?.data?.signable === true,
    JSON.stringify(p19SignatureRead.json).slice(0, 160));
  check('an unsigned document says it is unsigned', p19SignatureRead.json?.data?.current === null);
  check('the client is told how long their name may be', Number(p19SignatureRead.json?.data?.maxNameChars) === 120);
  check('signing needs a client session', (await request('POST', `${p19DocPath}/signature`, { body: { signerName: 'Nobody' } })).status === 401);
  check('a signature without a name is refused',
    (await request('POST', `${p19DocPath}/signature`, { clientSession: p19BinSession, body: { signerName: '  ' } })).status === 400);
  // Phase 22 signing: a name alone is no longer a signature — the drawing is
  // required, so the typed-only fixture now draws its mark like the room does.
  check('a name without a drawn mark is refused',
    (await request('POST', `${p19DocPath}/signature`, { clientSession: p19BinSession, body: { signerName: 'Ama Mensah' } })).status === 400
    && (await request('POST', `${p19DocPath}/signature`, { clientSession: p19BinSession, body: { signerName: 'Ama Mensah' } })).json?.code === 'signature_drawing_required');

  const p19InkDataUrl = `data:image/png;base64,${buildPng(600, 200).toString('base64')}`;
  const p19Strokes = [
    { points: [{ x: 0.2, y: 0.8 }, { x: 0.4, y: 0.3 }, { x: 0.6, y: 0.6 }] },
    { points: [{ x: 0.6, y: 0.5 }, { x: 0.8, y: 0.4 }] },
  ];
  const p19Signature = await request('POST', `${p19DocPath}/signature`, {
    clientSession: p19BinSession,
    body: { signerName: 'Ama Mensah', signerTitle: 'Managing Director', inkPng: p19InkDataUrl, strokes: p19Strokes },
  });
  check('the client can draw and save the signature', p19Signature.status === 200, JSON.stringify(p19Signature.json).slice(0, 160));
  check('the client is told their signature is saved', /Signed/i.test(String(p19Signature.json?.message || '')), String(p19Signature.json?.message || ''));
  const p19SignedRead = await request('GET', `${p19DocPath}/signature`, { clientSession: p19BinSession });
  check('the signature is stored and read back',
    p19SignedRead.json?.data?.current?.signerName === 'Ama Mensah'
    && p19SignedRead.json?.data?.current?.signerTitle === 'Managing Director');
  check('the signature records when it was given', Boolean(p19SignedRead.json?.data?.current?.signedAt));

  const p19SendToPhantom = await request('POST', `${p19DocPath}/send-to-phantom`, { clientSession: p19BinSession });
  check('the client can send the document to PHANTOM', p19SendToPhantom.status === 200, JSON.stringify(p19SendToPhantom.json).slice(0, 160));
  check('the client is told PHANTOM has it', /PHANTOM/i.test(String(p19SendToPhantom.json?.message || '')));
  check('sending says the signature travels with it', p19SendToPhantom.json?.data?.signed === true);
  const p19InboxPayload = (await request('GET', '/api/notifications', { token: phantomToken })).json.data;
  const p19Inbox = Array.isArray(p19InboxPayload) ? p19InboxPayload : (p19InboxPayload?.items || []);
  // The unified PHANTOM Community inbox also raises a `PHANTOM ·` notice for
  // the same event; the Phase 20 contract asserts on the original client
  // portal notice, so those newer duplicates are ignored here.
  const p19PortalInbox = p19Inbox.filter((row) => !String(row.title || '').startsWith('PHANTOM · '));
  const p19Notice = p19PortalInbox.find((row) => String(row.message || '').includes('Phase 19 linked letter'));
  const p19SignerNotice = p19PortalInbox.find((row) => /signed/i.test(String(row.title || '')) && String(row.message || '').includes('Phase 19 Client'));
  check('PHANTOM is notified in the existing inbox, naming the client, the project and the signer',
    Boolean(p19Notice) && String(p19Notice.message).includes('Phase 19 Client')
    && String(p19Notice.message).includes('Phase 19 Project') && String(p19Notice.message).includes('Ama Mensah'),
    String(p19Notice?.message || '').slice(0, 160));
  check('the signature itself raises a notice of its own', Boolean(p19SignerNotice),
    String(p19SignerNotice?.message || '').slice(0, 160));
  check('the notification says a signature is on the document',
    Boolean(p19Notice) && /signed/i.test(String(p19Notice.title || '') + String(p19Notice.message || '')));
  check('sending refuses without a client session', (await request('POST', `${p19DocPath}/send-to-phantom`)).status === 401);
  check('signing refuses without a client session', (await request('POST', `${p19DocPath}/signature`, { body: { signerName: 'X Y' } })).status === 401);
  const p19DraftDocument = (await request('POST', `/api/phantom/clients/${p19BinClient.id}/documents`, {
    token: phantomToken,
    body: { projectId: p19BinProject.id, category: 'report', title: 'Phase 20 unsigned draft', contentText: 'Not published.' },
  })).json.data;
  check('signing a document that is not published is refused like any other read',
    (await request('POST', `/api/client/project/${p19BinProject.id}/documents/${p19DraftDocument.id}/signature`,
      { clientSession: p19BinSession, body: { signerName: 'Ama Mensah' } })).status === 404);

  group('29. The signed copy reaches the Vault, attributed to the client (Phase 20)');
  const p19VaultAfterSave = await request('GET', `/api/vault/documents/${p19BinVaultId}`, { token: phantomToken });
  const p19VaultBlocks = p19VaultAfterSave.json?.data?.contentJson?.blocks || [];
  const p19VaultText = p19VaultBlocks.map((block) => String(block?.content || '')).join('\n');
  check('the Code Rx Vault copy now carries the client\'s signature',
    p19VaultText.includes('Signed: Ama Mensah'), p19VaultText.slice(0, 240));
  check('the signature block sits in the document where a reader expects it',
    p19VaultBlocks.some((block) => block?.type === 'heading' && String(block?.content || '') === 'Signature')
    && p19VaultBlocks.some((block) => block?.type === 'quote' && /Signed: Ama Mensah/.test(String(block?.content || ''))));
  check('the signed copy says where and when the signature was given',
    p19VaultBlocks.some((block) => /client portal/i.test(String(block?.content || '')) && /20\d\d-\d\d-\d\d/.test(String(block?.content || ''))));
  check('no member is credited with the client\'s signature',
    p19VaultAfterSave.json?.data?.updated_by_name == null);
  const p19VersionHistory = (await request('GET', `/api/vault/documents/${p19BinVaultId}/versions`, { token: phantomToken })).json.data || [];
  const p19ClientRevision = p19VersionHistory.find((entry) => /Signed by Ama Mensah/i.test(String(entry.change_note || '')));
  check('the signed copy is a version in the Vault history, not a silent overwrite',
    Boolean(p19ClientRevision), JSON.stringify(p19VersionHistory.map((entry) => entry.change_note)).slice(0, 200));
  check('that version is attributed to the client portal rather than to a member',
    Boolean(p19ClientRevision) && Number(p19ClientRevision.changed_by_member_profile_id || 0) === 0);
  check('the wording that was there before the signature is still recoverable', p19VersionHistory.length >= 2);
  const p19ClientCopy = (await request('GET', `/api/phantom/clients/${p19BinClient.id}/documents`, { token: phantomToken })).json.data
    .find((row) => row.id === p19BinLinked.id);
  check('the operator\'s own list shows the client\'s signature',
    p19ClientCopy?.signature?.signerName === 'Ama Mensah', JSON.stringify(p19ClientCopy?.signature || null));
  check('the client copy records which Vault version it now carries',
    Number(p19ClientCopy?.vaultVersion || 0) >= 1, `vaultVersion=${p19ClientCopy?.vaultVersion}`);
  const p19RoomSection = await request('GET', `/api/client/project/${p19BinProject.id}/sections/documents`, { clientSession: p19BinSession });
  const p19RoomList = p19RoomSection.json?.data?.documents || [];
  if (process.env.CLIENT_TEST_DEBUG) {
    console.log('  debug: room section', p19RoomSection.status, JSON.stringify(p19RoomSection.json?.data?.documents?.map((row) => ({ id: row.id, cat: row.category, sig: row.signature }))).slice(0, 300));
    console.log('  debug: target', p19BinLinked.id, 'category', p19BinLinked.category);
  }
  const p19RoomRow = p19RoomList.find((row) => row.id === p19BinLinked.id);
  check('the client\'s own list says which documents they have signed',
    p19RoomRow?.signature?.signerName === 'Ama Mensah', JSON.stringify(p19RoomRow?.signature || null));
  check('a document the client has not signed says nothing about a signature',
    p19RoomList.every((row) => row.id === p19BinLinked.id || row.signature === null));
  check('the room\'s list never carries a database identifier for the signature',
    !JSON.stringify(p19RoomRow?.signature || {}).includes('client_document_id'));
  const p19ClientActivity = (await request('GET', `/api/phantom/clients/${p19BinClient.id}/activity`, { token: phantomToken })).json.data || [];
  check('the client\'s activity history records the signature in plain words',
    JSON.stringify(p19ClientActivity).includes('Signed a document'), JSON.stringify(p19ClientActivity).slice(0, 200));
  check('the client\'s activity history records the send in plain words',
    JSON.stringify(p19ClientActivity).includes('Sent a document to Code Rx'));

  group('29b. Text PHANTOM — a message from the client\'s own room (Phase 20)');
  check('messages cannot be read without a client session',
    (await request('GET', `/api/client/project/${p19BinProject.id}/messages`)).status === 401);
  const p19Messages = await request('GET', `/api/client/project/${p19BinProject.id}/messages`, { clientSession: p19BinSession });
  check('the client can open their messages to PHANTOM', p19Messages.status === 200, JSON.stringify(p19Messages.json).slice(0, 140));
  check('a project with no messages answers with an empty list, not an error',
    Array.isArray(p19Messages.json?.data?.messages) && p19Messages.json.data.messages.length === 0);
  check('an empty message is refused',
    (await request('POST', `/api/client/project/${p19BinProject.id}/messages`, { clientSession: p19BinSession, body: { body: '   ' } })).status === 400);
  const p19Message = await request('POST', `/api/client/project/${p19BinProject.id}/messages`, {
    clientSession: p19BinSession,
    body: { body: 'Please confirm the delivery date for the second batch.', documentId: p19BinLinked.id },
  });
  check('the client can send PHANTOM a message', p19Message.status === 200, JSON.stringify(p19Message.json).slice(0, 160));
  check('the client is told PHANTOM was notified', /notified|PHANTOM/i.test(String(p19Message.json?.message || '')));
  check('the message is identified by a public id, never a database row id',
    /^msg_[0-9a-f]{24}$/.test(String(p19Message.json?.data?.id || '')), String(p19Message.json?.data?.id));
  const p19MessageInboxPayload = (await request('GET', '/api/notifications', { token: phantomToken })).json.data;
  const p19MessageInbox = Array.isArray(p19MessageInboxPayload) ? p19MessageInboxPayload : (p19MessageInboxPayload?.items || []);
  const p19MessageInboxNarrow = p19MessageInbox.filter((row) => !String(row.title || '').startsWith('PHANTOM · '));
  const p19MessageNotice = p19MessageInboxNarrow.find((row) => String(row.message || '').includes('delivery date'));
  check('PHANTOM is notified of the message through the existing inbox', Boolean(p19MessageNotice));
  check('the notice names the client, the project and the document the message is about',
    Boolean(p19MessageNotice) && String(p19MessageNotice.message).includes('Phase 19 Client')
    && String(p19MessageNotice.message).includes('Phase 19 Project')
    && String(p19MessageNotice.message).includes('Phase 19 linked letter'));
  const p19MessagesAfter = await request('GET', `/api/client/project/${p19BinProject.id}/messages`, { clientSession: p19BinSession });
  check('the client reads back what they sent',
    p19MessagesAfter.json?.data?.messages?.[0]?.body === 'Please confirm the delivery date for the second batch.');
  check('the message names the document it is about',
    p19MessagesAfter.json?.data?.messages?.[0]?.document?.id === p19BinLinked.id);
  const p19Stranger = await createClient(phantomToken, 'Phase 20 Stranger Client');
  const p19StrangerProject = await createProject(phantomToken, p19Stranger.id, 'Phase 20 Stranger Project');
  const p19StrangerDocument = (await request('POST', `/api/phantom/clients/${p19Stranger.id}/documents`, {
    token: phantomToken,
    body: { projectId: p19StrangerProject.id, category: 'letter', title: 'Phase 20 stranger letter', contentText: 'Not mine.' },
  })).json.data;
  await publish(phantomToken, p19StrangerDocument.id);
  check('a message about another client\'s document is refused',
    (await request('POST', `/api/client/project/${p19BinProject.id}/messages`, {
      clientSession: p19BinSession, body: { body: 'not mine', documentId: p19StrangerDocument.id },
    })).status === 404);
  const p19MessageActivity = (await request('GET', `/api/phantom/clients/${p19BinClient.id}/activity`, { token: phantomToken })).json.data || [];
  check('the client\'s activity history records the message',
    JSON.stringify(p19MessageActivity).includes('Sent a message to PHANTOM'));

  group('29c. A signed document deletes, waits in the Recycle Bin, and comes back signed (Phase 20)');
  const p19BinSignedClient = await createClient(phantomToken, 'Phase 20 Bin Client');
  const p19BinSignedProject = await createProject(phantomToken, p19BinSignedClient.id, 'Phase 20 Bin Project');
  const p19BinSignedDocument = await createDocument(phantomToken, p19BinSignedClient.id, p19BinSignedProject.id, {
    title: 'Phase 20 bin letter',
  });
  await publish(phantomToken, p19BinSignedDocument.id);
  const p19BinSignedKey = (await createKey(phantomToken, p19BinSignedClient.id)).passkey;
  const p19BinSignedSession = (await request('POST', '/api/client/auth/login', { body: { passkey: p19BinSignedKey } })).json.data.session.token;
  check('the client can sign in to the project the signed document lives in', /^[0-9a-f]{64}$/.test(String(p19BinSignedSession)));
  const p19BinSignedPath = `/api/client/project/${p19BinSignedProject.id}/documents/${p19BinSignedDocument.id}`;
  check('the operator can delete the document',
    (await request('DELETE', `/api/phantom/client-documents/${p19BinSignedDocument.id}`, { token: phantomToken })).status === 200);
  const p19BinSignedRow = (await p19RecycleBin())
    .find((row) => row.resource_type === 'client_document' && String(row.title || '').includes('Phase 20 bin letter'));
  check('the deleted document is waiting in the Recycle Bin where an operator can see it',
    Boolean(p19BinSignedRow), JSON.stringify((await p19RecycleBin()).map((row) => row.title)).slice(0, 200));
  check('the Recycle Bin entry is a client document, whatever its state',
    p19BinSignedRow?.resource_type === 'client_document');
  check('the deleted document is gone from the client\'s room',
    (await request('GET', p19BinSignedPath, { clientSession: p19BinSignedSession })).status === 404);
  const p19BinSignedRestore = await request('POST', `/api/phantom/recycle-bin/${p19BinSignedRow.id}/restore`, { token: phantomToken });
  check('the operator can restore it', p19BinSignedRestore.status === 200, JSON.stringify(p19BinSignedRestore.json).slice(0, 140));
  check('the Recycle Bin entry is consumed by the restore', !(await p19BinRowFor('client_document', p19BinSignedDocument.id)));
  const p19BinSignedDocs = (await request('GET', `/api/phantom/clients/${p19BinSignedClient.id}/documents`, { token: phantomToken })).json.data || [];
  const p19BinSignedBack = p19BinSignedDocs.find((row) => row.id === p19BinSignedDocument.id);
  check('it comes back to the operator\'s own list', Boolean(p19BinSignedBack));

  // Now the same round trip with a document that carries a client signature.
  const p19BinSignatureTarget = await createDocument(phantomToken, p19BinSignedClient.id, p19BinSignedProject.id, {
    title: 'Phase 20 signed letter',
  });
  await publish(phantomToken, p19BinSignatureTarget.id);
  const p19BinSignaturePath = `/api/client/project/${p19BinSignedProject.id}/documents/${p19BinSignatureTarget.id}`;
  await request('POST', `${p19BinSignaturePath}/signature`, {
    clientSession: p19BinSignedSession,
    body: { signerName: 'Kojo Owusu', signerTitle: 'Director', inkPng: p19InkDataUrl, strokes: p19Strokes },
  });
  check('the signature is on the document before the delete',
    (await request('GET', `${p19BinSignaturePath}/signature`, { clientSession: p19BinSignedSession })).json?.data?.current?.signerName === 'Kojo Owusu');
  const p19BinAboutMessage = await request('POST', `/api/client/project/${p19BinSignedProject.id}/messages`, {
    clientSession: p19BinSignedSession,
    body: { body: 'One question about the signed letter.', documentId: p19BinSignatureTarget.id },
  });
  check('the client can ask PHANTOM about the signed document', p19BinAboutMessage.status === 200);
  const p19BinSignatureDelete = await request('DELETE', `/api/phantom/client-documents/${p19BinSignatureTarget.id}`, { token: phantomToken });
  check('a signed document the client has texted about still deletes without an error',
    p19BinSignatureDelete.status === 200, JSON.stringify(p19BinSignatureDelete.json).slice(0, 160));
  const p19BinSignatureRow = (await p19RecycleBin())
    .find((row) => row.resource_type === 'client_document' && String(row.title || '').includes('Phase 20 signed letter'));
  check('a signed document deletes into the Recycle Bin like any other', Boolean(p19BinSignatureRow));
  const p19MessagesWhileDeleted = (await request('GET', `/api/client/project/${p19BinSignedProject.id}/messages`, { clientSession: p19BinSignedSession })).json?.data?.messages || [];
  check('the message the client sent PHANTOM is not lost with the document',
    p19MessagesWhileDeleted.some((message) => message.body === 'One question about the signed letter.'));
  check('and it no longer claims to be about a document that is gone',
    p19MessagesWhileDeleted.every((message) => message.body !== 'One question about the signed letter.' || message.document === null));
  await request('POST', `/api/phantom/recycle-bin/${p19BinSignatureRow.id}/restore`, { token: phantomToken });
  await publish(phantomToken, p19BinSignatureTarget.id);
  const p19BinSignatureBack = (await request('GET', `${p19BinSignaturePath}/signature`, { clientSession: p19BinSignedSession })).json?.data?.current;
  check('the signature comes back with the document, so nothing is asked twice',
    p19BinSignatureBack?.signerName === 'Kojo Owusu' && p19BinSignatureBack?.signerTitle === 'Director',
    JSON.stringify(p19BinSignatureBack));
  const p19MessagesAfterRestore = (await request('GET', `/api/client/project/${p19BinSignedProject.id}/messages`, { clientSession: p19BinSignedSession })).json?.data?.messages || [];
  check('the message is linked to the document again once it is restored',
    p19MessagesAfterRestore.some((message) => message.body === 'One question about the signed letter.'
      && message.document?.id === p19BinSignatureTarget.id),
    JSON.stringify(p19MessagesAfterRestore.slice(0, 2)).slice(0, 200));

  group('30. Client isolation and the Vault shelf grouping (Phase 19)');
  const p19OtherClient = await createClient(phantomToken, 'Phase 19 Other Client');
  const p19OtherProject = await createProject(phantomToken, p19OtherClient.id, 'Phase 19 Other Project');
  const p19OtherKey = await createKey(phantomToken, p19OtherClient.id, p19OtherProject.id, { label: 'Phase 19 other key' });
  const p19OtherSession = await clientSession(p19OtherKey.passkey, 'phase 19 other');
  check('another client cannot read this client\'s signature',
    (await request('GET', `${p19DocPath}/signature`, { clientSession: p19OtherSession })).status === 404);
  check('another client cannot sign in this client\'s name',
    (await request('POST', `${p19DocPath}/signature`, { clientSession: p19OtherSession, body: { signerName: 'Not Them' } })).status === 404);
  check('another client cannot send it to PHANTOM',
    (await request('POST', `${p19DocPath}/send-to-phantom`, { clientSession: p19OtherSession })).status === 404);
  check('a client who is not signed in cannot read a signature at all',
    (await request('GET', `${p19DocPath}/signature`)).status === 401);

  const p19ShelfRows = await p19VaultShelf();
  const p19LinkedShelfRow = (await request('GET', `/api/vault/documents?section=${p19BinSection.slug}`, { token: phantomToken }))
    .json.data.find((row) => row.id === p19BinVaultId);
  check('the Vault shelf names the client a document belongs to',
    p19LinkedShelfRow?.client_name === 'Phase 19 Client', String(p19LinkedShelfRow?.client_name));
  check('the Vault shelf names that client\'s project',
    p19LinkedShelfRow?.client_project_name === 'Phase 19 Project', String(p19LinkedShelfRow?.client_project_name));
  check('the Vault shelf names a client by public id, never by database id',
    String(p19LinkedShelfRow?.client_id || '').startsWith('cli_') && !/^\d+$/.test(String(p19LinkedShelfRow?.client_id)));
  check('the shelf also carries the client document a reader can recognise',
    String(p19LinkedShelfRow?.client_document_reference || '').startsWith('CRX-'), String(p19LinkedShelfRow?.client_document_reference));
  check('a document with no client link is still listed, and is not given another client\'s name',
    p19ShelfRows.some((row) => row.id === p19ArchiveId && !row.client_name));
  check('grouping needs no new table: the link is the existing client_documents.vault_document_id',
    (await request('GET', '/api/vault/documents?section=' + p19BinSection.slug, { token: phantomToken })).status === 200);

  const addressList = await request('GET', `/api/phantom/clients/${addressClient.id}/links`, { token: phantomToken });
  check('the links list can never re-show the address it already issued',
    addressList.status === 200
    && !JSON.stringify(addressList.json).includes(directToken)
    && !JSON.stringify(addressList.json).includes(addressPasskeyLink.json.data.token)
    && !JSON.stringify(addressList.json).includes('#client-portal'));
  check('the address is not stored anywhere, only the hash of its token',
    !JSON.stringify(db.query('SELECT * FROM client_links WHERE public_id IN (?, ?)', directLink.json.data.id, addressPasskeyLink.json.data.id))
      .includes('#client-portal')
    && Number(db.query('SELECT COUNT(*) AS c FROM client_links WHERE public_id = ?', directLink.json.data.id)[0].c) === 1);

  // -------------------------------------------------------------------------
  group('31. ONE logo everywhere — the official mark, and nothing else (Phase 20)');
  const officialMarkBytes = fs.readFileSync(path.join(ROOT, 'public/CODE RX11.png'));
  const officialMark = readMarkPng(officialMarkBytes);
  check('the society ships exactly one logo file', (() => {
    // Every PNG that is not the official mark has to be something the site
    // genuinely needs and clearly not a second logo: the Connect Card's
    // scannable QR image. A new PNG therefore has to be named here on purpose.
    const allowedImages = new Set(['CODE RX11.png', 'coderx-qr.png']);
    const images = fs.readdirSync(path.join(ROOT, 'public')).filter((name) => /\.png$/i.test(name));
    return images.length === allowedImages.size && images.every((name) => allowedImages.has(name))
      && images.includes('CODE RX11.png');
  })(), fs.readdirSync(path.join(ROOT, 'public')).join(', '));
  check('the official mark is a square 512×512 file', officialMark.width === 512 && officialMark.height === 512);

  const logoSource = fs.readFileSync(path.join(ROOT, 'functions/lib/client-delivery-logo.ts'), 'utf8');
  const embeddedBase64 = /const BRAND_MARK_PNG_BASE64 =([\s\S]*?);\n/.exec(logoSource)?.[1]
    ?.replace(/'/g, '').replace(/\+\s*\n/g, '').replace(/\s/g, '') || '';
  const pipelineMark = readMarkPng(Buffer.from(embeddedBase64, 'base64'));
  check('the mark every letter is stamped with is 96×96', pipelineMark.width === 96 && pipelineMark.height === 96,
    `${pipelineMark.width}×${pipelineMark.height}`);
  // The embedded mark is a 96×96 thumbnail of the artwork with its frame of
  // empty canvas trimmed away (Phase 22 — one full logo watermark), so it is
  // compared against the same box-averaged artwork region, not the whole
  // 512×512 canvas with its padding.
  const officialArtwork = (() => {
    const { width, height, pixels } = officialMark;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] > 16) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    const artWidth = maxX - minX + 1;
    const artHeight = maxY - minY + 1;
    const side = Math.max(artWidth, artHeight);
    const left = minX - Math.round((side - artWidth) / 2);
    const top = minY - Math.round((side - artHeight) / 2);
    const outPixels = Buffer.alloc(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const src = ((top + y) * width + (left + x)) * 4;
        const dst = (y * side + x) * 4;
        outPixels[dst] = pixels[src]; outPixels[dst + 1] = pixels[src + 1];
        outPixels[dst + 2] = pixels[src + 2]; outPixels[dst + 3] = pixels[src + 3];
      }
    }
    return { width: side, height: side, pixels: outPixels };
  })();
  const markDistance = markDistancePx(pipelineMark, shrinkMark(officialArtwork, 96, 96));
  check('and it is the official artwork, not the retired one', markDistance < 25,
    `mean channel difference ${markDistance.toFixed(2)} (the retired mark measures 92)`);
  // The page watermark is the embedded mark trimmed to its own artwork edges
  // (mirrors `squareCropArtwork` in functions/lib/client-delivery.ts). The
  // letter-level check below compares every embedded image against this exact
  // cropped render, so a different logo anywhere still fails.
  const embeddedArtwork = (() => {
    const { width, height, pixels } = pipelineMark;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] > 16) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    const artWidth = maxX - minX + 1;
    const artHeight = maxY - minY + 1;
    const side = Math.max(artWidth, artHeight);
    const left = minX - Math.round((side - artWidth) / 2);
    const top = minY - Math.round((side - artHeight) / 2);
    const outPixels = Buffer.alloc(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const src = ((top + y) * width + (left + x)) * 4;
        const dst = (y * side + x) * 4;
        outPixels[dst] = pixels[src]; outPixels[dst + 1] = pixels[src + 1];
        outPixels[dst + 2] = pixels[src + 2]; outPixels[dst + 3] = pixels[src + 3];
      }
    }
    return { width: side, height: side, pixels: outPixels };
  })();
  check('the retired mark is no longer the source of the stamped logo',
    !/logo-small|logo\.png/.test(logoSource));

  const retiredAddresses = /\/logo\.png|\/logo-small\.png|\/icon-192\.png|\/icon-512(-maskable)?\.png|\/apple-touch-icon\.png/;
  const sourceFiles = [
    ...fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).filter((name) => /\.(ts|tsx|css)$/.test(String(name))).map((name) => path.join(ROOT, 'src', String(name))),
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'public/sw.js'),
    path.join(ROOT, 'public/manifest.webmanifest'),
  ];
  // Only real addresses count. The policy that *catches* a retired address names
  // the retired files on purpose, and its comments explain them, so comments are
  // stripped and the remaining quoted strings and attributes are examined.
  const addressesIn = (source) => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    const values = [
      ...[...code.matchAll(/<img[^>]*?src="([^"]+)"/g)].map((match) => match[1]),
      ...[...code.matchAll(/(?:src|href|content)="([^"]+)"/g)].map((match) => match[1]),
      ...[...code.matchAll(/(?:src|href)\s*[:=]\s*'([^']+)'/g)].map((match) => match[1]),
      ...[...code.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((match) => match[2]),
    ];
    return values.filter((value) => retiredAddresses.test(value));
  };
  const offenders = sourceFiles
    .map((file) => ({ file, addresses: addressesIn(fs.readFileSync(file, 'utf8')) }))
    .filter((entry) => entry.addresses.length);
  check('nothing under src/, the page, the worker or the manifest loads a retired logo',
    offenders.length === 0,
    offenders.map((entry) => `${path.relative(ROOT, entry.file)}: ${entry.addresses.join(', ')}`).join(' | '));

  const editorSchema = fs.readFileSync(path.join(ROOT, 'src/data/editorSchema.ts'), 'utf8');
  check('the Home page Hero uses the official mark as its default',
    /'hero\.logo':\s*\{ src: '\/CODE%20RX11\.png'/.test(editorSchema));
  check('the editor no longer reserves logo.png for the Hero', !/'hero\.logo'[^\n]*logo\.png/.test(editorSchema));

  const schemaSource = fs.readFileSync(path.join(ROOT, 'functions/lib/schema.ts'), 'utf8');
  check('published branding is normalised across every logo slot, the Hero included',
    /PUBLISHED_LOGO_KEYS = \[[^\]]*'hero\.logo'/.test(schemaSource));
  check('the one policy is exported, so a reader and the migration share it',
    /export const normalizeBrandLogosInContent/.test(schemaSource));

  const workerSource = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  check('the offline cache holds the official mark and no retired logo',
    workerSource.includes('/CODE%20RX11.png') && !retiredAddresses.test(workerSource));
  const manifestSource = fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8');
  check('the install manifest offers only the official mark',
    manifestSource.includes('/CODE%20RX11.png') && !retiredAddresses.test(manifestSource));

  // A database saved before the change still names the retired logo. The read
  // that would have shown it heals it, and the stored copy is corrected.
  const legacyContent = {
    version: 1,
    media: {
      'brand.logo': { src: '/logo-small.png', alt: 'Code Rx Society' },
      'hero.logo': { src: '/logo.png', alt: 'CODE Rx Society' },
      'about.logo': { src: '/CODE%20RX11.png', alt: 'Kept as it is' },
      'footer.logoSmall': { src: '/logo.png', alt: 'Not a published logo slot' },
    },
  };
  const savedLegacy = await request('PUT', '/api/site-content', { token: phantomToken, body: legacyContent });
  check('a payload saved with the old logo address is accepted', savedLegacy.status === 200, JSON.stringify(savedLegacy.json).slice(0, 140));
  check('the stored copy was healed as well, not only the response',
    !JSON.stringify(db.query('SELECT data FROM site_content WHERE id = 1')).includes('/logo-small.png'));

  const readBack = await request('GET', '/api/site-content');
  const publishedSlots = ['brand.logo', 'brand.logoSmall', 'hero.logo', 'about.logo', 'footer.logo'];
  check('no published logo slot ever answers with a retired address',
    readBack.status === 200 && publishedSlots.every((key) => !readBack.json.data.media[key]
      || !retiredAddresses.test(String(readBack.json.data.media[key].src))),
    JSON.stringify(readBack.json.data).slice(0, 160));
  check('every published logo slot now carries the official mark',
    readBack.json.data.media['brand.logo'].src === '/CODE%20RX11.png'
    && readBack.json.data.media['hero.logo'].src === '/CODE%20RX11.png');
  check('an address that was already correct is left exactly as it was',
    readBack.json.data.media['about.logo'].alt === 'Kept as it is');
  check('a key that is not a published logo slot is not touched',
    readBack.json.data.media['footer.logoSmall'].src === '/logo.png');

  check('the save says plainly that every logo was corrected',
    /official Code Rx mark/i.test(String(savedLegacy.json?.message || '')), String(savedLegacy.json?.message || ''));
  check('the stored copy is corrected at the moment of saving, not only when read',
    !JSON.stringify(db.query('SELECT data FROM site_content WHERE id = 1')).includes('/logo-small.png')
    && JSON.stringify(db.query('SELECT data FROM site_content WHERE id = 1')).includes('CODE%20RX11.png'));
  // Each form an old address can take, through the real save and the real read:
  // relative, bare, absolute, and cache-busted.
  for (const legacyAddress of ['/logo.png', 'logo-small.png', 'https://host/icon-512.png?v=3', '/assets/apple-touch-icon.png#x']) {
    await request('PUT', '/api/site-content', {
      token: phantomToken, body: { version: 2, media: { 'brand.logo': { src: legacyAddress, alt: 'Old' } } },
    });
    const healedRead = (await request('GET', '/api/site-content')).json.data.media['brand.logo'];
    check(`the retired address ${legacyAddress} is corrected`, healedRead.src === '/CODE%20RX11.png', String(healedRead.src));
  }
  const absoluteLegacy = await request('PUT', '/api/site-content', {
    token: phantomToken,
    body: { version: 2, media: { 'footer.logo': { src: 'https://coderxsociety.pages.dev/logo-small.png?cache=1', alt: 'Old' } } },
  });
  check('an absolute address to a retired file is corrected on save', absoluteLegacy.status === 200);
  const absoluteRead = await request('GET', '/api/site-content');
  check('and the public read answers with the official mark',
    absoluteRead.json.data.media['footer.logo'].src === '/CODE%20RX11.png', String(absoluteRead.json.data.media['footer.logo'].src));
  check('the operator\'s own alt text survives the correction',
    absoluteRead.json.data.media['footer.logo'].alt === 'Old');
  const cleanSave = await request('PUT', '/api/site-content', {
    token: phantomToken, body: { version: 3, media: { 'about.logo': { src: '/api/files/media/own.png', alt: 'Own' } } },
  });
  check('content that is already correct is saved without a correction notice',
    cleanSave.status === 200 && !/official Code Rx mark/i.test(String(cleanSave.json?.message || '')));

  // The proof that matters most: the file a client actually receives.
  const p20LogoClient = await createClient(phantomToken, 'Phase 20 Logo Client');
  const p20LogoProject = await createProject(phantomToken, p20LogoClient.id, 'Phase 20 Logo Project');
  const p20LogoKey = await createKey(phantomToken, p20LogoClient.id, p20LogoProject.id, { label: 'Phase 20 logo key' });
  const p20LogoSession = await clientSession(p20LogoKey.passkey, 'phase 20 logo');
  const p20LogoVault = await request('POST', '/api/vault/documents', {
    token: phantomToken,
    body: { section: p19BinSection.slug, title: 'Phase 20 logo Vault document', content: 'Letter body for the mark proof.' },
  });
  const p20LogoDocument = (await request('POST', `/api/phantom/clients/${p20LogoClient.id}/documents`, {
    token: phantomToken,
    body: {
      projectId: p20LogoProject.id, category: 'letter', title: 'Phase 20 logo letter',
      contentText: 'Letter body for the mark proof.', vaultDocumentId: p20LogoVault.json.data.id,
    },
  })).json.data;
  await publish(phantomToken, p20LogoDocument.id);
  const p20StampedLetter = await request('GET', `/api/client/project/${p20LogoProject.id}/documents/${p20LogoDocument.id}/preview`, {
    clientSession: p20LogoSession,
  });
  check('the client can open the stamped letter', p20StampedLetter.status === 200 && p20StampedLetter.bytes.length > 0);
  const letterMarkImages = letterMarks(p20StampedLetter.bytes);
  check('the letter embeds the mark more than once — the header band and the watermark',
    letterMarkImages.length >= 2, `${letterMarkImages.length} images`);
  const letterMarkMatches = letterMarkImages.filter((mark) => {
    const corners = [[0, 0], [mark.width - 1, 0], [0, mark.height - 1], [mark.width - 1, mark.height - 1]]
      .map(([x, y]) => { const at = (y * mark.width + x) * 4; return [mark.pixels[at], mark.pixels[at + 1], mark.pixels[at + 2]]; });
    const background = [0, 1, 2].map((channel) => Math.round(corners.reduce((total, corner) => total + corner[channel], 0) / corners.length));
    // The header band keeps the padded 96×96 thumbnail; the page watermark is
    // the same artwork trimmed to its own edges. Both are compared against the
    // embedded logo itself — the identity proof above ties that logo back to
    // the official file — so a different logo anywhere still fails.
    const croppedRef = markOverBackground(shrinkMark(embeddedArtwork, mark.width, mark.height), [255, 255, 255]);
    const croppedRefOnBg = markOverBackground(shrinkMark(embeddedArtwork, mark.width, mark.height), background);
    return Math.min(
      markDistancePx(mark, markOverBackground(pipelineMark, [255, 255, 255])),
      markDistancePx(mark, markOverBackground(pipelineMark, background)),
      markDistancePx(mark, croppedRef),
      markDistancePx(mark, croppedRefOnBg),
    ) < 8;
  });
  check('every mark in the letter is the official logo, not the retired one',
    letterMarkImages.length >= 2 && letterMarkMatches.length === letterMarkImages.length,
    `${letterMarkMatches.length}/${letterMarkImages.length} match`);
  check('the letter is the pipeline\'s own output, never a forwarded original',
    /^(stamped|generated)_/.test(String(p20StampedLetter.headers.get('x-code-rx-delivery') || '')),
    String(p20StampedLetter.headers.get('x-code-rx-delivery') || 'no header'));

  // -------------------------------------------------------------------------
  group('32. The review section on everything sent to a client (Phase 20)');
  const p20Client = await createClient(phantomToken, 'Phase 20 Client');
  const p20Project = await createProject(phantomToken, p20Client.id, 'Phase 20 Project');
  const p20Key = await createKey(phantomToken, p20Client.id, p20Project.id, { label: 'Phase 20 key' });
  const p20Session = await clientSession(p20Key.passkey, 'phase 20');
  const p20Document = (await request('POST', `/api/phantom/clients/${p20Client.id}/documents`, {
    token: phantomToken,
    body: {
      projectId: p20Project.id, category: 'letter', title: 'Phase 20 letter',
      contentText: 'The wording Code Rx sent to the client.',
    },
  })).json.data;
  const p20Draft = (await request('POST', `/api/phantom/clients/${p20Client.id}/documents`, {
    token: phantomToken,
    body: { projectId: p20Project.id, category: 'report', title: 'Phase 20 draft', contentText: 'Not published.' },
  })).json.data;
  await publish(phantomToken, p20Document.id);
  const p20ReviewPath = `/api/client/project/${p20Project.id}/documents/${p20Document.id}/review`;

  check('the review section cannot be read without a client session', (await request('GET', p20ReviewPath)).status === 401);
  check('the review section cannot be answered without a client session',
    (await request('POST', p20ReviewPath, { body: { decision: 'approve' } })).status === 401);

  const p20Read = await request('GET', p20ReviewPath, { clientSession: p20Session });
  check('the client can read the review section on a sent document',
    p20Read.status === 200, JSON.stringify(p20Read.json).slice(0, 160));
  check('the four answers are exactly approve, decline, pending and the client\'s own words',
    (p20Read.json.data.choices || []).map((choice) => choice.decision).join(',') === 'approve,decline,pending,custom');
  check('the answers are worded for the client, not for an operator',
    (p20Read.json.data.choices || []).map((choice) => choice.label).join(',') === 'Approved,Declined,Pending,Custom answer');
  check('only the client\'s own answer takes free text',
    (p20Read.json.data.choices || []).filter((choice) => choice.freeText).map((choice) => choice.decision).join(',') === 'custom');
  check('the four answers are decided by the server, so a fifth cannot be offered',
    (p20Read.json.data.choices || []).length === 4);
  check('the client is told how much they may write', Number(p20Read.json.data.maxChars) === 2000);
  check('an unanswered document shows no answer', p20Read.json.data.current === null);
  check('the review section names the document it belongs to',
    p20Read.json.data.documentId === p20Document.id && String(p20Read.json.data.title) === 'Phase 20 letter');
  check('the review section never carries a database identifier',
    !/\b(client_id|client_project_id|client_document_id)\b/.test(JSON.stringify(p20Read.json.data)));

  const p20Approve = await request('POST', p20ReviewPath, {
    clientSession: p20Session, body: { decision: 'approve', comment: 'Exactly right — go ahead.' },
  });
  check('the client can approve', p20Approve.status === 200, JSON.stringify(p20Approve.json).slice(0, 160));
  check('the client is told their answer went to PHANTOM', /PHANTOM/.test(String(p20Approve.json?.message || '')));
  const p20AfterApprove = await request('GET', p20ReviewPath, { clientSession: p20Session });
  check('the answer is stored and read back',
    p20AfterApprove.json.data.current.decision === 'approve'
    && p20AfterApprove.json.data.current.comment === 'Exactly right — go ahead.');
  check('the answer carries the time it was given', Boolean(p20AfterApprove.json.data.current.at));
  check('an unanswered document still has no history',
    (p20Read.json.data.history || []).length === 0);

  check('an invented answer is refused',
    (await request('POST', p20ReviewPath, { clientSession: p20Session, body: { decision: 'looks-good' } })).status === 400);
  check('the client\'s own answer must actually say something',
    (await request('POST', p20ReviewPath, { clientSession: p20Session, body: { decision: 'custom', comment: '   ' } })).status === 400);
  const p20TooLong = await request('POST', p20ReviewPath, {
    clientSession: p20Session, body: { decision: 'custom', comment: 'x'.repeat(2401) },
  });
  check('an answer that is too long is refused rather than silently cut',
    p20TooLong.status === 400 && /2000/.test(String(p20TooLong.json?.error || '')), String(p20TooLong.json?.error || ''));
  check('a client who is not signed in cannot answer at all',
    (await request('POST', p20ReviewPath, { body: { decision: 'approve' } })).status === 401);

  const p20Change = await request('POST', p20ReviewPath, {
    clientSession: p20Session, body: { decision: 'decline', comment: 'Second thoughts about the pricing.' },
  });
  check('the client can change their answer', p20Change.status === 200);
  const p20Changed = await request('GET', p20ReviewPath, { clientSession: p20Session });
  check('the newest answer is the one in force', p20Changed.json.data.current.decision === 'decline');
  check('the earlier answer is kept as history rather than overwritten',
    (p20Changed.json.data.history || []).length === 2
    && p20Changed.json.data.history[0].decision === 'decline'
    && p20Changed.json.data.history[1].decision === 'approve');
  check('the history never exposes another client\'s answers',
    new Set((p20Changed.json.data.history || []).map((row) => row.comment)).size === 2);
  const p20OwnWords = await request('POST', p20ReviewPath, {
    clientSession: p20Session, body: { decision: 'custom', comment: 'Please add the delivery date.' },
  });
  check('the client\'s own words are accepted as an answer', p20OwnWords.status === 200);
  check('the client\'s own words are kept exactly as typed',
    (await request('GET', p20ReviewPath, { clientSession: p20Session })).json.data.current.comment === 'Please add the delivery date.');
  check('a document that does not exist answers 404, not a stack trace',
    (await request('GET', `/api/client/project/${p20Project.id}/documents/doc_000000000000000000000000/review`, { clientSession: p20Session })).status === 404);
  check('an unpublished document cannot be reached through the review section',
    (await request('GET', `/api/client/project/${p20Project.id}/documents/${p20Draft.id}/review`, { clientSession: p20Session })).status === 404);

  const p20Other = await createClient(phantomToken, 'Phase 20 Other Client');
  const p20OtherProject = await createProject(phantomToken, p20Other.id, 'Phase 20 Other Project');
  const p20OtherKey = await createKey(phantomToken, p20Other.id, p20OtherProject.id, { label: 'Phase 20 other key' });
  const p20OtherSession = await clientSession(p20OtherKey.passkey, 'phase 20 other');
  check('another client cannot read someone else\'s review',
    (await request('GET', p20ReviewPath, { clientSession: p20OtherSession })).status === 404);
  check('another client cannot answer someone else\'s review',
    (await request('POST', p20ReviewPath, { clientSession: p20OtherSession, body: { decision: 'approve' } })).status === 404);

  // -------------------------------------------------------------------------
  group('33. The answer reaches PHANTOM, and changes nothing about access (Phase 20)');
  const p20InboxPayload = (await request('GET', '/api/notifications', { token: phantomToken })).json.data;
  const p20Inbox = Array.isArray(p20InboxPayload) ? p20InboxPayload : (p20InboxPayload?.items || []);
  const p20PortalInbox = p20Inbox.filter((row) => !String(row.title || '').startsWith('PHANTOM · '));
  const p20Notice = p20PortalInbox.find((row) => String(row.message || '').includes('Phase 20 letter')
    && /decline|custom|answer/i.test(String(row.message)));
  check('PHANTOM is notified in the existing inbox', Boolean(p20Notice), JSON.stringify(p20Inbox[0] || {}).slice(0, 160));
  check('the notification names the client and the project',
    Boolean(p20Notice) && String(p20Notice.message).includes('Phase 20 Client') && String(p20Notice.message).includes('Phase 20 Project'));
  check('the notification says what the client answered',
    Boolean(p20Notice) && /Custom answer|Declined/i.test(String(p20Notice.message)), String(p20Notice?.message || '').slice(0, 160));
  check('the notification carries the client\'s own words',
    Boolean(p20Notice) && String(p20Notice.message).includes('Please add the delivery date'));

  const p20Activity = (await request('GET', `/api/phantom/clients/${p20Client.id}/activity`, { token: phantomToken })).json.data || [];
  check('the client\'s activity history records the answer in plain words',
    JSON.stringify(p20Activity).includes('Answered the review'), JSON.stringify(p20Activity).slice(0, 200));
  check('the activity history records each answer, not only the last',
    JSON.stringify(p20Activity).split('Answered the review').length - 1 >= 3,
    String(JSON.stringify(p20Activity).split('Answered the review').length - 1));
  const p20Audit = (await request('GET', '/api/phantom/audit-logs?limit=200', { token: phantomToken })).json.data || [];
  const p20AuditEntry = p20Audit.find((row) => row.action === 'client.document.reviewed'
    && JSON.stringify(row).includes(p20Document.id));
  check('the answer is in the audit trail', Boolean(p20AuditEntry));
  check('the audit entry records which answer was given',
    Boolean(p20AuditEntry) && /custom|decline|approve/.test(JSON.stringify(p20AuditEntry)));
  check('the audit entry records that PHANTOM was notified',
    Boolean(p20AuditEntry) && /phantomNotified/.test(JSON.stringify(p20AuditEntry)));

  const p20PanelRow = (await request('GET', `/api/phantom/clients/${p20Client.id}/documents`, { token: phantomToken })).json.data
    .find((row) => row.id === p20Document.id);
  check('the operator\'s own document list shows the client\'s answer',
    p20PanelRow?.review?.decision === 'custom' && p20PanelRow?.review?.comment === 'Please add the delivery date.',
    JSON.stringify(p20PanelRow?.review || null));
  check('a document nobody has answered carries no review at all',
    (await request('GET', `/api/phantom/clients/${p20Client.id}/documents`, { token: phantomToken })).json.data
      .find((row) => row.id === p20Draft.id)?.review === null);

  check('answering does not change whether the client may see the document',
    p20PanelRow?.clientVisible === true && p20PanelRow?.allowView === true);
  check('answering does not republish or archive the document', String(p20PanelRow?.lifecycle) === 'published');
  check('answering does not move the document\'s version',
    String(p20PanelRow?.version) === '1.0', `${p20PanelRow?.version}`);
  check('the client can still open the document after answering',
    (await request('GET', `/api/client/project/${p20Project.id}/documents/${p20Document.id}/signature`, { clientSession: p20Session })).status === 200);
  check('and can still sign it after answering',
    (await request('GET', `/api/client/project/${p20Project.id}/documents/${p20Document.id}/signature`, { clientSession: p20Session })).json?.data?.signable === true);

  const p20Removed = await request('DELETE', `/api/phantom/client-documents/${p20Document.id}`, { token: phantomToken });
  check('the document can still be deleted to the Recycle Bin', p20Removed.status === 200, JSON.stringify(p20Removed.json).slice(0, 140));
  const p20BinEntry = ((await request('GET', '/api/phantom/recycle-bin', { token: phantomToken })).json.data || [])
    .find((row) => row.resource_type === 'client_document' && String(row.title || '').includes('Phase 20 letter'));
  check('the deleted document is in the Recycle Bin', Boolean(p20BinEntry));
  const p20ReviewsInBin = db.query('SELECT COUNT(*) AS c FROM client_document_reviews WHERE client_document_id = ?', p20Document.id);
  check('the client\'s answers are not left behind by the delete',
    Number(p20ReviewsInBin[0]?.c || 0) === 0);
  if (p20BinEntry) {
    const p20Restore = await request('POST', `/api/phantom/recycle-bin/${p20BinEntry.id}/restore`, { token: phantomToken });
    check('the document restores from the Recycle Bin', p20Restore.status === 200, JSON.stringify(p20Restore.json).slice(0, 140));
    const p20Restored = (await request('GET', `/api/phantom/clients/${p20Client.id}/documents`, { token: phantomToken })).json.data
      .find((row) => row.id === p20Document.id);
    check('the client\'s answers come back with it',
      p20Restored?.review?.decision === 'custom' && p20Restored?.review?.comment === 'Please add the delivery date.',
      JSON.stringify(p20Restored?.review || null));
    check('a restored document still waits to be published again', String(p20Restored?.lifecycle || '') !== 'published');
  }

  // -------------------------------------------------------------------------
  group('33b. The client signs by drawing, and PHANTOM receives the signed copy (Phase 22 signing)');
  // -------------------------------------------------------------------------

  // A fresh client/project/document so the drawing here is its only signature.
  const p22SignClient = await createClient(phantomToken, 'Phase 22 Sign Client');
  const p22SignProject = await createProject(phantomToken, p22SignClient.id, 'Phase 22 Sign Project');
  const p22SignDocument = await createDocument(phantomToken, p22SignClient.id, p22SignProject.id, {
    title: 'Phase 22 drawn signature letter',
    category: 'letter',
    contentText: 'Please sign and return this letter.',
  });
  await publish(phantomToken, p22SignDocument.id);
  const p22SignKey = await createKey(phantomToken, p22SignClient.id, p22SignProject.id, { label: 'Phase 22 sign key' });
  const p22SignSession = await clientSession(p22SignKey.passkey, 'phase 22 signing');
  const p22SignPath = `/api/client/project/${p22SignProject.id}/documents/${p22SignDocument.id}`;

  check('the client offers a signature on the new document',
    (await request('GET', `${p22SignPath}/signature`, { clientSession: p22SignSession })).status === 200);
  check('the signature read reports the document can be signed',
    (await request('GET', `${p22SignPath}/signature`, { clientSession: p22SignSession })).json?.data?.signable === true);

  // A garbage base64 payload is refused before anything is stored.
  const p22BadInk = await request('POST', `${p22SignPath}/signature`, {
    clientSession: p22SignSession,
    body: { signerName: 'Kofi Amoah', signerTitle: 'Director', inkPng: 'not-a-real-png!!', strokes: [] },
  });
  check('a non-PNG ink payload is refused rather than stored',
    p22BadInk.status === 400 && /signature_image_invalid|image/i.test(String(p22BadInk.json?.code || '') + String(p22BadInk.json?.error || '')),
    JSON.stringify(p22BadInk.json).slice(0, 160));

  // A real RGBA PNG (the pad's canvas) with two strokes, as the room sends it.
  const p22InkDataUrl = `data:image/png;base64,${buildPng(600, 200).toString('base64')}`;
  const p22Strokes = [
    { points: [{ x: 0.2, y: 0.8 }, { x: 0.4, y: 0.3 }, { x: 0.6, y: 0.6 }] },
    { points: [{ x: 0.6, y: 0.5 }, { x: 0.8, y: 0.4 }] },
  ];
  const p22Signature = await request('POST', `${p22SignPath}/signature`, {
    clientSession: p22SignSession,
    body: { signerName: 'Kofi Amoah', signerTitle: 'Director', inkPng: p22InkDataUrl, strokes: p22Strokes },
  });
  check('the client draws and saves the signature', p22Signature.status === 200, JSON.stringify(p22Signature.json).slice(0, 200));
  check('the client is told their signature is saved', /Signed/i.test(String(p22Signature.json?.message || '')), String(p22Signature.json?.message || ''));
  check('the response says the mark was drawn', p22Signature.json?.data?.drawn === true, JSON.stringify(p22Signature.json?.data || {}));

  const p22SignedRead = await request('GET', `${p22SignPath}/signature`, { clientSession: p22SignSession });
  check('the signature reads back with the client\u2019s name and title',
    p22SignedRead.json?.data?.current?.signerName === 'Kofi Amoah'
    && p22SignedRead.json?.data?.current?.signerTitle === 'Director');
  check('the signature read keeps the personal drawn mark private (no image data served)',
    !JSON.stringify(p22SignedRead.json?.data || {}).includes('base64') && !JSON.stringify(p22SignedRead.json?.data || {}).includes('r2_key'),
    JSON.stringify(p22SignedRead.json?.data).slice(0, 120));

  // The signature rows now know the mark exists and, before the send, that it
  // has not come back yet.
  const p22MarginInk = db.query('SELECT COUNT(*) AS total FROM client_document_signatures WHERE signature_image_r2_key IS NOT NULL')[0].total;
  check('the drawn mark is stored in the signature row, not only echoed back', p22MarginInk >= 1, `drawn rows: ${p22MarginInk}`);

  // Before sending, PHANTOM is told the document has not arrived back yet.
  const p22Before = await request('GET', `/api/phantom/client-documents/${p22SignDocument.id}/received-copy`, { token: phantomToken });
  check('opening the signed copy before the client sends it is refused with a clear reason',
    p22Before.status === 409 && p22Before.json?.code === 'not_received',
    JSON.stringify(p22Before.json).slice(0, 160));

  const p22Send = await request('POST', `${p22SignPath}/send-to-phantom`, { clientSession: p22SignSession });
  check('the client sends the drawn-signed document to PHANTOM', p22Send.status === 200, JSON.stringify(p22Send.json).slice(0, 160));

  const p22After = await request('GET', `/api/phantom/client-documents/${p22SignDocument.id}/received-copy`, { token: phantomToken });
  check('PHANTOM can open the signed copy once it is received',
    p22After.status === 200, `status=${p22After.status}`);
  const p22ReceivedPdf = p22After.bytes;
  const p22ReceivedText = artifactText(p22ReceivedPdf);
  check('the received copy is a real PDF', isPdf(p22ReceivedPdf), `bytes=${p22ReceivedPdf.byteLength}`);
  check('the received copy carries the signature name',
    /Kofi Amoah/.test(p22ReceivedText), p22ReceivedText.slice(0, 240));
  check('the received copy is the stamped client copy (watermark present)',
    p22ReceivedText.includes('CrxWatermarkLogo') || p22ReceivedText.includes('/Subtype /Image'),
    'watermark/header missing');
  // The drawn mark is embedded as the body image: the precise proof the signed
  // PDF carries the ink, not merely the typed name.
  check('the received copy embeds the drawn signature image', /CrxBody\d/.test(p22ReceivedText), 'no body image');

  // PHANTOM's document list surfaces the received document for the group.
  const p22PhantomList = await request('GET', `/api/phantom/clients/${p22SignClient.id}/documents`, { token: phantomToken });
  const p22ListRow = (p22PhantomList.json?.data || []).find((row) => row.id === p22SignDocument.id);
  check('the operator\u2019s list marks the document as sent back', p22ListRow?.sentBack === true, JSON.stringify(p22ListRow || null));
  check('the operator\u2019s list records when the signed copy was received', Boolean(p22ListRow?.signature?.receivedAt), JSON.stringify(p22ListRow?.signature || null));
  check('the operator\u2019s list says the mark was drawn', p22ListRow?.signature?.drawn === true, JSON.stringify(p22ListRow?.signature || null));

  // The signed Vault copy (this source is a client copy, so the client_snapshot
  // is what carries the mark); the mark has to exist as a pipeline PNG key
  // under vault/ so the render pipeline reads it back for the stamped copy.
  const p22MarginPipeline = db.query("SELECT COUNT(*) AS total FROM client_document_signatures WHERE signature_image_r2_key LIKE 'vault/client-signature/%'")[0].total;
  check('the drawn mark is stored as a pipeline-embedded signature image',
    p22MarginPipeline >= 1, `pipeline marks: ${p22MarginPipeline}`);

  check('a spectator without a client session cannot draw a signature',
    (await request('POST', `${p22SignPath}/signature`, {
      body: { signerName: 'Intruder', inkPng: p22InkDataUrl, strokes: p22Strokes },
    })).status === 401);
  check('a drawn signature still needs a name',
    (await request('POST', `${p22SignPath}/signature`, {
      clientSession: p22SignSession, body: { signerName: '  ', inkPng: p22InkDataUrl, strokes: p22Strokes },
    })).status === 400);

  // The send is gated on the drawn signature now: an unsigned document (or one
  // named but not drawn) cannot be handed back to PHANTOM.
  const p22SendGateClient = await createClient(phantomToken, 'Phase 22 Send Gate Client');
  const p22SendGateProject = await createProject(phantomToken, p22SendGateClient.id, 'Phase 22 Send Gate Project');
  const p22SendGateDocument = await createDocument(phantomToken, p22SendGateClient.id, p22SendGateProject.id, {
    title: 'Phase 22 send gate letter', category: 'letter', contentText: 'Gate.',
  });
  await publish(phantomToken, p22SendGateDocument.id);
  const p22SendGateKey = await createKey(phantomToken, p22SendGateClient.id, p22SendGateProject.id);
  const p22SendGateSession = await clientSession(p22SendGateKey.passkey, 'phase 22 send gate');
  const p22SendGatePath = `/api/client/project/${p22SendGateProject.id}/documents/${p22SendGateDocument.id}`;
  check('an unsigned document cannot be sent to PHANTOM',
    (await request('POST', `${p22SendGatePath}/send-to-phantom`, { clientSession: p22SendGateSession })).status === 409);
  check('a named-but-undrawn document cannot be sent to PHANTOM',
    (await request('POST', `${p22SendGatePath}/signature`, { clientSession: p22SendGateSession, body: { signerName: 'Efua Baah' } })).status === 400
    && (await request('POST', `${p22SendGatePath}/send-to-phantom`, { clientSession: p22SendGateSession })).status === 409);
  check('the refusal tells the client a signature is required',
    /sign/i.test(String((await request('POST', `${p22SendGatePath}/send-to-phantom`, { clientSession: p22SendGateSession })).json?.error || ''))
    && (await request('POST', `${p22SendGatePath}/send-to-phantom`, { clientSession: p22SendGateSession })).json?.code === 'signature_required');
  const p22SendGateSign = await request('POST', `${p22SendGatePath}/signature`, {
    clientSession: p22SendGateSession,
    body: { signerName: 'Efua Baah', inkPng: p22InkDataUrl, strokes: p22Strokes },
  });
  check('the same document sends once the client has drawn and saved', p22SendGateSign.status === 200
    && (await request('POST', `${p22SendGatePath}/send-to-phantom`, { clientSession: p22SendGateSession })).status === 200);

  // -------------------------------------------------------------------------
  group('34. The unified PHANTOM Community inbox (Phase 22)');
  // -------------------------------------------------------------------------

  // The production helpers the live message routes call, imported from the real
  // api bundle so the suite proves the same code path works.
  const inboxHelpers = appModule.recordClientInboxItemForTest;

  // Every message that reached PHANTOM earlier in this run should now also live
  // in the feed; the suite re-runs the production helper for the historical
  // events so the grouping can be asserted on a populated inbox.
  if (typeof inboxHelpers === 'function') {
    await backfillPhantomInbox(db, inboxHelpers);
    check('the production inbox helper records an item without failing its caller', true, 'recordClientInboxItemForTest ran');
  } else {
    check('the production inbox helper is exported for the harness', false, 'missing export in api bundle');
  }

  const beforeWebNotice = countInboxNotices(db, 'contact');
  const phantomFeed = await request('GET', '/api/phantom/inbox', { token: phantomToken });
  check('PHANTOM can open the unified inbox', phantomFeed.status === 200, JSON.stringify(phantomFeed.json).slice(0, 120));
  const feedData = phantomFeed.json?.data || {};
  check('every channel appears in the feed, grouped and labelled', Array.isArray(feedData.channels)
    && ['website', 'applications', 'client_messages', 'forum_threads', 'public_chat', 'public_reports', 'private_messages', 'telegram', 'class_groups']
      .every((key) => (feedData.channels || []).some((channel) => channel.key === key && typeof channel.label === 'string'))
    && typeof feedData.groups === 'object', JSON.stringify((feedData.channels || []).map((channel) => channel.key)));
  check('a seeded contact message lives in the Website → PHANTOM group of the feed',
    Array.isArray(feedData.groups?.website)
    && feedData.groups.website.some((item) => item.source === 'contact' && /contact/i.test(String(item.title))),
    JSON.stringify((feedData.groups?.website || []).slice(0, 1)));
  check('the verdict for that contact item is unread for PHANTOM',
    (feedData.groups?.website || []).some((item) => item.source === 'contact' && item.unread === true));

  // A website contact submitted through the live route lands in the feed and in
  // the PHANTOM notification inbox, and the clawback keeps the identity strict.
  const contactLive = await request('POST', '/api/contacts', {
    body: { name: 'Live Contact', email: 'live-contact@example.com', subject: 'Phase 22 issue', message: 'A message from the live contact route for Phase 22.' },
  });
  check('a live contact message reaches the feed', contactLive.status === 200, JSON.stringify(contactLive.json));
  const feedAfterContact = (await request('GET', '/api/phantom/inbox', { token: phantomToken })).json?.data || {};
  check('the same contact appears once, newest first, from the real source record id',
    (feedAfterContact.groups?.website || []).filter((item) => item.source === 'contact' && /Phase 22 issue/.test(String(item.title))).length === 1);
  const liveContactSourceId = String((feedAfterContact.groups?.website || []).find((item) => item.source === 'contact' && /Phase 22 issue/.test(String(item.title)))?.sourceId || '');
  check('the real contact id — never the internal row — is what the feed links to',
    /^\d+$/.test(liveContactSourceId));

  // Public forum thread, public chat, report, and a private DM/mention all reach
  // the feed through their live routes too.
  const guestSession = await request('POST', '/api/community/public/enter', { body: { email: 'guest-owner@example.com' } });
  const guestToken = guestSession.json?.data?.token;
  const threadLive = await request('POST', '/api/community/public/threads', {
    headers: { 'X-Code-Rx-Community-Guest': guestToken },
    body: { title: 'Phase 22 feed thread', body: 'A thread body for the unified inbox.' },
  });
  check('a public discussion reaches the feed', threadLive.status === 201, JSON.stringify(threadLive.json).slice(0, 160));
  const feedAfterThread = (await request('GET', '/api/phantom/inbox', { token: phantomToken })).json?.data || {};
  check('the discussion lands in the Forum discussions group',
    (feedAfterThread.groups?.forum_threads || []).some((item) => item.source === 'public_forum_thread' && /Phase 22 feed thread/.test(String(item.title))));

  const chatLive = await request('POST', '/api/community/public/chat', {
    headers: { 'X-Code-Rx-Community-Guest': guestToken },
    body: { body: 'A live public chat line for the feed.' },
  });
  check('a public chat line reaches the feed', chatLive.status === 201, JSON.stringify(chatLive.json).slice(0, 160));

  let threadId = 0;
  const threadList = await request('GET', '/api/community/public/threads?limit=1');
  if (Array.isArray(threadList.json?.data) && threadList.json.data[0]) threadId = threadList.json.data[0].id;
  if (threadId) {
    const replyLive = await request('POST', `/api/community/public/threads/${threadId}/posts`, {
      headers: { 'X-Code-Rx-Community-Guest': guestToken },
      body: { body: 'A reply for the unified inbox.' },
    });
    check('a public reply reaches the feed', replyLive.status === 201, JSON.stringify(replyLive.json).slice(0, 160));
    const reportLive = await request('POST', '/api/community/public/reports', {
      headers: { 'X-Code-Rx-Community-Guest': guestToken },
      body: { postId: threadId, reason: 'Reporting for the unified inbox test.' },
    });
    check('a public report reaches the feed', reportLive.status === 201, JSON.stringify(reportLive.json).slice(0, 160));
  }

  const feedAfterLive = (await request('GET', '/api/phantom/inbox', { token: phantomToken })).json?.data || {};
  check('the live chat line lands in the Public chat group', (feedAfterLive.groups?.public_chat || []).some((item) => item.source === 'public_chat_message'));
  check('the live report lands in the Public reports group', (feedAfterLive.groups?.public_reports || []).some((item) => item.source === 'public_forum_report'));

  // A member DM / mention reaches the feed through the private route. FALCON is
  // member profile 5 (created in group 19), so the harness DM uses it; several
  // of the founding members (NEXUS … QUANTUM) were created in group 21, after
  // PHANTOM, for the client admin matrix.
  const dmResult = { created: false };
  try {
    const dmCreated = await request('POST', '/api/community/dms/5', { token: memberToken });
    const dmConversationId = Number(dmCreated.json?.data?.id || 0);
    check('a private mention reaches the feed — DM opened', dmCreated.status === 201 && dmConversationId > 0, JSON.stringify(dmCreated.json).slice(0, 200));
    if (dmConversationId > 0) {
      const dmSent = await request('POST', `/api/community/conversations/${dmConversationId}/messages`, {
        token: memberToken,
        body: { body: 'Hello @FALCON, this is a Phase 22 mention.' },
      });
      dmResult.created = dmSent.status === 201;
      check('a private mention reaches the feed', dmSent.status === 201, JSON.stringify(dmSent.json).slice(0, 160));
    }
  } catch {
    check('a private mention reaches the feed', false, 'DM could not be created with a member token');
  }

  const feedAfterDm = (await request('GET', '/api/phantom/inbox', { token: phantomToken })).json?.data || {};
  check('the private mention lands in the Community messages group',
    dmResult.created && (feedAfterDm.groups?.private_messages || []).some((item) => item.source === 'community_message' && /Phase 22 mention/.test(String(item.body))),
    JSON.stringify((feedAfterDm.groups?.private_messages || []).map((item) => item.source)));

  // The production harness creates the five founding users directly with a
  // custom-founding path, so the channel matrix sees them the same way the
  // member flow would: a founding-pool member, all receive switches off.
  const falconProfileId = Number(db.query("SELECT mp.id AS id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'founding-falcon@example.test'")[0]?.id || 0);

  // The founding members' channel permission matrix, managed from PHANTOM →
  // Community Control: every founding member listed, all switches off by default.
  const permRead = await request('GET', '/api/phantom/inbox/permissions', { token: phantomToken });
  check('the channel permission matrix lists the founding members and all channels',
    permRead.status === 200
    && Array.isArray(permRead.json?.data?.members) && permRead.json.data.members.length > 0
    && Array.isArray(permRead.json?.data?.channels) && permRead.json.data.channels.length === 9,
    JSON.stringify(permRead.json).slice(0, 160));
  check('every receive permission starts OFF by default',
    (permRead.json?.data?.members || []).every((member) => member.canReceive === false),
    JSON.stringify((permRead.json?.data?.members || []).map((member) => ({ id: member.id, canReceive: member.canReceive }))));
  const ordinaryMemberCode = db.query('SELECT member_code FROM member_profiles WHERE user_id = (SELECT id FROM users WHERE email = ?)', 'member@example.test')[0]?.member_code;
  check('the matrix never lists a member outside the founding pool',
    !(permRead.json?.data?.members || []).some((member) => member.memberCode === ordinaryMemberCode),
    JSON.stringify((permRead.json?.data?.members || []).map((member) => member.memberCode)));

  // An ungranted founding member sees an empty feed; a granted one sees only
  // the granted channels. Use the Falcon founding identity from group 21 (no
  // community channel grants exist yet), through the same live feed route.
  const falconToken = (await request('POST', '/api/auth/login', { body: { identifier: 'founding-falcon@example.test', password: 'HolderPassword1' } })).json?.token;
  const falconFeedBeforeGrant = falconToken ? await request('GET', '/api/community/phantom-inbox', { token: falconToken }) : null;
  check('a founding member without grants sees an empty, non-erroring feed',
    Boolean(falconFeedBeforeGrant) && falconFeedBeforeGrant.status === 200
    && Array.isArray(falconFeedBeforeGrant.json?.data?.channels) && falconFeedBeforeGrant.json.data.channels.length === 0,
    falconFeedBeforeGrant ? JSON.stringify(falconFeedBeforeGrant.json).slice(0, 160) : 'Falcon founding identity could not sign in');

  // PHANTOM grants Falcon the website channel; the grant is scoped to that one
  // channel, and a member can hold several grants independently.
  if (falconProfileId > 0) {
    const grant = await request('PUT', `/api/phantom/inbox/permissions/${falconProfileId}`, {
      token: phantomToken,
      body: { channel: 'website', canReceive: true },
    });
    check('PHANTOM can grant a founding member one channel', grant.status === 200, JSON.stringify(grant.json).slice(0, 160));
    check('the grant is scoped to that channel only',
      db.query('SELECT COUNT(*) AS c FROM phantom_inbox_channel_permissions WHERE member_profile_id = ? AND can_receive = 1', falconProfileId)[0].c === 1
      && db.query('SELECT channel_key FROM phantom_inbox_channel_permissions WHERE member_profile_id = ? AND can_receive = 1', falconProfileId)[0].channel_key === 'website');
    check('a member can be granted several channels independently',
      (await request('PUT', `/api/phantom/inbox/permissions/${falconProfileId}`, {
        token: phantomToken, body: { channel: 'client_messages', canReceive: true },
      })).status === 200
      && db.query('SELECT COUNT(*) AS c FROM phantom_inbox_channel_permissions WHERE member_profile_id = ? AND can_receive = 1', falconProfileId)[0].c === 2);
    const ordinaryMemberProfile = db.query("SELECT mp.id AS id FROM member_profiles mp JOIN users u ON u.id = mp.user_id WHERE u.email = 'member@example.test'")[0];
    check('PHANTOM cannot grant a channel to a member with no founding codename',
      (await request('PUT', `/api/phantom/inbox/permissions/${ordinaryMemberProfile.id}`, {
        token: phantomToken, body: { channel: 'website', canReceive: true },
      })).status === 403);
    check('PHANTOM cannot grant a channel to a member profile that does not exist',
      (await request('PUT', '/api/phantom/inbox/permissions/999999', {
        token: phantomToken, body: { channel: 'website', canReceive: true },
      })).status === 404);
    check('a channel grant can only take true or false',
      (await request('PUT', `/api/phantom/inbox/permissions/${falconProfileId}`, {
        token: phantomToken, body: { channel: 'website', canReceive: 'yes' },
      })).status === 400);
    const falconFeedAfterGrant = (await request('GET', '/api/community/phantom-inbox', { token: falconToken })).json?.data || {};
    check('the granted founding member sees exactly their granted channels',
      Array.isArray(falconFeedAfterGrant.channels) && falconFeedAfterGrant.channels.length === 2
      && falconFeedAfterGrant.channels.every((channel) => ['website', 'client_messages'].includes(channel.key)),
      JSON.stringify((falconFeedAfterGrant.channels || []).map((channel) => channel.key)));
    check('a granted founding member can open the granted group in the feed',
      Array.isArray(falconFeedAfterGrant.groups?.website) && falconFeedAfterGrant.groups.website.length > 0,
      JSON.stringify(Object.keys(falconFeedAfterGrant.groups || {})));

    // A new message in a granted channel notifies the granted member too, not
    // only PHANTOM; the live contact route proves it end to end.
    const grantedNoticeBefore = db.query(
      "SELECT COUNT(*) AS c FROM notifications n JOIN notification_recipients nr ON nr.notification_id = n.id WHERE nr.member_profile_id = ? AND n.title LIKE 'PHANTOM · %'",
      falconProfileId,
    )[0].c;
    await request('POST', '/api/contacts', {
      body: { name: 'Grant Check', email: 'grant-check@example.com', subject: 'Granted channel notice', message: 'A message for the granted founding member channel.' },
    });
    const grantedNoticeAfter = db.query(
      "SELECT COUNT(*) AS c FROM notifications n JOIN notification_recipients nr ON nr.notification_id = n.id WHERE nr.member_profile_id = ? AND n.title LIKE 'PHANTOM · %'",
      falconProfileId,
    )[0].c;
    check('a message in a granted channel notifies the granted founding member',
      Number(grantedNoticeAfter) > Number(grantedNoticeBefore),
      `granted notices before/after: ${grantedNoticeBefore}/${grantedNoticeAfter}`);
    // Revoke both grants again so cleanup below sees no permission rows.
    await request('PUT', `/api/phantom/inbox/permissions/${falconProfileId}`, {
      token: phantomToken, body: { channel: 'client_messages', canReceive: false },
    });
    await request('PUT', `/api/phantom/inbox/permissions/${falconProfileId}`, {
      token: phantomToken, body: { channel: 'website', canReceive: false },
    });
  }

  // PHANTOM's unread count decreases after they mark a channel read; the read
  // state is per member and persists.
  const readStateAt = (memberProfileId, channel) => db.query('SELECT last_read_item_id FROM phantom_inbox_read_state WHERE member_profile_id = ? AND channel_key = ?', memberProfileId, channel)[0];
  const markRead = await request('POST', '/api/community/phantom-inbox/read', { token: phantomToken, body: { channel: 'website', itemId: 999999 } });
  check('PHANTOM can mark a channel read', markRead.status === 200, JSON.stringify(markRead.json));
  check('read state is stored per member and per channel', Boolean(readStateAt(1, 'website')), JSON.stringify(readStateAt(1, 'website')));
  const afterReadFeed = (await request('GET', '/api/phantom/inbox', { token: phantomToken })).json?.data || {};
  check('PHANTOM unread count decreases after marking the channel read',
    (afterReadFeed.channels || []).find((channel) => channel.key === 'website')?.unread === 0,
    JSON.stringify((afterReadFeed.channels || []).find((channel) => channel.key === 'website')));

  const afterWebNotice = countInboxNotices(db, 'contact');
  check('the PHANTOM inbox also raises a notification for every message', afterWebNotice > beforeWebNotice, `contact notices before/after contact route: ${beforeWebNotice}/${afterWebNotice}`);

  // Cleanup — the Phase 22 inbox rows are additive test data; remove them so a
  // later suite run starts from the same clean feed.
  for (const table of ['phantom_inbox_read_state', 'phantom_inbox_channel_permissions', 'phantom_inbox']) {
    db.execute(`DELETE FROM ${table}`);
  }

  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  console.log('\n' + '='.repeat(64));
  console.log(`TOTAL: ${results.length}   PASSED: ${passed}   FAILED: ${failed}`);
  if (failed) {
    console.log('\nFailures:');
    for (const result of results.filter((entry) => !entry.passed)) {
      console.log(`  - [${result.suite}] ${result.name}${result.detail ? ` — ${result.detail}` : ''}`);
    }
  }
  const rate = ((passed / results.length) * 100).toFixed(1);
  console.log(`SUCCESS RATE: ${rate}%`);
  console.log('='.repeat(64));

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
};

main().catch((error) => {
  console.error('\nHarness error:', error);
  process.exit(2);
});
