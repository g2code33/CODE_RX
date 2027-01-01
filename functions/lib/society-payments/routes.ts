import type { Hono } from 'hono';
import type { Env } from '../../env';
import { PaymentDomainError } from '../../../shared/society-payments/domain';
import {
  PaymentAuthorizationError,
  PaymentIdempotencyConflictError,
  PaymentSchemaNotReadyError,
  assertSocietyPaymentSchemaReady,
  assignReceivingAccountToScope,
  createPaymentScopeEntity,
  deactivatePaymentScopeParticipant,
  registerPaymentScopeParticipant,
  ensurePaymentScope,
  grantPaymentPermission,
  resolvePaymentActor,
  revokePaymentPermission,
  revokeReceivingAccountFromScope,
  type GrantablePaymentPermission,
  type ResolvedPaymentActor,
  beginPaymentIdempotency,
  completePaymentIdempotency,
  failPaymentIdempotency,
} from './service';
import {
  assertRequestScopeAccess,
  createPaymentRequest,
  createReceivingAccount,
  getDirectSubmission,
  getObligationDestinations,
  getOrCreatePayerReceipt,
  getPayerObligation,
  listDirectPaymentReviewQueue,
  listLegacyObligations,
  listMyPaymentObligations,
  listReceivingAccounts,
  listScopeDirectSubmissions,
  listScopePaymentRequests,
  reviewDirectSubmission,
  resolveLegacyObligationDestination,
  setPaymentRequestStatus,
  setReceivingAccountStatus,
  submitDirectPayment,
} from './workflow';
import { attachDirectSubmissionEvidence, getDirectSubmissionEvidence, MAX_EVIDENCE_BYTES } from './evidence';
import {
  appendMerchantProfileConfig,
  assignMerchantProfileToScope,
  createMerchantProfile,
  listMerchantProfileAssignments,
  listMerchantProfiles,
  revokeMerchantProfileAssignment,
  setMerchantProfileStatus,
} from './profiles';
import { SocietyPaymentProviderRegistry } from './provider';
import {
  approveProviderRefund,
  executeApprovedProviderRefund,
  handleProviderWebhook,
  reconcileProviderAttempt,
  requestProviderRefund,
  recoverGatewayInitialization,
  verifyGatewayAttempt,
  verifyProviderRefund,
} from './provider-workflow';

const errorStatus = (error: unknown): number => {
  if (error instanceof PaymentSchemaNotReadyError) return 503;
  if (error instanceof PaymentAuthorizationError) return 403;
  if (error instanceof PaymentIdempotencyConflictError) return 409;
  if (error instanceof PaymentDomainError) {
    if (/UNAVAILABLE$/.test(error.code) || /KEY_UNAVAILABLE/.test(error.code)) return 503;
    if (/FORBIDDEN/.test(error.code)) return 403;
    if (/NOT_FOUND$/.test(error.code)) return 404;
    if (/CONFLICT|DUPLICATE|ALREADY|PENDING|RETIRED|NOT_OPEN|NOT_PAYABLE|NOT_CONFIRMABLE|MISMATCH|TRANSITION|EXISTS/.test(error.code)) return 409;
    return 400;
  }
  const message = String((error as any)?.message || error);
  if (/UNIQUE constraint failed|UNIQUE constraint|constraint failed/i.test(message)) return 409;
  return 500;
};

const apiError = (c: any, error: unknown) => {
  const status = errorStatus(error);
  if (status === 500) console.error('[code-rx] Society payment operation failed:', error);
  const message = status === 500 ? 'Society payment operation could not be completed.' : String((error as any)?.message || error);
  return c.json({ success: false, error: message, code: (error as any)?.code || (status === 409 ? 'PAYMENT_CONFLICT' : 'PAYMENT_ERROR') }, status);
};

const readJson = async (c: any): Promise<any> => {
  try {
    const value = await c.req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A JSON object is required.');
    return value;
  } catch (error) {
    throw new PaymentDomainError('INVALID_JSON', error instanceof Error ? error.message : 'A valid JSON object is required.');
  }
};

