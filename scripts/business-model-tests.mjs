/**
 * GLB validation and the model routes.
 *
 * Two halves, and the split matters:
 *
 *   1. **The validator, as a pure function.** `validateGlb` takes bytes and returns
 *      a verdict, so every refusal the brief lists — wrong magic, wrong version,
 *      lying length, external dependencies, no geometry, oversize — is exercised
 *      against real constructed files rather than described in a comment. When one
 *      of these breaks, the reason is a named case, not "the upload page".
 *   2. **The routes, against a live Worker.** Publication, privacy, permission and
 *      replacement are properties of the HTTP surface: a draft must 404 publicly, a
 *      published model must be byte-identical, publishing a second model must
 *      replace the first, and archiving must take it off the internet.
 *
 *   CODE_RX_PREVIEW=http://127.0.0.1:9014 ADMIN_PASSWORD=… node scripts/business-model-tests.mjs
 *
 * Nothing here writes outside the test fixture's own product: models are uploaded
 * to `biz-hw-basic-desktop`, published, and archived again at the end, so the
 * catalogue is left as it was found.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGlb, MAX_MODEL_BYTES, modelKey, glbHeader } from '../functions/lib/business/models3d.ts';

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:9014';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'r96-check-pass';
const PRODUCT = process.env.MODEL_TEST_PRODUCT || 'biz-hw-basic-desktop';

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
};

/* ------------------------------------------------------------------------- */
/* 1. Fixtures: real GLB files, constructed byte by byte                     */
/* ------------------------------------------------------------------------- */

/** Pad a JSON chunk the way the spec requires (spaces, 4-byte aligned). */
const jsonChunk = (json) => {
  const raw = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (raw.length % 4)) % 4;
  return Buffer.concat([raw, Buffer.alloc(pad, 0x20)]);
};

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Assemble a GLB from JSON and an optional BIN chunk. */
const makeGlb = (json, bin = Buffer.alloc(0), overrides = {}) => {
  const jsonBytes = jsonChunk(json);
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const total = 12 + 8 + jsonBytes.length + (binPadded.length ? 8 + binPadded.length : 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(overrides.magic ?? GLB_MAGIC, 0);
  header.writeUInt32LE(overrides.version ?? 2, 4);
  header.writeUInt32LE(overrides.length ?? total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBytes.length, 0);
  jsonHeader.writeUInt32LE(CHUNK_JSON, 4);
  const parts = [header, jsonHeader, jsonBytes];
  if (binPadded.length) {
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(binPadded.length, 0);
    binHeader.writeUInt32LE(CHUNK_BIN, 4);
    parts.push(binHeader, binPadded);
  }
  return Buffer.concat(parts);
};

/** A minimal triangle: three positions, no indices. Real geometry the loader reads. */
const TRIANGLE = (() => {
  const positions = Buffer.alloc(9 * 4);
  const values = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  values.forEach((value, index) => positions.writeFloatLE(value, index * 4));
  return { bin: positions, json: {
    asset: { version: '2.0', generator: 'CodeRx test fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
    buffers: [{ byteLength: positions.length }],
    materials: [{ name: 'test' }],
  } };
})();

const validGlb = () => makeGlb(TRIANGLE.json, TRIANGLE.bin);

/* ------------------------------------------------------------------------- */
/* 2. The validator                                                          */
/* ------------------------------------------------------------------------- */

const good = validateGlb(new Uint8Array(validGlb()));
check('a well-formed GLB is accepted', good.ok, good.ok ? `${good.summary.triangleCount} triangles` : good.error);
check('the validator counts real triangles from the accessors', good.ok && good.summary.triangleCount === 1, good.ok ? good.summary.triangleCount : 'n/a');
check('the validator reports the declared extent', good.ok && good.summary.extent !== null, good.ok ? JSON.stringify(good.summary.extent) : 'n/a');
check('the validator reads the asset version and generator',
  good.ok && good.summary.assetVersion === '2.0' && /CodeRx test fixture/.test(good.summary.generator || ''),
  good.ok ? `${good.summary.assetVersion} / ${good.summary.generator}` : 'n/a');

// Empty file
{
  const verdict = validateGlb(new Uint8Array(0));
  check('an empty file is refused', !verdict.ok && /empty/i.test(verdict.error), verdict.ok ? 'accepted' : verdict.error);
}

// A PNG pretending to be a model — the brief's "incorrect MIME claims" case.
{
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 0, 0, 1, 0, 0, 0, 1]);
  const verdict = validateGlb(png);
  check('a PNG with a .glb name is refused, and named as what it is',
    !verdict.ok && /not a GLB/i.test(verdict.error) && !/^That file is not a GLB file/.test(verdict.error),
    verdict.ok ? 'accepted' : verdict.error);
}

