/**
 * GLB validation — the only thing that decides whether a file is a product model.
 *
 * Same principle as `media.ts`, for the same reason: an extension is a claim, and so
 * is the `Content-Type` the browser sends. A file called `desk.glb` whose first four
 * bytes are not `glTF` is not a model, and storing it in the R2 bucket under a
 * `.glb` key would serve every visitor a 404-shaped file that the loader then
 * rejects in their browser. So the bytes are read here, before anything is stored.
 *
 * The GLB container, from the glTF 2.0 specification §4.4.1 — twelve bytes of
 * header, then a sequence of chunks:
 *
 *     magic    u32   0x46546C67  ("glTF", little-endian)
 *     version  u32   must be 2
 *     length   u32   total file length IN BYTES, including the header
 *
 * A 4-byte magic that is right and a declared length that is wrong is a truncated
 * download: the loader would fail part-way through and the customer would see a
 * model that half-exists. It is refused here instead.
 *
 * The JSON chunk is then parsed far enough to answer two questions the brief makes
 * mandatory:
 *
 *   · **Is it self-contained?** A GLB may reference external `.bin` buffers or
 *     image files by URI. Those are a second, third and fourth request that nothing
 *     here validates, that R2 does not hold, and that offline has no way to fetch —
 *     so a model depending on them would work on the developer's machine and fail
 *     on a shop floor. External URIs are refused, with the count stated.
 *   · **What is in it?** Triangles, nodes, meshes, materials, images and the scene
 *     extent, shown to the operator before publication so "is this the right model,
 *     and will it run on a phone" has an answer that is not a guess.
 *
 * Everything is a pure function of the bytes: no I/O, no framework.
 */

/** What a GLB file turned out to be, when it is acceptable. */
export interface GlbSummary {
  version: number;
  /** Total length declared in the header, which must equal the byte count. */
  declaredLength: number;
  triangleCount: number;
  nodeCount: number;
  meshCount: number;
  materialCount: number;
  /** Count of embedded images. External images are refused, so these are data URIs. */
  textureCount: number;
  /** Scene extent in metres, from the JSON `accessors`' declared min/max. */
  extent: { x: number; y: number; z: number } | null;
  /** Highest `asset.version` string found, e.g. "2.0". */
  assetVersion: string | null;
  /** Generator recorded by the tool that produced it, if any. */
  generator: string | null;
}

export type GlbVerdict =
  | { ok: true; summary: GlbSummary }
  | { ok: false; error: string; detail?: string };

const GLB_MAGIC = 0x46546c67; // "glTF" read little-endian
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

/**
 * The upload limit for a model, as the brief requires configurable.
 *
 * 24 MB rather than the photograph's 8 MB: an AI-generated GLB with a baked texture
 * set is routinely 5–20 MB, and a limit below that would refuse the exact files this
 * feature exists for. It is still a limit — a 200 MB scan is refused — and it is the
 * number both the route and the operator's own readout use, so the message they see
 * ("that model is 31.4 MB") matches the rule that refused it.
 */
export const MAX_MODEL_BYTES = 24 * 1024 * 1024;

/** How large the GLB *declares* itself to be, from the first twelve bytes. */
export const glbHeader = (bytes: Uint8Array): { magic: number; version: number; length: number } | null => {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    magic: view.getUint32(0, true),
    version: view.getUint32(4, true),
    length: view.getUint32(8, true),
  };
};

/** Human label for the thing that was uploaded instead of a model. */
/**
 * A byte count as a person would say it.
 *
 * `toFixed(0)` on a megabyte value turns a 1 kB fixture into "0 MB" and a 1 kB
 * limit into "0 MB", which is worse than no message: an operator reads "0 MB" as a
 * bug in the site, not as a limit that was exceeded. Small sizes therefore get
 * kilobytes, and the rounding never produces a zero for a non-zero size.
 */
