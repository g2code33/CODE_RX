import type { Env } from '../../env';
import { PaymentDomainError } from '../../../shared/society-payments/domain';
import {
  assertPayerOwnsObligation,
  assertSocietyPaymentSchemaReady,
  authorizePaymentScope,
  type ResolvedPaymentActor,
  writePaymentAudit,
} from './service';

export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;
const ALLOWED_EVIDENCE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const toBytes = (value: ArrayBuffer | Uint8Array): Uint8Array =>
  value instanceof Uint8Array ? value : new Uint8Array(value);

const digestHex = async (bytes: Uint8Array): Promise<string> => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copy.buffer));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

export interface StoredEvidenceResult {
  objectKey: string;
  sha256: string;
  contentType: string;
  sizeBytes: number;
}

/** Store submitted proof privately; evidence never changes payment state. */
export const attachDirectSubmissionEvidence = async (
  env: Env,
  actor: ResolvedPaymentActor,
  submissionIdValue: unknown,
  input: { bytes: ArrayBuffer | Uint8Array; contentType: string },
): Promise<StoredEvidenceResult> => {
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  const submissionId = Number(submissionIdValue);
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0) throw new PaymentDomainError('INVALID_SUBMISSION_ID', 'Submission ID must be a positive integer.');
  const contentType = String(input.contentType || '').split(';', 1)[0].trim().toLowerCase();
  const bytes = toBytes(input.bytes);
  if (!ALLOWED_EVIDENCE_TYPES.has(contentType)) throw new PaymentDomainError('UNSUPPORTED_EVIDENCE_TYPE', 'Evidence must be a JPEG, PNG, WebP, or PDF file.');
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_EVIDENCE_BYTES) throw new PaymentDomainError('INVALID_EVIDENCE_SIZE', 'Evidence must be non-empty and no larger than 8 MiB.');
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const isWebp = bytes.byteLength >= 12 && startsWith([0x52,0x49,0x46,0x46])
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  const matchesSignature = contentType === 'image/jpeg' ? startsWith([0xff,0xd8,0xff])
    : contentType === 'image/png' ? startsWith([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])
      : contentType === 'image/webp' ? isWebp
        : startsWith([0x25,0x50,0x44,0x46,0x2d]);
  if (!matchesSignature) throw new PaymentDomainError('EVIDENCE_TYPE_MISMATCH', 'Evidence content does not match its declared file type.');

  const submission = await db.prepare(
    `SELECT id, obligation_id, payer_link_id, scope_id, status, evidence_object_key
     FROM society_direct_payment_submissions WHERE id = ? LIMIT 1`,
  ).bind(submissionId).first<{ id: number; obligation_id: number; payer_link_id: number; scope_id: number; status: string; evidence_object_key: string | null }>();
  if (!submission || submission.status !== 'pending_review' || submission.evidence_object_key) {
    throw new PaymentDomainError('EVIDENCE_NOT_ATTACHABLE', 'Evidence can be attached once, only to a pending submission.');
  }
  const payerLinkId = await assertPayerOwnsObligation(db, actor, submission.obligation_id);
  if (payerLinkId !== Number(submission.payer_link_id)) throw new PaymentDomainError('PAYER_LINK_MISMATCH', 'The submission is not linked to the authenticated payer record.');

  const sha256 = await digestHex(bytes);
  const objectKey = `society-payments/evidence/${crypto.randomUUID()}`;
  await env.BUCKET.put(objectKey, bytes, {
    httpMetadata: { contentType, cacheControl: 'private, no-store, max-age=0' },
    customMetadata: { submissionId: String(submissionId), sha256 },
  });
  try {
    const result = await db.prepare(
      `UPDATE society_direct_payment_submissions
       SET evidence_object_key = ?, evidence_sha256 = ?, evidence_content_type = ?, evidence_size_bytes = ?
       WHERE id = ? AND status = 'pending_review' AND evidence_object_key IS NULL AND payer_link_id = ?`,
    ).bind(objectKey, sha256, contentType, bytes.byteLength, submissionId, payerLinkId).run();
    if (Number(result.meta?.changes || 0) !== 1) throw new PaymentDomainError('EVIDENCE_ATTACH_CONFLICT', 'The submission changed before evidence could be attached.');
    await writePaymentAudit(db, {
      actor,
      action: 'payment.evidence.attached',
      scopeId: Number(submission.scope_id),
      recordType: 'direct_payment_submission',
      recordId: String(submissionId),
      outcome: 'succeeded',
      after: { contentType, sizeBytes: bytes.byteLength, sha256 },
    });
  } catch (error) {
    try {
      await db.prepare(
        `UPDATE society_direct_payment_submissions
         SET evidence_object_key = NULL, evidence_sha256 = NULL, evidence_content_type = NULL, evidence_size_bytes = NULL
         WHERE id = ? AND evidence_object_key = ? AND status = 'pending_review'`,
      ).bind(submissionId, objectKey).run();
    } finally {
      await env.BUCKET.delete(objectKey);
    }
    throw error;
  }
  return { objectKey, sha256, contentType, sizeBytes: bytes.byteLength };
};

/** Return an R2 body only after proving payer ownership or exact-scope authority. */
export const getDirectSubmissionEvidence = async (
  env: Env,
  actor: ResolvedPaymentActor,
  submissionIdValue: unknown,
): Promise<R2ObjectBody | null> => {
  const db = env.DB;
  await assertSocietyPaymentSchemaReady(db);
  const submissionId = Number(submissionIdValue);
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0) throw new PaymentDomainError('INVALID_SUBMISSION_ID', 'Submission ID must be a positive integer.');
  const row = await db.prepare(
    `SELECT id, obligation_id, payer_link_id, scope_id, evidence_object_key, evidence_sha256
     FROM society_direct_payment_submissions WHERE id = ? LIMIT 1`,
  ).bind(submissionId).first<{ id: number; obligation_id: number; payer_link_id: number; scope_id: number; evidence_object_key: string | null; evidence_sha256: string | null }>();
  if (!row || !row.evidence_object_key) return null;

  let owns = false;
  try {
    owns = await assertPayerOwnsObligation(db, actor, row.obligation_id) === Number(row.payer_link_id);
  } catch {
    owns = false;
  }
  if (!owns) await authorizePaymentScope(db, actor, Number(row.scope_id), 'payments.receipt.evidence.view');

  const object = await env.BUCKET.get(row.evidence_object_key);
  if (!object) return null;
  await writePaymentAudit(db, {
    actor,
    action: 'payment.evidence.viewed',
    scopeId: Number(row.scope_id),
    recordType: 'direct_payment_submission',
    recordId: String(submissionId),
    outcome: 'succeeded',
    after: { sha256: row.evidence_sha256 },
  });
  return object;
};