// A .gltf (JSON) instead of a .glb — the single most common mistake.
{
  const gltf = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, meshes: [] }), 'utf8');
  const verdict = validateGlb(new Uint8Array(gltf));
  check('a JSON .gltf is refused and the sentence says so', !verdict.ok && /gltf/i.test(verdict.error),
    verdict.ok ? 'accepted' : verdict.error);
}

// Wrong magic
{
  const verdict = validateGlb(new Uint8Array(makeGlb(TRIANGLE.json, TRIANGLE.bin, { magic: 0x12345678 })));
  check('a file with the wrong magic bytes is refused', !verdict.ok, verdict.ok ? 'accepted' : verdict.error);
}

// glTF version 1
{
  const verdict = validateGlb(new Uint8Array(makeGlb(TRIANGLE.json, TRIANGLE.bin, { version: 1 })));
  check('glTF version 1 is refused, with the version stated',
    !verdict.ok && /version 1/.test(verdict.error), verdict.ok ? 'accepted' : verdict.error);
}

// Declared length longer than the bytes: a truncated download.
{
  const bytes = validGlb();
  const verdict = validateGlb(new Uint8Array(makeGlb(TRIANGLE.json, TRIANGLE.bin, { length: bytes.length + 400 })));
  check('a GLB that claims to be longer than it is is refused as incomplete',
    !verdict.ok && /incomplete/i.test(verdict.error), verdict.ok ? 'accepted' : verdict.error);
}

// Declared length shorter than the bytes: trailing junk.
{
  const verdict = validateGlb(new Uint8Array(makeGlb(TRIANGLE.json, TRIANGLE.bin, { length: 20 })));
  check('a GLB with trailing data after its declared length is refused as malformed',
    !verdict.ok && /trailing|malformed/i.test(verdict.error), verdict.ok ? 'accepted' : verdict.error);
}

// External buffer dependency — the offline killer.
{
  const json = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: 'triangle.bin' }],
  };
  const verdict = validateGlb(new Uint8Array(makeGlb(json)));
  check('a GLB referencing an external .bin is refused, naming the file',
    !verdict.ok && /separate file/i.test(verdict.error) && /triangle\.bin/.test(verdict.error),
    verdict.ok ? 'accepted' : verdict.error);
}

// External texture dependency.
{
  const json = {
    ...TRIANGLE.json,
    images: [{ uri: 'wood.png' }],
    textures: [{ source: 0 }],
  };
  const verdict = validateGlb(new Uint8Array(makeGlb(json, TRIANGLE.bin)));
  check('a GLB referencing an external texture is refused', !verdict.ok && /separate file/i.test(verdict.error),
    verdict.ok ? 'accepted' : verdict.error);
}

// A data URI is *not* external: it is inside the file.
{
  const json = {
    ...TRIANGLE.json,
    images: [{ uri: 'data:image/png;base64,iVBORw0KGgo=' }],
  };
  const verdict = validateGlb(new Uint8Array(makeGlb(json, TRIANGLE.bin)));
  check('an embedded data-URI texture is accepted as self-contained', verdict.ok,
    verdict.ok ? 'accepted' : verdict.error);
}