const sizeLabel = (bytes: number): string => {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / 1024 / 1024;
    return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} kB`;
};

const describeBytes = (bytes: Uint8Array): string => {
  const at = (offset: number, text: string): boolean =>
    text.split('').every((char, index) => bytes[offset + index] === char.charCodeAt(0));

  if (at(0, 'PK')) return 'a ZIP archive (or an Office document)';
  if (at(0, '{"') || at(0, '[\n') || at(0, '{\n')) return 'a JSON document — a .gltf, not a .glb';
  if (at(0, '%PDF')) return 'a PDF';
  if (at(0, '<!DO') || at(0, '<htm') || at(0, '<?xm')) return 'a web page or XML document';
  // glTF JSON often starts with whitespace; check the first non-space byte.
  const firstVisible = bytes.findIndex((byte) => byte !== 0x20 && byte !== 0x0a && byte !== 0x0d && byte !== 0x09);
  if (firstVisible >= 0 && bytes[firstVisible] === 0x7b) return 'a JSON document — a .gltf, not a .glb';
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return 'a gzip archive';
  if (bytes.length >= 12 && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === GLB_MAGIC) {
    return 'a GLB with a version this system does not support';
  }
  return 'a file that is not a GLB';
};

/** A JSON chunk whose length or padding is wrong cannot be parsed safely. */
const readJsonChunk = (bytes: Uint8Array): { json: any } | { error: string } | null => {
  if (bytes.length < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > bytes.length) {
      return { error: 'The model file ends before one of its sections does — the upload is truncated. Upload it again.' };
    }
    if (chunkType === CHUNK_JSON) {
      // The spec pads the JSON chunk with spaces (0x20) to a 4-byte boundary, so a
      // strict XML-style trim is enough; nulls would indicate a malformed writer.
      let text = '';
      const slice = bytes.subarray(start, end);
      for (let i = 0; i < slice.length; i += 1) text += String.fromCharCode(slice[i]);
      try {
        return { json: JSON.parse(text.replace(/\u0000+$/g, '').trim()) };
      } catch {
        return { error: 'The model file is a GLB, but its scene description is not readable JSON. It is probably corrupt.' };
      }
    }
    if (chunkType === CHUNK_BIN) {
      // A BIN chunk before the JSON chunk is legal only if JSON is absent, which
      // makes the file useless. Keep walking: JSON must come first in practice.
    }
    offset = end + ((4 - (chunkLength % 4)) % 4);
  }
  return { error: 'The model file has no scene description section, so there is nothing to render.' };
};

/**
 * Validate a GLB.
 *
 * Refusals name what the file actually was, for the same reason the image sniffer
 * does: "invalid file" makes a person rename the file and try again, while "that is
 * a .gltf, not a .glb" tells them what to export instead.
 */
export const validateGlb = (bytes: Uint8Array, limitBytes: number = MAX_MODEL_BYTES): GlbVerdict => {
  if (bytes.length === 0) return { ok: false, error: 'That file is empty.' };
  if (bytes.length > limitBytes) {
    return {
      ok: false,
      error: `That model is ${sizeLabel(bytes.length)}. The limit is ${sizeLabel(limitBytes)} — reduce its texture or polygon count and upload it again.`,
    };
  }

  const header = glbHeader(bytes);
  if (!header) {
    return { ok: false, error: 'That file is too small to be a GLB. Choose a .glb exported from your 3D tool.' };
  }
  if (header.magic !== GLB_MAGIC) {
    return {
      ok: false,
      error: `That file is ${describeBytes(bytes)}, not a GLB. Upload the binary .glb file, not a .gltf or a preview image.`,
    };
  }
  // Version 2 is the only version glTF 2.0 defines, and the only one GLTFLoader in
  // this Three.js build reads. Version 1 is a different format entirely.
  if (header.version !== 2) {
    return {
      ok: false,
      error: `That GLB declares glTF version ${header.version}. Only version 2 models are supported — re-export it as glTF 2.0 (.glb).`,
    };
  }
  // Declared length is evidence the transfer completed. A short file is the most
  // common real failure (an interrupted upload), and it must not reach the bucket.
  if (header.length !== bytes.length) {
    return {
      ok: false,
      error: header.length > bytes.length
        ? `That GLB says it is ${header.length} bytes but only ${bytes.length} arrived, so it is incomplete. Upload it again.`
        : `That GLB says it is ${header.length} bytes but ${bytes.length} arrived, so the file has trailing data and is malformed.`,
    };
  }
  if (bytes.length < 20) {
    return { ok: false, error: 'That GLB has no content beyond its header, so there is nothing to render.' };
  }

  const chunk = readJsonChunk(bytes);
  if (!chunk) return { ok: false, error: 'That GLB has no chunks, so there is nothing to render.' };
  if ('error' in chunk) return { ok: false, error: chunk.error };
  const json = chunk.json;
  if (!json || typeof json !== 'object') {
    return { ok: false, error: 'The model file has no readable scene description.' };
  }

  /*
   * Self-containment, checked before anything else is reported.
   *
   * `uri` on a buffer or image means the model is a set of files, not a model. Those
   * siblings are not uploaded, not validated, not stored and not cacheable offline,
   * so a published model that needed them would be broken in exactly the situation
   * the brief cares about. A data URI is the one legal `uri`, because it is *in* the
   * file.
   */
  const buffers: any[] = Array.isArray(json.buffers) ? json.buffers : [];
  const images: any[] = Array.isArray(json.images) ? json.images : [];
  const externalBuffers = buffers.filter((buffer) => typeof buffer?.uri === 'string' && !buffer.uri.startsWith('data:'));
  const externalImages = images.filter((image) => typeof image?.uri === 'string' && !image.uri.startsWith('data:'));
  const external = externalBuffers.length + externalImages.length;
  if (external > 0) {
    const names = [
      ...externalBuffers.map((buffer) => String(buffer.uri).split('/').pop()),
      ...externalImages.map((image) => String(image.uri).split('/').pop()),
    ].filter(Boolean).slice(0, 4);
    return {
      ok: false,
      error: `That model depends on ${external} separate file${external === 1 ? '' : 's'} (${names.join(', ')}), so it would not work offline. Export it as a self-contained .glb — most tools call this "embed textures" or "binary glTF".`,
    };
  }

  // Triangles: every primitive states a mode (default 4 = TRIANGLES). A count of 0
  // triangles is a model that draws nothing, which is not worth publishing.
  const meshes: any[] = Array.isArray(json.meshes) ? json.meshes : [];
  const accessors: any[] = Array.isArray(json.accessors) ? json.accessors : [];
  let triangleCount = 0;
  const sumOfAccessors: Array<{ accessor: any; mode: number }> = [];
  meshes.forEach((mesh) => {
    (Array.isArray(mesh?.primitives) ? mesh.primitives : []).forEach((primitive: any) => {
      const mode = typeof primitive?.mode === 'number' ? primitive.mode : 4;
      const positionAccessor = typeof primitive?.attributes?.POSITION === 'number'
        ? accessors[primitive.attributes.POSITION]
        : null;
      if (positionAccessor) sumOfAccessors.push({ accessor: positionAccessor, mode });
      const indexAccessor = typeof primitive?.indices === 'number' ? accessors[primitive.indices] : null;
      const count = indexAccessor
        ? Number(indexAccessor.count || 0)
        : Number(positionAccessor?.count || 0);
      if (mode === 4) triangleCount += Math.floor(count / 3);
      // Strip and fan modes are legitimate but rare from AI tools; counted as-is so
      // the operator's readout is not a lie about the file.
      else if (mode === 5 || mode === 6) triangleCount += Math.max(0, count - 2);
    });
  });
  if (triangleCount === 0) {
    return { ok: false, error: 'That GLB contains no triangles, so the room would show an empty stand. Export the model with its geometry included.' };
  }

  // Extent: the scene's own declared bounds. Accessors carry min/max as required by
  // the spec for POSITION, so the extent is measured rather than guessed.
  let min = { x: Infinity, y: Infinity, z: Infinity };
  let max = { x: -Infinity, y: -Infinity, z: -Infinity };
  sumOfAccessors.forEach(({ accessor }) => {
    const mins = Array.isArray(accessor?.min) ? accessor.min : null;
    const maxs = Array.isArray(accessor?.max) ? accessor.max : null;
    if (!mins || !maxs || mins.length < 3 || maxs.length < 3) return;
    for (let axis = 0; axis < 3; axis += 1) {
      const lo = Number(mins[axis]);
      const hi = Number(maxs[axis]);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
      const key = axis === 0 ? 'x' : axis === 1 ? 'y' : 'z';
      min = { ...min, [key]: Math.min(min[key], lo) };
      max = { ...max, [key]: Math.max(max[key], hi) };
    }
  });
  const extent = Number.isFinite(min.x) && Number.isFinite(max.x)
    ? { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }
    : null;

  return {
    ok: true,
    summary: {
      version: header.version,
      declaredLength: header.length,
      triangleCount,
      nodeCount: Array.isArray(json.nodes) ? json.nodes.length : 0,
      meshCount: meshes.length,
      materialCount: Array.isArray(json.materials) ? json.materials.length : 0,
      textureCount: images.length,
      extent,
      assetVersion: typeof json.asset?.version === 'string' ? json.asset.version : null,
      generator: typeof json.asset?.generator === 'string' ? json.asset.generator.slice(0, 120) : null,
    },
  };
};

/**
 * A storage key that cannot escape its prefix.
 *
 * The same rule as `mediaKey`: built from a random id, never from the uploaded
 * filename. `../../vault/secret.glb` is a legal filename, and concatenation would
 * honour the traversal.
 */
/**
 * The R2 key for a model.
 *
 * Generated from server-side identifiers only — never from the uploaded filename,
 * which is attacker-controlled and may contain separators, `..`, or a trailing path
 * that would retarget another product's bytes.
 *
 * The public id is still sanitised, and `.` is deliberately excluded: allowing it
 * lets `..` survive, and `..` is the one sequence that can walk out of a prefix.
 */
export const modelKey = (productPublicId: string, id: string): string => {
  const safeProduct = productPublicId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'product';
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'model';
  return `business-models/product/${safeProduct}/${safeId}.glb`;
};