const withActor = async (c: any, operation: (actor: ResolvedPaymentActor) => Promise<Response | unknown>) => {
  try {
    await assertSocietyPaymentSchemaReady(c.env.DB);
    const actor = await resolvePaymentActor(c);
    if (!actor) return c.json({ success: false, error: 'Authentication required.' }, 401);
    const result = await operation(actor);
    return result instanceof Response ? result : c.json({ success: true, data: result });
  } catch (error) {
    return apiError(c, error);
  }
};

const idempotent = async <T>(input: {
  db: D1Database;
  actor: ResolvedPaymentActor;
  operation: string;
  scopeId?: number | null;
  key: string;
  request: unknown;
  execute: () => Promise<T>;
}): Promise<{ replayed: boolean; result: T }> => {
  const state = await beginPaymentIdempotency(input.db, {
    actor: input.actor,
    operation: input.operation,
    idempotencyKey: input.key,
    request: input.request,
    scopeId: input.scopeId,
  });
  if (state.state === 'completed') return { replayed: true, result: state.response as T };
  if (state.state === 'failed') throw new PaymentDomainError('IDEMPOTENT_OPERATION_FAILED', 'This idempotency key belongs to a previously failed operation. Start a new request with a new key.');
  if (state.state === 'pending') throw new PaymentDomainError('IDEMPOTENT_OPERATION_PENDING', 'This operation is already being processed. Retry after checking its result.');
  try {
    const result = await input.execute();
    await completePaymentIdempotency(input.db, state.id, result);
    return { replayed: false, result };
  } catch (error) {
    await failPaymentIdempotency(input.db, state.id, { code: (error as any)?.code || 'PAYMENT_ERROR' }).catch(() => undefined);
    throw error;
  }
};

const idempotencyKey = (c: any) => String(c.req.header('Idempotency-Key') || '').trim();
const scopeDescriptor = (body: any) => ({
  kind: body.kind,
  ...(body.classId !== undefined ? { classId: body.classId } : {}),
  ...(body.activityId !== undefined ? { activityId: body.activityId } : {}),
  ...(body.groupId !== undefined ? { groupId: body.groupId } : {}),
  ...(body.sourceClassId !== undefined ? { sourceClassId: body.sourceClassId } : {}),
  ...(body.scopeEntityId !== undefined ? { scopeEntityId: body.scopeEntityId } : {}),
});

// No live provider adapter is registered in Milestones 4A/4B. Tests inject the
// mock adapter directly; production routes fail closed until a reviewed adapter
// is explicitly registered in a later authorized milestone.
const providerRegistry = new SocietyPaymentProviderRegistry();