// No geometry at all
{
  const verdict = validateGlb(new Uint8Array(makeGlb({ asset: { version: '2.0' }, meshes: [], nodes: [] })));
  check('a GLB with no triangles is refused', !verdict.ok && /no triangles/i.test(verdict.error),
    verdict.ok ? 'accepted' : verdict.error);
}

// Corrupt JSON chunk
{
  const raw = Buffer.from('{ this is not json', 'utf8');
  const padded = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + padded.length, 8);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(padded.length, 0);
  chunk.writeUInt32LE(CHUNK_JSON, 4);
  const verdict = validateGlb(new Uint8Array(Buffer.concat([header, chunk, padded])));
  check('a GLB with unreadable JSON is refused', !verdict.ok, verdict.ok ? 'accepted' : verdict.error);
}

// Oversize
{
  // A limit *below* the fixture, so the case is genuinely over the line. (An
  // earlier version of this test passed 1024 against a 472-byte file and therefore
  // asserted nothing — the test was wrong, not the validator.)
  const limit = 256;
  const bytes = validGlb();
  const verdict = validateGlb(new Uint8Array(bytes), limit);
  check('an upload over the configured limit is refused with both numbers',
    !verdict.ok && /limit/i.test(verdict.error) && /kB/.test(verdict.error),
    verdict.ok ? `accepted (${bytes.length} bytes under ${limit})` : verdict.error);
}
check('the model limit is larger than the photograph limit but still a limit',
  MAX_MODEL_BYTES > 8 * 1024 * 1024 && MAX_MODEL_BYTES <= 64 * 1024 * 1024, `${MAX_MODEL_BYTES} bytes`);

// Storage key cannot escape its prefix.
{
  const key = modelKey('../../etc/passwd', 'bmd3_test');
  check('a storage key is generated, not derived from a filename', /^business-models\/product\/[a-zA-Z0-9._-]+\/bmd3_test\.glb$/.test(key) && !key.includes('..'),
    key);
}

// Header reader
check('the header reader reports magic, version and declared length',
  (() => {
    const header = glbHeader(new Uint8Array(validGlb()));
    return header && header.magic === GLB_MAGIC && header.version === 2 && header.length > 0;
  })(), 'n/a');

/* ------------------------------------------------------------------------- */
/* 3. Routes, against a live Worker                                          */
/* ------------------------------------------------------------------------- */

const reachable = async () => {
  try {
    const response = await fetch(`${BASE}/api/business/catalogue/status`, { signal: AbortSignal.timeout(8000) });
    return response.ok;
  } catch { return false; }
};

if (!(await reachable())) {
  console.log(`\nThe Worker at ${BASE} did not answer, so the route tests were skipped.`);
  console.log('Start it with: npx wrangler pages dev dist --port 9014 --d1 DB --persist-to /tmp/wp-r96');
} else {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  }).then((response) => response.json()).catch(() => null);
  const token = login?.token || login?.data?.token;
  check('the test could sign in as an administrator', Boolean(token), token ? 'session acquired' : 'no token');

  if (token) {
    const auth = { Authorization: `Bearer ${token}` };
    const upload = async (buffer, name) => {
      const form = new FormData();
      form.set('file', new File([buffer], name, { type: 'model/gltf-binary' }));
      const response = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
        method: 'POST', headers: auth, body: form,
      });
      return { status: response.status, json: await response.json().catch(() => null) };
    };

    const created = [];
    try {
      // --- upload and validation over HTTP
      const first = await upload(validGlb(), 'triangle.glb');
      check('a valid GLB uploads and is recorded as a draft',
        first.status === 201 && first.json?.data?.status === 'draft' && first.json?.data?.isPublic === false,
        `${first.status} ${first.json?.data?.status ?? first.json?.error}`);
      if (first.json?.data?.id) created.push(first.json.data.id);

      const disguised = await upload(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]), 'photo.glb');
      check('a non-GLB sent as model/gltf-binary is refused (415)',
        disguised.status === 415 && typeof disguised.json?.error === 'string', `${disguised.status} ${disguised.json?.error?.slice(0, 70)}`);

      const external = await upload(makeGlb({
        asset: { version: '2.0' },
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ count: 3 }],
        buffers: [{ byteLength: 36, uri: 'data.bin' }],
      }), 'external.glb');
      check('a model with external dependencies is refused (422), not stored',
        external.status === 422, `${external.status} ${external.json?.error?.slice(0, 80)}`);

      // --- permissions
      const anonymousUpload = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, {
        method: 'POST',
        body: (() => { const form = new FormData(); form.set('file', new File([validGlb()], 'x.glb')); return form; })(),
      });
      check('an upload without a session is refused (401)', anonymousUpload.status === 401, String(anonymousUpload.status));

      const modelId = created[0];
      let firstPublishedUrl = null;
      if (modelId) {
        // --- draft privacy
        const publicBefore = await fetch(`${BASE}/api/business/products/models/${PRODUCT}.glb`);
        check('a draft model is not served on the public route', publicBefore.status === 404, String(publicBefore.status));

        const listingBefore = await fetch(`${BASE}/api/business/products/models?for=showroom`).then((r) => r.json());
        check('a draft model does not appear in the public listing',
          !(listingBefore.data || []).some((entry) => entry.publicId === PRODUCT),
          `${(listingBefore.data || []).length} listed`);

        const staffPreview = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/file`, { headers: auth });
        check('staff can preview a draft model', staffPreview.status === 200 && staffPreview.headers.get('content-type') === 'model/gltf-binary',
          `${staffPreview.status} ${staffPreview.headers.get('content-type')}`);

        const anonPreview = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/file`);
        check('an anonymous caller cannot preview a draft model', anonPreview.status === 401, String(anonPreview.status));

        // --- publication
        const publish = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/publish`, {
          method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
        });
        const publishJson = await publish.json();
        check('publishing a model marks it public and gives a public URL',
          publish.status === 200 && publishJson?.data?.isPublic === true && typeof publishJson?.data?.publicUrl === 'string',
          `${publish.status} ${publishJson?.data?.publicUrl ?? publishJson?.error}`);

        firstPublishedUrl = publishJson?.data?.publicUrl || null;
        const publicModel = await fetch(`${BASE}${firstPublishedUrl}`);
        const bytes = Buffer.from(await publicModel.arrayBuffer());
        check('the published model is served publicly and byte-identically',
          publicModel.status === 200 && bytes.equals(validGlb()),
          `${publicModel.status} ${bytes.length} bytes`);
        check('the published model is served as model/gltf-binary with nosniff',
          publicModel.headers.get('content-type') === 'model/gltf-binary'
          && publicModel.headers.get('x-content-type-options') === 'nosniff',
          `${publicModel.headers.get('content-type')}`);
        check('the published model URL is versioned so a replacement cannot be stale',
          /\?v=[0-9a-f]{12}$/.test(publishJson?.data?.publicUrl || ''), publishJson?.data?.publicUrl);

        const listingAfter = await fetch(`${BASE}/api/business/products/models?for=showroom`).then((r) => r.json());
        const listedModel = (listingAfter.data || []).find((entry) => entry.publicId === PRODUCT);
        check('the published model appears in the public listing',
          Boolean(listedModel), JSON.stringify((listingAfter.data || []).map((entry) => entry.publicId)));
        check('the listing exposes version identity and useful model metadata',
          listedModel?.modelId === modelId
            && /^[a-f0-9]{64}$/i.test(listedModel?.checksum || '')
            && /\?v=[a-f0-9]{12}$/i.test(listedModel?.url || '')
            && Number(listedModel?.byteSize) > 0
            && typeof listedModel?.updatedAt === 'string',
          JSON.stringify(listedModel));

        const failedReplacement = await upload(Buffer.from('%PDF-1.7\nnot a GLB'), 'replacement.glb');
        const stillPublished = firstPublishedUrl ? await fetch(`${BASE}${firstPublishedUrl}`) : null;
        check('an invalid replacement is rejected without disturbing the live model',
          failedReplacement.status === 415 && stillPublished?.status === 200,
          `${failedReplacement.status}; previous model ${stillPublished?.status}`);

        // --- replacement: exactly one published model per product
        const v2 = makeGlb({ ...TRIANGLE.json, asset: { ...TRIANGLE.json.asset, generator: 'CodeRx replacement test' } }, TRIANGLE.bin);
        const second = await upload(v2, 'triangle-v2.glb');
        if (second.json?.data?.id) {
          created.push(second.json.data.id);
          const oldStillLive = firstPublishedUrl ? await fetch(`${BASE}${firstPublishedUrl}`) : null;
          const draftPublic = await fetch(`${BASE}/api/business/products/models/${PRODUCT}.glb`);
          check('the old published model remains live while its replacement is only a draft',
            oldStillLive?.status === 200 && draftPublic.status === 200,
            `${oldStillLive?.status}/${draftPublic.status}`);
          const replace = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${second.json.data.id}/publish`, {
            method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
          }).then((response) => response.json());
          check('publishing a second model replaces the first and records what it replaced',
            replace?.data?.isPublic === true && replace?.data?.replacesId === modelId,
            `${replace?.data?.replacesId}`);
          const staleVersion = firstPublishedUrl ? await fetch(`${BASE}${firstPublishedUrl}`) : null;
          const replacementBytes = replace?.data?.publicUrl
            ? Buffer.from(await (await fetch(`${BASE}${replace.data.publicUrl}`)).arrayBuffer())
            : Buffer.alloc(0);
          check('the old immutable URL is rejected and the new published bytes are served',
            staleVersion?.status === 404 && replacementBytes.equals(v2),
            `old URL ${staleVersion?.status}; new body ${replacementBytes.length} bytes`);

          const listing = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models`, { headers: auth }).then((r) => r.json());
          const published = (listing.data?.models || []).filter((model) => model.isPublic);
          check('exactly one model is published at a time', published.length === 1, `${published.length} published`);

          const archiveOlder = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${modelId}/status`, {
            method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
          }).then((response) => response.json());
          const currentStillLive = replace?.data?.publicUrl ? await fetch(`${BASE}${replace.data.publicUrl}`) : null;
          check('archiving the previous version leaves the replacement live',
            archiveOlder?.data?.status === 'archived' && currentStillLive?.status === 200,
            `${archiveOlder?.data?.status}; current ${currentStillLive?.status}`);

          // --- unpublish
          const archive = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${second.json.data.id}/status`, {
            method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
          }).then((response) => response.json());
          check('archiving unpublishes the model', archive?.data?.isPublic === false && archive?.data?.status === 'archived',
            `${archive?.data?.status}/${archive?.data?.isPublic}`);

          const gone = await fetch(`${BASE}/api/business/products/models/${PRODUCT}.glb`);
          check('an archived model is no longer served publicly', gone.status === 404, String(gone.status));

          const badStatus = await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${second.json.data.id}/status`, {
            method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'published' }),
          });
          check('a bare status call cannot publish, bypassing the replacement rule',
            badStatus.status === 422, String(badStatus.status));
        }

        // --- a model for a product that does not exist
        const orphanForm = new FormData();
        orphanForm.set('file', new File([validGlb()], 'x.glb'));
        const orphan = await fetch(`${BASE}/api/business/admin/catalogue/products/biz-does-not-exist/models`, {
          method: 'POST', headers: auth, body: orphanForm,
        });
        check('a model cannot be attached to a product that does not exist', orphan.status === 404, String(orphan.status));
      }
    } finally {
      // Leave the catalogue as it was found: every model this suite created is
      // archived, so nothing new is public at the end of a run.
      for (const id of created) {
        await fetch(`${BASE}/api/business/admin/catalogue/products/${PRODUCT}/models/${id}/status`, {
          method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'archived' }),
        }).catch(() => undefined);
      }
    }
  }
}

/* ------------------------------------------------------------------------- */

const failed = results.filter((entry) => !entry.ok);
console.log(`\nMODEL TESTS: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  failed.forEach((entry) => console.log(`  FAILED: ${entry.name} — ${entry.detail ?? ''}`));
  process.exit(1);
}