export const registerSocietyPaymentRoutes = (app: Hono<any>): void => {
  app.get('/api/society-payments/legacy-obligations', (c: any) => withActor(c, async (actor) => ({
    obligations: await listLegacyObligations(c.env.DB, actor),
  })));

  app.post('/api/society-payments/obligations/:id/legacy-destination-resolution', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return resolveLegacyObligationDestination(c.env.DB, actor, c.req.param('id'), {
      decision: body.decision, reason: body.reason, submissionId: body.submissionId,
    });
  }));

  app.get('/api/society-payments/merchant-profiles', (c: any) => withActor(c, async (actor) => ({
    profiles: await listMerchantProfiles(c.env.DB, actor),
  })));

  app.post('/api/society-payments/merchant-profiles', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return createMerchantProfile(c.env.DB, actor, { providerKey: body.providerKey, displayName: body.displayName });
  }));

  app.post('/api/society-payments/merchant-profiles/:id/configs', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return appendMerchantProfileConfig(c.env.DB, actor, c.req.param('id'), {
      mode: body.mode, secretBindingRef: body.secretBindingRef, secretBindingVersion: body.secretBindingVersion,
      applicationIdentity: body.applicationIdentity, currencies: body.currencies,
      channels: body.channels, capabilities: body.capabilities,
    });
  }));

  app.patch('/api/society-payments/merchant-profiles/:id/status', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return { changed: await setMerchantProfileStatus(c.env.DB, actor, c.req.param('id'), body.status) };
  }));

  app.get('/api/society-payments/merchant-profiles/:id/assignments', (c: any) => withActor(c, async (actor) => ({
    assignments: await listMerchantProfileAssignments(c.env.DB, actor, c.req.param('id')),
  })));

  app.post('/api/society-payments/merchant-profile-assignments', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return assignMerchantProfileToScope(c.env.DB, actor, {
      profileId: body.profileId, scopeId: body.scopeId, purposeKey: body.purposeKey, reason: body.reason,
    });
  }));

  app.delete('/api/society-payments/merchant-profile-assignments/:id', (c: any) => withActor(c, async (actor) => ({
    revoked: await revokeMerchantProfileAssignment(c.env.DB, actor, c.req.param('id'), c.req.query('reason')),
  })));

  app.post('/api/society-payments/webhooks/:profileRef/:mode/:configVersion', async (c: any) => {
    try {
      const rawBody = new Uint8Array(await c.req.arrayBuffer());
      const result = await handleProviderWebhook(c.env, {
        profileRef: c.req.param('profileRef'), mode: c.req.param('mode'),
        configVersion: c.req.param('configVersion'), rawBody,
        signature: c.req.header('X-Society-Payment-Signature'),
      }, providerRegistry);
      return c.json({ success: true, data: result }, result.duplicate ? 200 : 202);
    } catch (error) { return apiError(c, error); }
  });
  app.post('/api/society-payments/scopes', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    const id = await ensurePaymentScope(c.env.DB, actor, scopeDescriptor(body));
    return { id };
  }));

  app.post('/api/society-payments/scope-entities', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    const id = await createPaymentScopeEntity(c.env.DB, actor, { kind: body.kind, publicRef: body.publicRef, name: body.name });
    return { id };
  }));

  app.post('/api/society-payments/scope-entities/:id/participants', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return registerPaymentScopeParticipant(c.env.DB, actor, {
      scopeEntityId: c.req.param('id'), kind: body.kind, participantId: body.participantId, basis: body.basis,
    });
  }));

  app.delete('/api/society-payments/scope-participants/:id', (c: any) => withActor(c, async (actor) => ({
    deactivated: await deactivatePaymentScopeParticipant(c.env.DB, actor, c.req.param('id'), c.req.query('reason')),
  })));

  app.post('/api/society-payments/permissions', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    const permission = String(body.permission || '') as GrantablePaymentPermission;
    const result = await grantPaymentPermission(c.env.DB, actor, {
      memberProfileId: Number(body.memberProfileId), scopeId: Number(body.scopeId), permission,
      reason: body.reason === undefined ? undefined : String(body.reason),
    });
    return result;
  }));

  app.delete('/api/society-payments/permissions/:id', (c: any) => withActor(c, async (actor) => ({
    revoked: await revokePaymentPermission(c.env.DB, actor, c.req.param('id'), String(c.req.query('reason') || '')),
  })));

  app.get('/api/society-payments/receiving-accounts', (c: any) => withActor(c, async (actor) => ({
    accounts: await listReceivingAccounts(c.env.DB, actor),
  })));

  app.post('/api/society-payments/receiving-accounts', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return createReceivingAccount(c.env, actor, body);
  }));

  app.patch('/api/society-payments/receiving-accounts/:id/status', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return { changed: await setReceivingAccountStatus(c.env, actor, c.req.param('id'), body.status) };
  }));

  app.post('/api/society-payments/receiving-accounts/:id/scopes', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return assignReceivingAccountToScope(c.env.DB, actor, { scopeId: Number(body.scopeId), receivingAccountId: Number(c.req.param('id')) });
  }));

  app.delete('/api/society-payments/receiving-account-scopes/:id', (c: any) => withActor(c, async (actor) => ({
    revoked: await revokeReceivingAccountFromScope(c.env.DB, actor, c.req.param('id'), String(c.req.query('reason') || '')),
  })));

  app.post('/api/society-payments/requests', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    const key = idempotencyKey(c);
    const scopeId = Number(body.scopeId);
    const outcome = await idempotent({
      db: c.env.DB, actor, operation: 'payment.request.create', scopeId, key, request: body,
      execute: () => createPaymentRequest(c.env, actor, body),
    });
    return { ...outcome.result, replayed: outcome.replayed };
  }));

  app.get('/api/society-payments/requests', (c: any) => withActor(c, async (actor) => ({
    requests: await listScopePaymentRequests(c.env.DB, actor, c.req.query('scopeId')),
  })));

  app.get('/api/society-payments/requests/:id/obligations', (c: any) => withActor(c, async (actor) => {
    const { requestId } = await assertRequestScopeAccess(c.env.DB, actor, c.req.param('id'), 'payments.scope.collections.view');
    const obligations = await c.env.DB.prepare(
      `SELECT o.id,o.public_ref,o.amount_minor,o.currency,o.status,o.due_at,o.created_at,
         p.payer_kind,p.member_profile_id,p.student_id,
         COALESCE((SELECT SUM(a.amount_minor) FROM society_payment_allocations a WHERE a.obligation_id=o.id),0) AS allocated_minor
       FROM society_payment_obligations o JOIN society_payment_obligation_payers p ON p.obligation_id=o.id
       WHERE o.request_id=? ORDER BY o.id LIMIT 5000`,
    ).bind(requestId).all();
    return { obligations: obligations.results || [] };
  }));

  app.patch('/api/society-payments/requests/:id/status', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return { changed: await setPaymentRequestStatus(c.env.DB, actor, c.req.param('id'), body.status) };
  }));

  app.get('/api/society-payments/obligations', (c: any) => withActor(c, async (actor) => ({
    obligations: await listMyPaymentObligations(c.env.DB, actor, Number(c.req.query('limit') || 100)),
  })));

  app.get('/api/society-payments/obligations/:id', (c: any) => withActor(c, async (actor) => ({
    obligation: await getPayerObligation(c.env.DB, actor, c.req.param('id')),
  })));

  app.get('/api/society-payments/obligations/:id/destinations', (c: any) => withActor(c, async (actor) => ({
    destinations: await getObligationDestinations(c.env, actor, c.req.param('id'), c.req.query('channel')),
  })));

  app.post('/api/society-payments/obligations/:id/direct-submissions', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    const key = idempotencyKey(c);
    const outcome = await idempotent({
      db: c.env.DB, actor, operation: 'payment.direct_submission.create', key,
      request: { obligationId: c.req.param('id'), ...body },
      execute: () => submitDirectPayment(c.env, actor, {
        obligationId: c.req.param('id'), channel: body.channel, receivingAccountId: body.receivingAccountId,
        transactionReference: body.transactionReference, amountClaimedMinor: body.amountClaimedMinor,
        previousSubmissionId: body.previousSubmissionId,
      }),
    });
    return { ...outcome.result, replayed: outcome.replayed };
  }));

  app.get('/api/society-payments/direct-submissions/:id', (c: any) => withActor(c, async (actor) => ({
    submission: await getDirectSubmission(c.env.DB, actor, c.req.param('id')),
  })));

  app.get('/api/society-payments/direct-submissions/review-queue', (c: any) => withActor(c, async (actor) => ({
    submissions: await listDirectPaymentReviewQueue(c.env.DB, actor, c.req.query('scopeId')),
  })));

  app.get('/api/society-payments/direct-submissions', (c: any) => withActor(c, async (actor) => ({
    submissions: await listScopeDirectSubmissions(c.env.DB, actor, c.req.query('scopeId')),
  })));

  app.post('/api/society-payments/direct-submissions/:id/review', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return reviewDirectSubmission(c.env.DB, actor, c.req.param('id'), body);
  }));

  app.post('/api/society-payments/direct-submissions/:id/evidence', async (c: any) => {
    try {
      await assertSocietyPaymentSchemaReady(c.env.DB);
      const actor = await resolvePaymentActor(c);
      if (!actor) return c.json({ success: false, error: 'Authentication required.' }, 401);
      const submissionId = c.req.param('id');
      const declaredLength = Number(c.req.header('Content-Length') || 0);
      if (declaredLength > MAX_EVIDENCE_BYTES + 64 * 1024) return c.json({ success: false, error: 'Evidence upload exceeds the 8 MiB file limit.' }, 413);
      const form = await c.req.formData();
      const file = form.get('evidence');
      if (!(file instanceof File)) throw new PaymentDomainError('INVALID_EVIDENCE', 'Upload one file in the evidence field.');
      const result = await attachDirectSubmissionEvidence(c.env, actor, submissionId, { bytes: await file.arrayBuffer(), contentType: file.type });
      return c.json({ success: true, data: { sha256: result.sha256, sizeBytes: result.sizeBytes, contentType: result.contentType } }, 201);
    } catch (error) { return apiError(c, error); }
  });

  app.post('/api/society-payments/obligations/:id/gateway-attempts', (c: any) => c.json({
    success: false,
    error: 'Gateway initialization is disabled until an isolated settlement authority and independent provider evidence are implemented.',
    code: 'GATEWAY_SETTLEMENT_UNAVAILABLE',
  }, 503));

  app.post('/api/society-payments/payment-attempts/:id/recover-initialization', (c: any) => withActor(c, async (actor) =>
    recoverGatewayInitialization(c.env, actor, c.req.param('id'), providerRegistry)));

  app.post('/api/society-payments/payment-attempts/:id/verify', (c: any) => withActor(c, async (actor) =>
    verifyGatewayAttempt(c.env, actor, c.req.param('id'), providerRegistry)));

  app.post('/api/society-payments/payment-attempts/:id/reconcile', (c: any) => withActor(c, async (actor) =>
    reconcileProviderAttempt(c.env, actor, c.req.param('id'), providerRegistry)));

  app.post('/api/society-payments/payments/:id/refunds', (c: any) => withActor(c, async (actor) => {
    const body = await readJson(c);
    return requestProviderRefund(c.env, actor, { paymentId: c.req.param('id'), amountMinor: body.amountMinor, reason: body.reason });
  }));

  app.post('/api/society-payments/refunds/:id/approve', (c: any) => withActor(c, async (actor) =>
    ({ approved: await approveProviderRefund(c.env, actor, c.req.param('id')) })));

  app.post('/api/society-payments/refunds/:id/execute', (c: any) => withActor(c, async (actor) =>
    executeApprovedProviderRefund(c.env, actor, c.req.param('id'), providerRegistry)));

  app.post('/api/society-payments/refunds/:id/verify', (c: any) => withActor(c, async (actor) =>
    verifyProviderRefund(c.env, actor, c.req.param('id'), providerRegistry)));

  app.get('/api/society-payments/direct-submissions/:id/evidence', async (c: any) => {
    try {
      await assertSocietyPaymentSchemaReady(c.env.DB);
      const actor = await resolvePaymentActor(c);
      if (!actor) return c.json({ success: false, error: 'Authentication required.' }, 401);
      const object = await getDirectSubmissionEvidence(c.env, actor, c.req.param('id'));
      if (!object) return c.json({ success: false, error: 'Evidence not found.' }, 404);
      const contentType = String(object.httpMetadata?.contentType || 'application/octet-stream');
      return new Response(object.body, { status: 200, headers: {
        'Content-Type': contentType,
        'Content-Disposition': 'attachment',
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
      } });
    } catch (error) { return apiError(c, error); }
  });

  app.get('/api/society-payments/payments/:id/receipt', (c: any) => withActor(c, async (actor) => ({
    receipt: await getOrCreatePayerReceipt(c.env.DB, actor, c.req.param('id')),
  })));
};
