import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';

globalThis.crypto ||= webcrypto;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = mkdtempSync(path.join(os.tmpdir(), 'society-payment-tests-'));

try {
  await build({
    entryPoints: {
      domain: path.join(ROOT, 'shared/society-payments/domain.ts'),
      service: path.join(ROOT, 'functions/lib/society-payments/service.ts'),
      evidence: path.join(ROOT, 'functions/lib/society-payments/evidence.ts'),
      paymentSchema: path.join(ROOT, 'functions/lib/society-payments/schema.ts'),
      platformSchema: path.join(ROOT, 'functions/lib/schema.ts'),
      paymentTriggers: path.join(ROOT, 'functions/lib/society-payments/triggers.ts'),
      timestamps: path.join(ROOT, 'functions/lib/society-payments/timestamps.ts'),
      workflow: path.join(ROOT, 'functions/lib/society-payments/workflow.ts'),
      accountCrypto: path.join(ROOT, 'functions/lib/society-payments/account-crypto.ts'),
      profiles: path.join(ROOT, 'functions/lib/society-payments/profiles.ts'),
      secretBindings: path.join(ROOT, 'functions/lib/society-payments/secret-bindings.ts'),
      provider: path.join(ROOT, 'functions/lib/society-payments/provider.ts'),
      providerPolicy: path.join(ROOT, 'functions/lib/society-payments/provider-policy.ts'),
      mockProvider: path.join(ROOT, 'functions/lib/society-payments/mock-provider.ts'),
      providerWorkflow: path.join(ROOT, 'functions/lib/society-payments/provider-workflow.ts'),
      paymentRoutes: path.join(ROOT, 'functions/lib/society-payments/routes.ts'),
      cgmService: path.join(ROOT, 'functions/lib/cgm/service.ts'),
      auth: path.join(ROOT, 'functions/lib/auth.ts'),
    },
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outdir: outputDir,
    external: ['node:*'],
    logLevel: 'silent',
  });

  const load = async (name) => import(pathToFileURL(path.join(outputDir, `${name}.js`)).href);
  const domain = await load('domain');
  const service = await load('service');
  const evidenceService = await load('evidence');
  const paymentSchema = await load('paymentSchema');
  const platformSchema = await load('platformSchema');
  const paymentTriggers = await load('paymentTriggers');
  const timestamps = await load('timestamps');
  const workflow = await load('workflow');
  const accountCrypto = await load('accountCrypto');
  const profiles = await load('profiles');
  const secretBindings = await load('secretBindings');
  const provider = await load('provider');
  const providerPolicy = await load('providerPolicy');
  const mockProvider = await load('mockProvider');
  const providerWorkflow = await load('providerWorkflow');
  const paymentRoutes = await load('paymentRoutes');
  const { Hono } = await import('hono');
  const cgmService = await load('cgmService');
  const auth = await load('auth');

  class D1Shim {
    constructor() {
      this.sqlite = new DatabaseSync(':memory:');
      this.sqlite.exec('PRAGMA foreign_keys = ON');
      this.batchTail = Promise.resolve();
    }
    failAuditAction(action) {
      const escaped = String(action).replace(/'/g, "''");
      this.sqlite.exec(`CREATE TRIGGER test_fail_audit_insert BEFORE INSERT ON society_payment_audit
        WHEN NEW.action='${escaped}' BEGIN SELECT RAISE(ABORT, 'injected audit insert failure'); END`);
    }
    allowAuditWrites() { this.sqlite.exec('DROP TRIGGER IF EXISTS test_fail_audit_insert'); }
    failGatewayReferencePersistence() {
      this.sqlite.exec(`CREATE TRIGGER test_fail_gateway_provider_reference BEFORE UPDATE OF provider_transaction_ref ON society_payment_attempts
        WHEN NEW.provider_transaction_ref IS NOT NULL BEGIN SELECT RAISE(ABORT, 'injected provider reference persistence failure'); END`);
    }
    allowGatewayReferencePersistence() { this.sqlite.exec('DROP TRIGGER IF EXISTS test_fail_gateway_provider_reference'); }
    async exec(sql) { this.sqlite.exec(sql); return { success: true }; }
    async batch(statements) {
      const previous = this.batchTail;
      let release;
      this.batchTail = new Promise((resolve) => { release = resolve; });
      await previous;
      const results = [];
      let begun = false;
      try {
        this.sqlite.exec('BEGIN IMMEDIATE');
        begun = true;
        for (const statement of statements) results.push(await statement.run());
        this.sqlite.exec('COMMIT');
        begun = false;
        return results;
      } catch (error) {
        if (begun) this.sqlite.exec('ROLLBACK');
        throw error;
      } finally {
        release();
      }
    }
    prepare(sql) {
      const statement = this.sqlite.prepare(sql);
      let values = [];
      const api = {
        sql,
        bind(...parameters) { values = parameters.map((value) => value === undefined ? null : value === true ? 1 : value === false ? 0 : value); return api; },
        async all() { return { results: statement.all(...values) }; },
        async first(column) {
          const row = statement.get(...values);
          if (!row) return null;
          return column ? (row[column] ?? null) : row;
        },
        async run() {
          const result = statement.run(...values);
          return { success: true, meta: { last_row_id: Number(result.lastInsertRowid), changes: Number(result.changes) } };
        },
      };
      return api;
    }
    close() { this.sqlite.close(); }
  }

  let assertions = 0;
  const check = async (label, fn) => {
    try {
      await fn();
      assertions += 1;
    } catch (error) {
      error.message = `${label}: ${error.message}`;
      throw error;
    }
  };
  const rejects = async (label, promise, pattern) => {
    let error;
    try { await promise; } catch (caught) { error = caught; }
    assert.ok(error, `${label}: expected rejection`);
    if (pattern) assert.match(String(error.message), pattern, label);
    assertions += 1;
    return error;
  };

  console.log('CodeRx Society payment-domain tests');

  await check('attempt/reservation identity and gateway settlement guards reject DML attacks with recursive triggers on and off', () => {
    const triggerSql = (name) => {
      const sql = paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((definition) =>
        definition.includes(`CREATE TRIGGER IF NOT EXISTS ${name}`));
      assert.ok(sql, `required trigger exists in source: ${name}`);
      return sql;
    };
    for (const recursive of [0, 1]) {
      const sqlite = new DatabaseSync(':memory:');
      try {
        sqlite.exec(`PRAGMA recursive_triggers=${recursive};
          CREATE TABLE society_payment_attempts (
            id INTEGER PRIMARY KEY, public_ref TEXT, obligation_id INTEGER, payer_link_id INTEGER, channel TEXT,
            status TEXT, amount_minor INTEGER, currency TEXT, fee_minor INTEGER, fee_treatment TEXT,
            idempotency_key_hash TEXT, request_hash TEXT, provider_name TEXT, provider_account_ref TEXT,
            provider_transaction_ref TEXT, destination_snapshot_json TEXT, created_at TEXT,
            merchant_profile_id INTEGER, profile_config_id INTEGER, provider_key_snapshot TEXT,
            provider_mode_snapshot TEXT, profile_config_version_snapshot INTEGER, application_identity_snapshot TEXT,
            secret_binding_ref_snapshot TEXT, secret_binding_version_snapshot TEXT, provider_account_identity_snapshot TEXT,
            recovery_claim_token TEXT, recovery_claim_generation INTEGER DEFAULT 0, recovery_claim_expires_at TEXT,
            initialization_state TEXT, recovery_evidence_id INTEGER, initialization_recovery_code TEXT
          );
          CREATE TABLE society_payment_obligation_reservations (
            obligation_id INTEGER, attempt_public_ref TEXT, state TEXT, amount_minor INTEGER, currency TEXT,
            recovery_claim_token TEXT, recovery_claim_generation INTEGER DEFAULT 0, updated_at TEXT
          );
          CREATE TABLE society_payment_records (
            id INTEGER PRIMARY KEY, channel TEXT, payment_attempt_id INTEGER, confirmation_source TEXT,
            status TEXT, confirmed_at TEXT
          );
          CREATE TABLE society_payment_allocations (id INTEGER PRIMARY KEY, payment_id INTEGER);`);
        sqlite.prepare(`INSERT INTO society_payment_attempts
          (id, public_ref, obligation_id, payer_link_id, channel, status, amount_minor, currency,
           provider_name, provider_account_ref, provider_transaction_ref, initialization_state)
          VALUES (1, 'ATT-PROTECTED', 41, 8, 'gateway', 'pending', 900, 'GHS', 'mock', 'acct', 'fake-txn', 'pending_provider')`).run();
        sqlite.prepare(`INSERT INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          VALUES (41, 'ATT-PROTECTED', 'reserved', 900, 'GHS')`).run();
        sqlite.prepare(`INSERT INTO society_payment_records
          (id, channel, payment_attempt_id, confirmation_source, status)
          VALUES (9, 'gateway', 1, 'provider_reconciled', 'pending_confirmation')`).run();

        for (const name of [
          'trg_sp_gateway_attempts_disabled_insert', 'trg_sp_attempt_no_replace_conflict',
          'trg_sp_gateway_attempts_disabled_update', 'trg_sp_attempt_details_immutable',
          'trg_sp_attempt_immutable_delete', 'trg_sp_reservation_insert_guard',
          'trg_sp_reservation_update_guard', 'trg_sp_reservation_immutable_delete',
          'trg_sp_reservation_no_replace_conflict', 'trg_sp_gateway_settlement_disabled_source',
          'trg_sp_gateway_settlement_disabled_confirmation', 'trg_sp_gateway_settlement_disabled_allocation',
        ]) sqlite.exec(triggerSql(name));

        assert.throws(() => sqlite.prepare("UPDATE society_payment_attempts SET public_ref='ATT-DETACHED' WHERE id=1").run(), /immutable/);
        assert.equal(sqlite.prepare('SELECT public_ref FROM society_payment_attempts WHERE id=1').get().public_ref, 'ATT-PROTECTED');
        assert.throws(() => sqlite.prepare(`INSERT OR REPLACE INTO society_payment_attempts
          (id, public_ref, obligation_id, payer_link_id, channel, status, amount_minor, currency,
           idempotency_key_hash, request_hash, initialization_state)
          VALUES (1, 'ATT-REPLACED', 42, 9, 'gateway', 'created', 1, 'GHS', 'h2', 'r2', 'prepared')`).run(), /identity already exists/);
        assert.throws(() => sqlite.prepare(`INSERT OR REPLACE INTO society_payment_attempts
          (public_ref, obligation_id, payer_link_id, channel, status, amount_minor, currency, initialization_state)
          VALUES ('ATT-PROTECTED', 42, 9, 'gateway', 'created', 1, 'GHS', 'prepared')`).run(), /identity already exists/);
        assert.throws(() => sqlite.prepare(`UPDATE society_payment_attempts SET initialization_state='verified',
          provider_name='forged', provider_account_ref='forged-acct', provider_transaction_ref='forged-txn' WHERE id=1`).run(), /Gateway attempts are read-only/);
        assert.throws(() => sqlite.prepare('DELETE FROM society_payment_attempts WHERE id=1').run(), /history is immutable/);

        assert.throws(() => sqlite.prepare(`UPDATE society_payment_obligation_reservations
          SET attempt_public_ref='ATT-DETACHED' WHERE obligation_id=41`).run(), /live matching recovery claim/);
        assert.throws(() => sqlite.prepare(`UPDATE society_payment_obligation_reservations
          SET obligation_id=42 WHERE obligation_id=41`).run(), /live matching recovery claim/);
        assert.throws(() => sqlite.prepare(`INSERT OR REPLACE INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          VALUES (42, 'ATT-PROTECTED', 'reserved', 900, 'GHS')`).run(), /identity already exists/);
        assert.throws(() => sqlite.prepare(`INSERT OR REPLACE INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          VALUES (41, 'ATT-OTHER', 'reserved', 900, 'GHS')`).run(), /identity already exists/);
        assert.throws(() => sqlite.prepare(`INSERT INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          VALUES (41, 'ATT-SECOND', 'reserved', 900, 'GHS')`).run(), /identity already exists/);
        assert.throws(() => sqlite.prepare(`INSERT INTO society_payment_attempts
          (public_ref, obligation_id, payer_link_id, channel, status, amount_minor, currency, initialization_state)
          VALUES ('ATT-SECOND', 41, 8, 'gateway', 'created', 900, 'GHS', 'prepared')`).run(), /Gateway attempts are disabled/);

        assert.throws(() => sqlite.prepare(`INSERT INTO society_payment_records
          (id, channel, payment_attempt_id, confirmation_source, status)
          VALUES (10, 'gateway', 1, 'provider_reconciled', 'pending_confirmation')`).run(), /Provider-sourced payment records are disabled/);
        assert.throws(() => sqlite.prepare("UPDATE society_payment_records SET status='confirmed', confirmed_at='now' WHERE id=9").run(), /Provider-sourced confirmation is disabled/);
        assert.throws(() => sqlite.prepare('INSERT INTO society_payment_allocations (payment_id) VALUES (9)').run(), /Provider-sourced allocation is disabled/);

        // The migration's no-op recovery path leaves an extant reservation untouched.
        sqlite.prepare(`INSERT INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          SELECT a.obligation_id, a.public_ref, 'reserved', a.amount_minor, a.currency
          FROM society_payment_attempts a
          WHERE a.id=1 AND NOT EXISTS (SELECT 1 FROM society_payment_obligation_reservations r
            WHERE r.obligation_id=a.obligation_id OR r.attempt_public_ref=a.public_ref)`).run();
        assert.deepEqual({ ...sqlite.prepare('SELECT obligation_id, attempt_public_ref, state FROM society_payment_obligation_reservations').get() },
          { obligation_id: 41, attempt_public_ref: 'ATT-PROTECTED', state: 'reserved' });
        assert.equal(Number(sqlite.prepare('PRAGMA recursive_triggers').get().recursive_triggers), recursive);
      } finally { sqlite.close(); }
    }
  });

  await check('trigger readiness uses exact SQL text rather than whitespace normalization', () => {
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec(`CREATE TABLE probe_rows (id INTEGER PRIMARY KEY, value INTEGER); INSERT INTO probe_rows VALUES (1,0),(2,0),(3,0);`);
      const expected = `CREATE TRIGGER IF NOT EXISTS trg_probe_comment_collision AFTER INSERT ON probe_rows BEGIN
        UPDATE probe_rows SET value=value+1 WHERE id=1; -- comment boundary
        UPDATE probe_rows SET value=value+1 WHERE id=2;
      END`;
      const altered = `CREATE TRIGGER trg_probe_comment_collision AFTER INSERT ON probe_rows BEGIN
        UPDATE probe_rows SET value=value+1 WHERE id=1; -- comment boundary UPDATE probe_rows SET value=value+1 WHERE id=2;
      END`;
      assert.notEqual(paymentTriggers.normalizeSqliteTriggerDefinition(expected),
        paymentTriggers.normalizeSqliteTriggerDefinition(altered), 'comment/newline semantic collision is not normalized away');
      sqlite.exec(expected);
      const stored = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_probe_comment_collision'").get().sql;
      assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(stored), paymentTriggers.normalizeSqliteTriggerDefinition(expected),
        'canonical installed trigger matches exact expected definition apart from SQLite IF NOT EXISTS storage syntax');
      sqlite.prepare('INSERT INTO probe_rows (id,value) VALUES (4,0)').run();
      assert.equal(Number(sqlite.prepare('SELECT value FROM probe_rows WHERE id=1').get().value), 1);
      assert.equal(Number(sqlite.prepare('SELECT value FROM probe_rows WHERE id=2').get().value), 1);
    } finally { sqlite.close(); }
  });

  await check('legacy obligation migration marks uncertain destinations unavailable instead of guessing', async () => {
    const legacyDb = new D1Shim();
    const oldObligations = paymentSchema.SOCIETY_PAYMENT_SCHEMA.replace(
      /  destination_snapshot_json TEXT NOT NULL DEFAULT '[^']+' CHECK \(json_valid\(destination_snapshot_json\)\),\n/,
      '',
    );
    assert.notEqual(oldObligations, paymentSchema.SOCIETY_PAYMENT_SCHEMA);
    const legacyStatements = oldObligations.split(';').map((item) => item.trim()).filter(Boolean);
    const isIndex = (statement) => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement);
    for (const statement of legacyStatements.filter((item) => !isIndex(item))) legacyDb.sqlite.exec(statement);
    legacyDb.sqlite.exec('PRAGMA foreign_keys = OFF');
    legacyDb.sqlite.prepare(`INSERT INTO society_payment_obligations
      (public_ref, request_id, scope_id, amount_minor, currency, created_at)
      VALUES ('PRE-MIGRATION-HISTORY', 1, 1, 100, 'GHS', 'malformed legacy timestamp')`).run();
    const historyBeforeMigration = legacyDb.sqlite.prepare(`SELECT public_ref, request_id, scope_id, amount_minor, currency, created_at
      FROM society_payment_obligations WHERE public_ref='PRE-MIGRATION-HISTORY'`).get();
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacyDb), true);
    for (const statement of legacyStatements.filter(isIndex)) legacyDb.sqlite.exec(statement);
    legacyDb.sqlite.exec('PRAGMA foreign_keys = OFF');
    legacyDb.sqlite.prepare(`INSERT INTO society_payment_obligations (public_ref, request_id, scope_id, amount_minor, currency)
      VALUES ('LEGACY-OBL', 1, 1, 100, 'GHS')`).run();
    const migrated = legacyDb.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE public_ref = ?').get('LEGACY-OBL');
    const snapshot = JSON.parse(migrated.destination_snapshot_json);
    assert.equal(snapshot.status, 'legacy_unavailable');
    assert.deepEqual(snapshot.destinations, []);
    assert.equal(snapshot.requiresPhantomReview, true);
    const preservedHistory = legacyDb.sqlite.prepare(`SELECT public_ref, request_id, scope_id, amount_minor, currency, created_at, destination_snapshot_json
      FROM society_payment_obligations WHERE public_ref='PRE-MIGRATION-HISTORY'`).get();
    for (const key of ['public_ref', 'request_id', 'scope_id', 'amount_minor', 'currency', 'created_at']) {
      assert.equal(preservedHistory[key], historyBeforeMigration[key], `migration preserves historical ${key}`);
    }
    const preservedSnapshot = JSON.parse(preservedHistory.destination_snapshot_json);
    assert.equal(preservedSnapshot.status, 'legacy_unavailable');
    assert.deepEqual(preservedSnapshot.destinations, []);
    assert.equal(preservedSnapshot.requiresPhantomReview, true);
    legacyDb.close();
  });

  await check('Milestone 3C reference columns migrate legacy participant and assignment rows without rewriting identity', async () => {
    const legacyDb = new D1Shim();
    let legacySchema = paymentSchema.SOCIETY_PAYMENT_SCHEMA
      .replace(/  registration_ref TEXT NOT NULL UNIQUE,\n/, '')
      .replace(/  assignment_ref TEXT NOT NULL UNIQUE,\n/, '')
      .replace(/  revocation_reason TEXT,\n/, '');
    const statements = legacySchema.split(';').map((item) => item.trim()).filter(Boolean);
    const isIndex = (statement) => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement);
    for (const statement of statements.filter((item) => !isIndex(item))) legacyDb.sqlite.exec(statement);
    legacyDb.sqlite.exec('PRAGMA foreign_keys = OFF');
    legacyDb.sqlite.prepare(`INSERT INTO society_payment_scope_participants
      (id, scope_entity_id, participant_kind, member_profile_id, status, registration_basis, added_by_profile_id)
      VALUES (901, 1, 'member', 2, 'active', 'Legacy approved registration', 1)`).run();
    legacyDb.sqlite.prepare(`INSERT INTO society_scope_receiving_accounts
      (id, scope_id, receiving_account_id, status, assigned_by_profile_id, assigned_at)
      VALUES (902, 1, 1, 'active', 1, '2026-01-01 00:00:00')`).run();
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacyDb), true);
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacyDb), true);
    for (const statement of statements.filter(isIndex)) legacyDb.sqlite.exec(statement);
    const participant = legacyDb.sqlite.prepare('SELECT registration_ref FROM society_payment_scope_participants WHERE id=901').get();
    const assignment = legacyDb.sqlite.prepare('SELECT assignment_ref, assigned_at, revocation_reason FROM society_scope_receiving_accounts WHERE id=902').get();
    assert.equal(participant.registration_ref, null);
    assert.equal(assignment.assignment_ref, null);
    assert.equal(assignment.revocation_reason, null);
    assert.equal(assignment.assigned_at, '2026-01-01 00:00:00');
    assert.ok(legacyDb.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sp_scope_account_assignment_ref'").get());
    assert.ok(legacyDb.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sp_event_participant_registration_ref'").get());
    legacyDb.close();
  });

  // Money and domain invariants.
  await check('valid currency is explicit and uppercase', () => assert.equal(domain.assertCurrency('GHS'), 'GHS'));
  for (const bad of ['', 'ghs', 'USD1', ' GHS ', null]) {
    await check(`reject invalid currency ${JSON.stringify(bad)}`, () => assert.throws(() => domain.assertCurrency(bad), domain.PaymentDomainError));
  }
  await check('minor units require safe positive integers', () => assert.equal(domain.assertMinorAmount(1), 1));
  for (const bad of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1, '5']) {
    await check(`reject invalid minor amount ${String(bad)}`, () => assert.throws(() => domain.assertMinorAmount(bad), domain.PaymentDomainError));
  }
  await check('safe addition rejects overflow', () => assert.throws(() => domain.addMinor(Number.MAX_SAFE_INTEGER, 1), domain.PaymentDomainError));
  await check('partial balance is derived from confirmed allocations', () => assert.deepEqual(
    domain.deriveObligationPosition(1000, [200, 300]),
    { obligationMinor: 1000, confirmedMinor: 500, outstandingMinor: 500, position: 'partially_paid' },
  ));
  await check('pending submissions are outside the balance function contract', () => assert.equal(domain.deriveObligationPosition(1000, []).outstandingMinor, 1000));
  await check('over-allocation is surfaced without inventing a remedy', () => assert.equal(domain.deriveObligationPosition(1000, [1100]).position, 'overallocated'));
  await check('same-currency sums are permitted', () => assert.equal(domain.assertSameCurrency('GHS', 'GHS'), 'GHS'));
  await check('cross-currency arithmetic is rejected', () => assert.throws(() => domain.assertSameCurrency('GHS', 'USD'), /different currencies/));
  const verifiedQuote = { amountMinor: 35, source: 'merchant-verified-schedule', version: 'v7', quotedAt: '2026-12-16T00:00:00.000Z', verified: true };
  await check('payer-paid fee disclosure exposes base, fee, and total', () => assert.deepEqual(
    domain.buildFeeDisclosure(1000, 'GHS', 'payer_pays', verifiedQuote).payerTotal,
    { amountMinor: 1035, currency: 'GHS' },
  ));
  await check('Society-absorbed fee does not add to payer total', () => assert.equal(
    domain.buildFeeDisclosure(1000, 'GHS', 'society_absorbs', verifiedQuote).payerTotal.amountMinor, 1000,
  ));
  await check('unverified fee quote fails closed', () => assert.throws(() => domain.buildFeeDisclosure(1000, 'GHS', 'payer_pays', { ...verifiedQuote, verified: false }), /verified fee quote/));
  await check('unsafe fee total overflow is rejected', () => assert.throws(() => domain.buildFeeDisclosure(Number.MAX_SAFE_INTEGER, 'GHS', 'payer_pays', verifiedQuote), /safe integer/));
  await check('group scope requires only canonical group id from caller', () => domain.assertValidScopeDescriptor({ kind: 'group', groupId: 1000 }));
  await check('activity-associated group requires all relationship ids', () => assert.throws(() => domain.assertValidScopeDescriptor({ kind: 'activity_group', groupId: 1000 }), /owner fields/));
  await check('member payer identity is tagged by current profile id', () => assert.deepEqual(domain.payerIdentity({ kind: 'member', memberProfileId: 2 }), { kind: 'member', id: 2 }));
  await check('student payer identity is tagged by current CGM student id', () => assert.deepEqual(domain.payerIdentity({ kind: 'cgm_student', studentId: 33 }), { kind: 'cgm_student', id: 33 }));
  await check('payer identity rejects dual or missing ids', () => assert.throws(() => domain.payerIdentity({ kind: 'member', memberProfileId: 2, studentId: 33 }), /exactly one/));
  await check('verifier cannot review own submission', () => assert.equal(domain.canReviewDirectSubmission({
    reviewer: { kind: 'member', memberProfileId: 2 }, payer: { kind: 'member', memberProfileId: 2 },
    reviewerIsActive: true, reviewerIsPhantom: true, hasScopeReviewPermission: true, submissionStatus: 'pending_review',
  }), false));
  await check('authorized verifier can review another payer', () => assert.equal(domain.canReviewDirectSubmission({
    reviewer: { kind: 'member', memberProfileId: 3 }, payer: { kind: 'cgm_student', studentId: 33 },
    reviewerIsActive: true, reviewerIsPhantom: false, hasScopeReviewPermission: true, submissionStatus: 'pending_review',
  }), true));
  await check('student cannot act as a verifier by itself', () => assert.equal(domain.canReviewDirectSubmission({
    reviewer: { kind: 'cgm_student', studentId: 44 }, payer: { kind: 'cgm_student', studentId: 33 },
    reviewerIsActive: true, reviewerIsPhantom: false, hasScopeReviewPermission: true, submissionStatus: 'pending_review',
  }), false));
  await check('only PHANTOM may approve pending refund', () => assert.equal(domain.canApproveRefund({
    approver: { kind: 'member', memberProfileId: 1 }, approverIsActive: true,
    approverIsPhantom: true, refundStatus: 'pending_phantom_approval',
  }), true));
  await check('class administrator cannot approve a refund', () => assert.equal(domain.canApproveRefund({
    approver: { kind: 'member', memberProfileId: 2 }, approverIsActive: true,
    approverIsPhantom: false, refundStatus: 'pending_phantom_approval',
  }), false));
  await check('direct verification transition starts pending only', () => {
    assert.equal(domain.isLegalDirectSubmissionTransition('pending_review', 'verified'), true);
    assert.equal(domain.isLegalDirectSubmissionTransition('verified', 'pending_review'), false);
  });
  await check('refund approval requires PHANTOM transition authority', () => {
    assert.equal(domain.isLegalRefundTransition('pending_phantom_approval', 'approved_pending_execution', true), true);
    assert.equal(domain.isLegalRefundTransition('pending_phantom_approval', 'approved_pending_execution', false), false);
  });

  const testBindingEnv = {
    SOCIETY_PAYMENT_TEST_SECRET_BINDINGS: JSON.stringify({ 'test-ref-a': 'fake-test-secret-a' }),
    SOCIETY_PAYMENT_LIVE_SECRET_BINDINGS: JSON.stringify({ 'live-ref-a': 'fake-live-secret-a' }),
  };
  await check('secret binding resolver isolates test and live references', () => {
    assert.equal(secretBindings.resolveProviderSecretBinding(testBindingEnv, { mode: 'test', secretBindingRef: 'test-ref-a' }).secret, 'fake-test-secret-a');
    assert.equal(secretBindings.resolveProviderSecretBinding(testBindingEnv, { mode: 'live', secretBindingRef: 'live-ref-a' }).secret, 'fake-live-secret-a');
    assert.throws(() => secretBindings.resolveProviderSecretBinding(testBindingEnv, { mode: 'live', secretBindingRef: 'test-ref-a' }), /not configured for live mode/);
    assert.throws(() => secretBindings.resolveProviderSecretBinding(testBindingEnv, { mode: 'test', expectedMode: 'live', secretBindingRef: 'test-ref-a' }), /does not match/);
    assert.throws(() => secretBindings.resolveProviderSecretBinding(testBindingEnv, { mode: 'test', secretBindingRef: 'unlisted-ref' }), /not configured for test mode/);
  });
  await check('central provider policy denies every provider operation and rejects live-capable adapters', async () => {
    for (const operation of ['initialize','verify','webhook','reconcile','refund_request','refund_approve','refund_execute','refund_verify','background','initialization_lookup']) {
      assert.throws(() => providerPolicy.assertProviderOperationAllowed('live', operation), /blocked until an isolated settlement authority/);
      assert.throws(() => providerPolicy.assertProviderOperationAllowed('test', operation), /blocked until an isolated settlement authority/);
    }
    const arbitraryAdapter = { providerKey: 'mock', supportedModes: ['test'], initialize() { throw new Error('network call'); }, verifyTransaction() {},
      verifyWebhook() {}, parseWebhook() {}, initiateRefund() {}, verifyRefund() {}, reconcile() {} };
    assert.throws(() => new provider.SocietyPaymentProviderRegistry(Symbol.for('forged'), arbitraryAdapter), /private synthetic-test factory/);
    assert.throws(() => new provider.SocietyPaymentProviderRegistry(arbitraryAdapter), /private synthetic-test factory/);
    const controlledMock = provider.createSyntheticTestProvider();
    let networkCalls = 0;
    assert.throws(() => { controlledMock.adapter.initialize = () => { networkCalls += 1; throw new Error('network-capable override ran'); }; },
      /proxy|trap|set/i, 'registered implementation methods cannot be replaced through the exposed adapter');
    assert.equal(controlledMock.invoke, undefined, 'raw mock dispatch is not exposed by the synthetic factory');
    const directMockFactory = mockProvider.createMockSocietyPaymentProvider();
    assert.throws(() => { directMockFactory.initialize = () => { networkCalls += 1; }; }, /proxy|trap|set/i,
      'the exported low-level mock factory cannot expose replaceable provider dispatch');
    await assert.rejects(directMockFactory.initialize({ mode: 'live' }, { mode: 'live' }), /blocked until an isolated settlement authority/,
      'direct low-level factory dispatch is blocked while gateway authority is absent');
    assert.equal(provider.isTrustedSocietyPaymentProviderRegistry(controlledMock.registry), true);
    assert.equal(provider.isTrustedSocietyPaymentProviderRegistry({ get: () => arbitraryAdapter }), false,
      'workflow boundaries reject duck-typed arbitrary registries');
    assert.equal(provider.isTrustedSocietyPaymentProviderRegistry(new Proxy(controlledMock.registry, {})), false,
      'workflow boundaries reject proxies that can intercept registry lookup');
    assert.throws(() => { controlledMock.registry.get = () => arbitraryAdapter; }, /read only|proxy|trap|assign/i,
      'registry lookup cannot be replaced on an exposed registry instance');
    const registry = controlledMock.registry;
    assert.doesNotThrow(() => registry.get('mock'));
    assert.throws(() => registry.get('mock').initialize({ mode: 'live' }, { mode: 'live' }), /blocked until an isolated settlement authority/);
    assert.throws(() => registry.get('mock').initialize({ mode: 'test' }, { mode: 'test' }),
      /blocked until an isolated settlement authority/, 'captured synthetic implementation is not a settlement authorization');
    assert.equal(networkCalls, 0, 'post-registration instance override cannot replace the captured synthetic implementation');
    assert.throws(() => new provider.SocietyPaymentProviderRegistry(Symbol.for('coderx.society-payments.local-mock-adapter.v1'), arbitraryAdapter), /private synthetic-test factory/);
    const mockSource = readFileSync(path.join(ROOT, 'functions/lib/society-payments/mock-provider.ts'), 'utf8');
    assert.doesNotMatch(mockSource, /\b(fetch|XMLHttpRequest|WebSocket)\s*\(/, 'synthetic provider contains no network client calls');
    assert.equal(new provider.SocietyPaymentProviderRegistry().get('paystack'), null, 'no real provider adapter is registered');
  });
  await check('credential binding pins an exact immutable version and refuses revoked or substituted versions', () => {
    const envWithVersions = { SOCIETY_PAYMENT_TEST_SECRET_BINDINGS: JSON.stringify({
      'versioned-ref': { activeVersion: 'v2', versions: {
        v1: { secret: 'synthetic-v1-secret', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
        v2: { secret: 'synthetic-v2-secret', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
      } },
    }) };
    const pinnedV1 = secretBindings.resolveProviderSecretBinding(envWithVersions, { mode: 'test', secretBindingRef: 'versioned-ref', bindingVersion: 'v1', expectedProviderKey: 'mock', expectedAccountIdentity: 'synthetic-account-a', purpose: 'api' });
    assert.equal(pinnedV1.bindingVersion, 'v1');
    assert.equal(pinnedV1.secret, 'synthetic-v1-secret');
    const rotated = { SOCIETY_PAYMENT_TEST_SECRET_BINDINGS: JSON.stringify({
      'versioned-ref': { activeVersion: 'v2', versions: {
        v1: { secret: 'synthetic-v1-secret', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
        v2: { secret: 'synthetic-v2-secret', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
      } },
    }) };
    assert.equal(secretBindings.resolveProviderSecretBinding(rotated, { mode: 'test', secretBindingRef: 'versioned-ref', bindingVersion: pinnedV1.bindingVersion }).secret, pinnedV1.secret);
    const revoked = { SOCIETY_PAYMENT_TEST_SECRET_BINDINGS: JSON.stringify({
      'versioned-ref': { activeVersion: 'v2', versions: {
        v1: { secret: 'synthetic-v1-secret', status: 'revoked', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
        v2: { secret: 'synthetic-v2-secret', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic-account-a', purpose: 'api' },
      } },
    }) };
    assert.throws(() => secretBindings.resolveProviderSecretBinding(revoked, { mode: 'test', secretBindingRef: 'versioned-ref', bindingVersion: 'v1' }), /unavailable or revoked/);
    assert.throws(() => secretBindings.resolveProviderSecretBinding(rotated, { mode: 'test', secretBindingRef: 'versioned-ref', bindingVersion: 'v1', expectedAccountIdentity: 'different-account' }), /does not match the pinned merchant account/);
  });
  await check('synthetic webhook signatures never enable provider verification', async () => {
    const body = new TextEncoder().encode('{"eventId":"evt-1","eventType":"transaction.succeeded"}');
    const signature = await mockProvider.signMockProviderWebhook(body, 'fake-test-secret-a');
    assert.ok(signature.startsWith('hmac-sha256='), 'the fixture may construct synthetic bytes but cannot grant authority');
    const fake = provider.createSyntheticTestProvider().adapter;
    const context = { profileId: 1, profileRef: 'MP-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', providerKey: 'mock', mode: 'test', configId: 1, configVersion: 1, applicationIdentity: 'test-app', secretBindingRef: 'test-ref-a' };
    const credentials = { mode: 'test', secretBindingRef: 'test-ref-a', secret: 'fake-test-secret-a' };
    assert.throws(() => fake.verifyWebhook(body, signature, context, credentials), /blocked until an isolated settlement authority/);
    assert.throws(() => fake.verifyWebhook(new TextEncoder().encode(`${new TextDecoder().decode(body)} `), signature, context, credentials), /blocked until an isolated settlement authority/);
  });
  await check('additive payment migration upgrades legacy attempt and ledger tables idempotently', async () => {
    const legacy = new D1Shim();
    for (const table of new Set(paymentSchema.SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS.map((entry) => entry.table))) {
      legacy.sqlite.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`);
    }
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacy), true);
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacy), true);
    for (const table of ['society_payment_attempts', 'society_payment_records', 'society_payment_refunds', 'society_payment_webhook_events', 'society_payment_reconciliations']) {
      const columns = new Set(legacy.sqlite.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
      assert.equal(columns.has('merchant_profile_id'), true, `${table} profile association was migrated`);
      assert.equal(columns.has('secret_binding_version_snapshot'), true, `${table} credential version snapshot was migrated`);
      assert.equal(columns.has('provider_account_identity_snapshot'), true, `${table} account identity snapshot was migrated`);
      if (table === 'society_payment_attempts') {
        assert.equal(columns.has('recovery_claim_token'), true, 'recovery claim token was migrated');
        assert.equal(columns.has('recovery_claim_expires_at'), true, 'recovery lease expiry was migrated');
        assert.equal(columns.has('initialization_recovery_code'), true, 'recovery outcome code was migrated');
      }
    }
    const configColumns = new Set(legacy.sqlite.prepare('PRAGMA table_info(society_payment_profile_configs)').all().map((row) => row.name));
    assert.equal(configColumns.has('secret_binding_version'), true, 'profile config pins a credential version');
    legacy.close();
  });
  await check('legacy initialization backfill preserves known provider attempts and blocks unresolved ones', async () => {
    const legacy = new D1Shim();
    for (const table of new Set(paymentSchema.SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS.map((entry) => entry.table))) {
      if (table === 'society_payment_attempts') {
        legacy.sqlite.exec(`CREATE TABLE society_payment_attempts (
          id INTEGER PRIMARY KEY, obligation_id INTEGER NOT NULL, public_ref TEXT NOT NULL,
          status TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, provider_transaction_ref TEXT
        )`);
      } else if (table === 'society_payment_obligation_reservations') {
        legacy.sqlite.exec(`CREATE TABLE society_payment_obligation_reservations (
          obligation_id INTEGER PRIMARY KEY, attempt_public_ref TEXT NOT NULL, state TEXT NOT NULL,
          amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`);
      } else legacy.sqlite.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`);
    }
    legacy.sqlite.exec(`INSERT INTO society_payment_attempts VALUES
      (1, 101, 'ATT-KNOWN-PENDING-0001', 'pending', 100, 'GHS', 'MOCK-TXN-1'),
      (2, 102, 'ATT-PENDING-NO-REF-0001', 'pending', 100, 'GHS', NULL),
      (3, 103, 'ATT-CREATED-UNKNOWN-0001', 'created', 100, 'GHS', NULL),
      (4, 104, 'ATT-HISTORICAL-PAID-0001', 'reconciled', 100, 'GHS', 'MOCK-TXN-4')`);
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacy), true);
    const states = new Map(legacy.sqlite.prepare('SELECT id, initialization_state FROM society_payment_attempts').all().map((row) => [row.id, row.initialization_state]));
    assert.equal(states.get(1), 'pending_provider');
    assert.equal(states.get(2), 'outcome_unknown');
    assert.equal(states.get(3), 'outcome_unknown');
    assert.equal(states.get(4), 'verified');
    const reservations = new Map(legacy.sqlite.prepare('SELECT obligation_id, state FROM society_payment_obligation_reservations').all().map((row) => [row.obligation_id, row.state]));
    assert.equal(reservations.get(101), 'reserved');
    assert.equal(reservations.get(102), 'blocked_unknown');
    assert.equal(reservations.get(103), 'blocked_unknown');
    assert.equal(reservations.get(104), 'reserved');
    const reservationsBeforeReplay = legacy.sqlite.prepare(`SELECT obligation_id, attempt_public_ref, state, amount_minor, currency
      FROM society_payment_obligation_reservations ORDER BY obligation_id`).all().map((row) => ({ ...row }));
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(legacy), true);
    assert.deepEqual(legacy.sqlite.prepare(`SELECT obligation_id, attempt_public_ref, state, amount_minor, currency
      FROM society_payment_obligation_reservations ORDER BY obligation_id`).all().map((row) => ({ ...row })), reservationsBeforeReplay,
    'migration replay recovers legitimate reservations without replacing or detaching them');
    assert.equal(Number(legacy.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_obligation_reservations').get().count), 4,
      'migration replay does not duplicate reservations');
    legacy.close();
  });
  await check('version 8 additive migrations fail closed on partial failure and safely retry', async () => {
    const partial = new D1Shim();
    for (const table of new Set(paymentSchema.SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS.map((entry) => entry.table))) {
      partial.sqlite.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`);
    }
    const failedMigration = paymentSchema.SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS.find((entry) => entry.table === 'society_payment_obligations');
    const prepare = partial.prepare.bind(partial);
    let failOnce = true;
    const retryableDb = {
      prepare(sql) {
        if (sql === failedMigration.sql && failOnce) {
          return { async run() { failOnce = false; throw new Error('injected v8 ALTER failure'); } };
        }
        return prepare(sql);
      },
    };
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(retryableDb), false);
    const obligationColumnsAfterPartial = new Set(partial.sqlite.prepare('PRAGMA table_info(society_payment_obligations)').all().map((row) => row.name));
    assert.equal(obligationColumnsAfterPartial.has('destination_snapshot_json'), false, 'failed additive column remains absent');
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(partial), true, 'retry completes remaining migration');
    assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(partial), true, 'completed retry is idempotent');
    const obligationColumnsAfterRetry = new Set(partial.sqlite.prepare('PRAGMA table_info(society_payment_obligations)').all().map((row) => row.name));
    assert.equal(obligationColumnsAfterRetry.has('destination_snapshot_json'), true);
    partial.close();
  });

  // Full platform identity stubs plus the real CGM schema and Society payment DDL.
  const db = new D1Shim();
  db.sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT, role TEXT NOT NULL DEFAULT 'member');
    CREATE TABLE roles (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);
    CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE);
    CREATE TABLE member_profiles (
      id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE, member_record_id INTEGER UNIQUE,
      member_code TEXT NOT NULL UNIQUE, status TEXT NOT NULL, primary_role_id INTEGER,
      codename_path TEXT NOT NULL DEFAULT 'member',
      FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(member_record_id) REFERENCES members(id),
      FOREIGN KEY(primary_role_id) REFERENCES roles(id)
    );
    CREATE TABLE codenames (id INTEGER PRIMARY KEY, claimed_by_member_profile_id INTEGER, status TEXT, display_name TEXT);
    CREATE TABLE website_admins (id INTEGER PRIMARY KEY, member_profile_id INTEGER, status TEXT);
    CREATE TABLE cgm_students (
      id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, index_number TEXT NOT NULL, index_number_key TEXT NOT NULL,
      institution TEXT NOT NULL DEFAULT '', institution_key TEXT NOT NULL DEFAULT '', phone TEXT, phone_key TEXT,
      email TEXT, gender TEXT NOT NULL DEFAULT 'unknown', custom_fields_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL, passkey_suffix TEXT, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT
    );
    CREATE TABLE cgm_student_sessions (
      id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL, revoked_at TEXT, FOREIGN KEY(student_id) REFERENCES cgm_students(id)
    );
    CREATE TABLE cgm_classes (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE cgm_activities (
      id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
      UNIQUE(id, class_id), FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
    );
    CREATE TABLE cgm_groups (
      id INTEGER PRIMARY KEY, activity_id INTEGER NOT NULL, position INTEGER NOT NULL, status TEXT NOT NULL,
      UNIQUE(id, activity_id), FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
    );
    CREATE TABLE cgm_class_members (id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL, student_id INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE cgm_group_assignments (id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, activity_id INTEGER NOT NULL, student_id INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, message TEXT NOT NULL, audience_type TEXT NOT NULL,
      audience_label TEXT, created_by_member_profile_id INTEGER, created_by_user_id INTEGER, sent_at TEXT, status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE notification_recipients (
      notification_id INTEGER NOT NULL, member_profile_id INTEGER NOT NULL, status TEXT NOT NULL, delivered_at TEXT,
      PRIMARY KEY(notification_id, member_profile_id)
    );
    CREATE TABLE cgm_student_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'general',
      title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  // Match production order: create tables, apply additive migrations, then
  // create indexes and integrity triggers that depend on the new columns.
  const schemaStatements = paymentSchema.SOCIETY_PAYMENT_SCHEMA.split(';').map((item) => item.trim()).filter(Boolean);
  const isIndex = (statement) => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement);
  for (const statement of schemaStatements.filter((item) => !isIndex(item))) db.sqlite.exec(statement);
  assert.equal(await paymentSchema.applySocietyPaymentAdditiveMigrations(db), true);
  for (const statement of schemaStatements.filter(isIndex)) db.sqlite.exec(statement);
  assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), true);
  db.sqlite.prepare('INSERT OR IGNORE INTO society_payment_schema_version (id, version) VALUES (1, ?)')
    .run(paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION);
  db.sqlite.prepare("INSERT INTO roles (id, code) VALUES (1, 'phantom'), (2, 'member')").run();

  for (const [id, role, code] of [[1, 'phantom', 'phantom'], [2, 'member', 'member'], [3, 'member', 'member'], [4, 'member', 'member']]) {
    db.sqlite.prepare('INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, ?)').run(id, `user${id}@example.test`, `User ${id}`, role);
    db.sqlite.prepare('INSERT INTO members (id, name, email) VALUES (?, ?, ?)').run(id, `User ${id}`, `user${id}@example.test`);
    db.sqlite.prepare('INSERT INTO member_profiles (id, user_id, member_record_id, member_code, status, primary_role_id) VALUES (?, ?, ?, ?, \'active\', ?)')
      .run(id, id, id, `CRX-${id}`, id === 1 ? 1 : 2);
  }

  const phantom = { kind: 'member', memberProfileId: 1, userId: 1, displayName: 'PHANTOM', isPhantom: true, active: true };
  const admin = { kind: 'member', memberProfileId: 2, userId: 2, displayName: 'Admin 2', isPhantom: false, active: true };
  const otherAdmin = { kind: 'member', memberProfileId: 3, userId: 3, displayName: 'Admin 3', isPhantom: false, active: true };
  const student = { kind: 'cgm_student', studentId: 33, displayName: 'Student 33', isPhantom: false, active: true };

  await service.assertSocietyPaymentSchemaReady(db);
  await check('fresh schema includes durable obligation reservation and initialization recovery state', async () => {
    const tables = new Set(db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
    assert.equal(tables.has('society_payment_obligation_reservations'), true);
    const attemptColumns = new Set(db.sqlite.prepare('PRAGMA table_info(society_payment_attempts)').all().map((row) => row.name));
    assert.equal(attemptColumns.has('initialization_state'), true);
    assert.equal(attemptColumns.has('recovery_claim_token'), true);
    assert.equal(attemptColumns.has('recovery_claim_expires_at'), true);
    assert.equal(attemptColumns.has('initialization_recovery_code'), true);
    const reservationIndexes = new Set(db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((row) => row.name));
    assert.equal(reservationIndexes.has('idx_sp_reservation_state'), true);
  });
  await check('fresh production installation creates the exact guarded trigger and passes readiness', async () => {
    const installed = db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?")
      .get(paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME);
    assert.ok(installed?.sql);
    const normalizedExpected = paymentTriggers.normalizeSqliteTriggerDefinition(paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL);
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(installed.sql), normalizedExpected);
    const alteredLiteral = paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL.replace(
      'unauthorized, unsupported, or not grounded', 'unauthorized,  unsupported, or not grounded',
    );
    assert.notEqual(paymentTriggers.normalizeSqliteTriggerDefinition(alteredLiteral), normalizedExpected,
      'definition comparison preserves meaningful whitespace inside SQL string literals');
    assert.notEqual(paymentTriggers.normalizeSqliteTriggerDefinition("CREATE TRIGGER broken BEFORE INSERT ON t BEGIN SELECT 'unterminated; END"), normalizedExpected,
      'malformed trigger text cannot equal the canonical definition');
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='trigger' AND name=?")
      .get(paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME).count, 1);
    await service.assertSocietyPaymentSchemaReady(db);
  });
  await check('schema readiness rejects absent tables and triggers', async () => {
    const partial = new D1Shim();
    partial.sqlite.exec('CREATE TABLE society_payment_schema_version (id INTEGER PRIMARY KEY, version INTEGER)');
    await assert.rejects(service.assertSocietyPaymentSchemaReady(partial), service.PaymentSchemaNotReadyError);
    partial.close();
  });
  await check('canonical SQLite UTC timestamp validator rejects malformed and impossible values in JS and SQL', () => {
    const valid = ['2024-02-29 23:59:59', '2026-12-16 00:00:00', '2000-02-29 12:34:56'];
    const invalid = [
      '2023-02-29 12:00:00', '2024-02-30 12:00:00', '2024-04-31 12:00:00',
      '2024-00-10 12:00:00', '2024-13-10 12:00:00', '2024-01-00 12:00:00',
      '2024-01-32 12:00:00', '2024-01-01 24:00:00', '2024-01-01 23:60:00',
      '2024-01-01 23:59:60', '0000-01-01 00:00:00', '2024-01-01T00:00:00Z',
      '2024-01-01 00:00:00Z', '2024-01-01 00:00:00+00:00', '2024-01-01 00:00',
      'not-a-timestamp', '', null, undefined,
    ];
    const sql = db.sqlite.prepare(`SELECT CASE WHEN ${timestamps.canonicalSqliteUtcTimestampSql('?1')} THEN 1 ELSE 0 END AS valid`);
    for (const value of valid) {
      assert.equal(timestamps.isCanonicalSqliteUtcTimestamp(value), true, String(value));
      assert.equal(Number(sql.get(value).valid), 1, String(value));
    }
    for (const value of invalid) {
      assert.equal(timestamps.isCanonicalSqliteUtcTimestamp(value), false, String(value));
      assert.equal(Number(sql.get(value ?? null).valid), 0, String(value));
    }
  });
  await check('version 8 eligibility/timestamp/audit triggers are required and trigger installation is idempotent', async () => {
    for (const name of ['trg_sp_obligation_payer_event_service_eligibility', 'trg_sp_legacy_resolution_audit_and_snapshot']) {
      db.sqlite.exec(`DROP TRIGGER ${name}`);
      await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError);
      const sql = paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((statement) => statement.includes(`CREATE TRIGGER IF NOT EXISTS ${name}`));
      db.sqlite.exec(sql);
    }
    for (const trigger of paymentTriggers.SOCIETY_PAYMENT_TRIGGERS) db.sqlite.exec(trigger);
    await service.assertSocietyPaymentSchemaReady(db);
    db.sqlite.exec('DROP INDEX idx_sp_legacy_resolution_audit_once');
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError);
    db.sqlite.exec(`CREATE UNIQUE INDEX idx_sp_legacy_resolution_audit_once
      ON society_payment_audit(action, record_id) WHERE record_type='payment_legacy_destination_resolution'`);
    await service.assertSocietyPaymentSchemaReady(db);
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=? WHERE id=1').run(7);
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError);
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=? WHERE id=1').run(paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION);
    await service.assertSocietyPaymentSchemaReady(db);
  });

  // Existing session adapters are invoked for identity resolution.
  const secret = 'test-only-session-secret';
  const phantomToken = await auth.signToken({ sub: '1', email: 'user1@example.test', role: 'member' }, secret);
  const memberContext = {
    env: { DB: db, JWT_SECRET: secret },
    req: { header: (name) => name === 'Authorization' ? `Bearer ${phantomToken}` : undefined },
  };
  const resolvedMember = await service.resolvePaymentActor(memberContext);
  await check('member payer resolves profile from current database even when JWT role is stale', () => {
    assert.equal(resolvedMember.kind, 'member');
    assert.equal(resolvedMember.memberProfileId, 1);
    assert.equal(resolvedMember.isPhantom, true);
  });

  const studentToken = 'a-valid-student-session-token-long-enough';
  const tokenHash = await cgmService.studentSessionHash(studentToken);
  db.sqlite.prepare(`INSERT INTO cgm_students (id, full_name, index_number, index_number_key, institution, institution_key, status)
    VALUES (33, 'Student 33', 'IDX-33', 'idx-33', 'Example University', 'example-university', 'active')`).run();
  db.sqlite.prepare(`INSERT INTO cgm_student_sessions (student_id, token_hash, expires_at)
    VALUES (33, ?, datetime('now', '+1 day'))`).run(tokenHash);
  const studentContext = {
    env: { DB: db, JWT_SECRET: secret },
    req: { header: (name) => name === cgmService.STUDENT_SESSION_HEADER ? studentToken : undefined },
  };
  const resolvedStudent = await service.resolvePaymentActor(studentContext);
  await check('CGM student payer resolves from the existing student session', () => {
    assert.equal(resolvedStudent.kind, 'cgm_student');
    assert.equal(resolvedStudent.studentId, 33);
  });
  await check('ambiguous member and student sessions are rejected', async () => {
    const ambiguous = { env: { DB: db, JWT_SECRET: secret }, req: { header: (name) => ({
      Authorization: `Bearer ${phantomToken}`, [cgmService.STUDENT_SESSION_HEADER]: studentToken,
    })[name] } };
    assert.equal(await service.resolvePaymentActor(ambiguous), null);
  });

  // Canonical scopes and authorization remain exact-scope; titles alone grant nothing.
  db.sqlite.prepare("INSERT INTO cgm_classes (id, code, name, status) VALUES (10, 'CLS10', 'Class 10', 'active'), (20, 'CLS20', 'Class 20', 'active')").run();
  db.sqlite.prepare("INSERT INTO cgm_activities (id, class_id, name, status) VALUES (100, 10, 'Activity 100', 'published'), (200, 20, 'Activity 200', 'published')").run();
  db.sqlite.prepare("INSERT INTO cgm_groups (id, activity_id, position, status) VALUES (1000, 100, 1, 'active'), (2000, 200, 1, 'active')").run();
  const classScope = await service.ensurePaymentScope(db, phantom, { kind: 'class', classId: 10 });
  const secondClassScope = await service.ensurePaymentScope(db, phantom, { kind: 'class', classId: 20 });
  const groupScope = await service.ensurePaymentScope(db, phantom, { kind: 'group', groupId: 1000 });
  const activityGroupScope = await service.ensurePaymentScope(db, phantom, { kind: 'activity_group', groupId: 1000, activityId: 100, sourceClassId: 10 });
  const societyScope = await service.ensurePaymentScope(db, phantom, { kind: 'society' });
  const societyScopeAgain = await service.ensurePaymentScope(db, phantom, { kind: 'society' });
  const eventEntityId = await service.createPaymentScopeEntity(db, phantom, { kind: 'event', publicRef: 'EVT-TEST-001', name: 'Test event' });
  const eventScope = await service.ensurePaymentScope(db, phantom, { kind: 'event', scopeEntityId: eventEntityId });
  const eventParticipant = await service.registerPaymentScopeParticipant(db, phantom, {
    scopeEntityId: eventEntityId, kind: 'member', participantId: 2, basis: 'Organizer approved registration list',
  });
  await check('canonical Society scope is singleton/idempotent', () => assert.equal(societyScope, societyScopeAgain));
  await check('event participants are exact-owner registrations created by PHANTOM with recorded basis', () => {
    const registration = db.sqlite.prepare('SELECT scope_entity_id, participant_kind, member_profile_id, registration_basis FROM society_payment_scope_participants WHERE id = ?').get(eventParticipant.id);
    assert.deepEqual({ ...registration }, { scope_entity_id: eventEntityId, participant_kind: 'member', member_profile_id: 2, registration_basis: 'Organizer approved registration list' });
  });
  await check('direct SQL participant registration and deactivation create central audit rows', () => {
    db.sqlite.prepare(`INSERT INTO society_payment_scope_participants
      (registration_ref, scope_entity_id, participant_kind, member_profile_id, registration_basis, added_by_profile_id)
      VALUES ('SPR-RAW-AUDIT-TEST', ?, 'member', 3, 'Raw SQL audit fixture basis', 1)`).run(eventEntityId);
    const row = db.sqlite.prepare("SELECT id FROM society_payment_scope_participants WHERE registration_ref='SPR-RAW-AUDIT-TEST'").get();
    assert.ok(db.sqlite.prepare("SELECT id FROM society_payment_audit WHERE action='payment.scope_participant.registered' AND record_id='SPR-RAW-AUDIT-TEST'").get());
    db.sqlite.prepare(`UPDATE society_payment_scope_participants SET status='inactive', removed_by_profile_id=1,
      removed_at=CURRENT_TIMESTAMP, removal_reason='Raw SQL audit fixture removal' WHERE id=?`).run(row.id);
    assert.ok(db.sqlite.prepare("SELECT id FROM society_payment_audit WHERE action='payment.scope_participant.deactivated' AND record_id='SPR-RAW-AUDIT-TEST'").get());
  });
  await check('delegated administrator cannot register event participants', () => assert.rejects(
    service.registerPaymentScopeParticipant(db, admin, { scopeEntityId: eventEntityId, kind: 'member', participantId: 3, basis: 'No delegated registration authority' }), /PHANTOM/));
  await check('participant registration cannot be backdated outside database time', () => {
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_scope_participants
      (registration_ref, scope_entity_id, participant_kind, member_profile_id, registration_basis, added_by_profile_id, added_at)
      VALUES ('SPR-BACKDATED-TEST', ?, 'member', 3, 'Approved historical list', 1, datetime('now','-1 day'))`).run(eventEntityId), /current|PHANTOM/);
  });
  await check('participant identity and registration basis are immutable, including during deactivation', () => {
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_scope_participants SET registration_basis='rewritten basis' WHERE id=?").run(eventParticipant.id), /historical|PHANTOM/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_scope_participants SET registration_ref='SPR-REWRITTEN-REF' WHERE id=?").run(eventParticipant.id), /historical|PHANTOM/);
    assert.throws(() => db.sqlite.prepare('UPDATE society_payment_scope_participants SET scope_entity_id=? WHERE id=?').run(secondClassScope, eventParticipant.id), /historical|PHANTOM/);
    assert.throws(() => db.sqlite.prepare(`UPDATE society_payment_scope_participants SET status='inactive', removed_by_profile_id=1,
      removed_at='2000-01-01 00:00:00', removal_reason='valid removal' WHERE id=?`).run(eventParticipant.id), /historical|PHANTOM/);
    assert.throws(() => db.sqlite.prepare(`UPDATE society_payment_scope_participants SET status='inactive', removed_by_profile_id=1,
      removed_at=CURRENT_TIMESTAMP, removal_reason='valid removal', registration_basis='rewritten basis' WHERE id=?`).run(eventParticipant.id), /PHANTOM may only append a deactivation/);
  });
  await check('participant registration and central audit commit or roll back together', async () => {
    const beforeAudit = db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_audit WHERE action='payment.scope_participant.registered'").get().count;
    db.failAuditAction('payment.scope_participant.registered');
    await assert.rejects(service.registerPaymentScopeParticipant(db, phantom, {
      scopeEntityId: eventEntityId, kind: 'member', participantId: 3, basis: 'Approved test registration',
    }), /injected audit insert failure/);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_scope_participants WHERE scope_entity_id=? AND member_profile_id=3 AND registration_basis='Approved test registration'").get(eventEntityId).count, 0);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_audit WHERE action='payment.scope_participant.registered'").get().count, beforeAudit);
    db.allowAuditWrites();
  });
  await check('participant deactivation and central audit commit or roll back together', async () => {
    db.failAuditAction('payment.scope_participant.deactivated');
    await assert.rejects(service.deactivatePaymentScopeParticipant(db, phantom, eventParticipant.id, 'audit rollback test'), /injected audit insert failure/);
    assert.equal(db.sqlite.prepare('SELECT status FROM society_payment_scope_participants WHERE id=?').get(eventParticipant.id).status, 'active');
    db.allowAuditWrites();
    const removed = await service.deactivatePaymentScopeParticipant(db, phantom, eventParticipant.id, 'registration withdrawn');
    assert.equal(removed, true);
    const historical = db.sqlite.prepare('SELECT status, registration_basis, member_profile_id FROM society_payment_scope_participants WHERE id=?').get(eventParticipant.id);
    assert.deepEqual({ ...historical }, { status: 'inactive', registration_basis: 'Organizer approved registration list', member_profile_id: 2 });
    assert.ok(db.sqlite.prepare("SELECT id FROM society_payment_audit WHERE action='payment.scope_participant.deactivated' AND record_id=?").get(db.sqlite.prepare('SELECT registration_ref FROM society_payment_scope_participants WHERE id=?').get(eventParticipant.id).registration_ref));
  });
  await check('participant history can only be deactivated by PHANTOM', () => assert.rejects(
    service.deactivatePaymentScopeParticipant(db, admin, eventParticipant.id, 'registration withdrawn'), /PHANTOM/));
  await check('group and activity-associated group remain distinct scopes', () => assert.notEqual(groupScope, activityGroupScope));
  await check('group scope persists parent activity and source class', () => {
    const row = db.sqlite.prepare('SELECT activity_id, source_class_id FROM society_payment_scopes WHERE id = ?').get(groupScope);
    assert.deepEqual({ ...row }, { activity_id: 100, source_class_id: 10 });
  });
  await rejects('mismatched group/activity relationship rejected', service.ensurePaymentScope(db, phantom, { kind: 'activity_group', groupId: 1000, activityId: 200, sourceClassId: 20 }), /do not match/);
  await rejects('only PHANTOM creates canonical payment scopes', service.ensurePaymentScope(db, admin, { kind: 'class', classId: 10 }), /PHANTOM/);

  for (const id of [80, 81, 82, 83, 84]) db.sqlite.prepare(`INSERT INTO society_payment_requests
    (id, public_ref, scope_id, title, currency, fee_treatment, status, version, created_by_profile_id)
    VALUES (?, ?, ?, 'Policy validation fixture', 'GHS', 'society_absorbs', 'draft', 1, 1)`)
    .run(id, `REQ-POLICY-${id}`, secondClassScope);
  await check('approved channel policy rejects malformed JSON, scalars, unknown values and duplicates', () => {
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_request_policies
      (request_id, purpose_key, approved_channels_json, eligible_payers_json) VALUES (80, 'class_fee', '{bad', '[]')`).run());
    for (const [requestId, channels] of [[80, '"gateway"'], [80, '["cash"]'], [80, '["gateway","gateway"]'], [80, '["gateway",1]']]) {
      assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_request_policies
        (request_id, purpose_key, approved_channels_json, eligible_payers_json) VALUES (?, 'class_fee', ?, '[]')`).run(requestId, channels), /supported channels/);
    }
  });
  await check('bank transfer, Mobile Money, and gateway-only channel policies are valid', () => {
    for (const [id, channels] of [[81, '["bank_transfer"]'], [82, '["mobile_money"]'], [83, '["gateway"]']]) {
      db.sqlite.prepare(`INSERT INTO society_payment_request_policies
        (request_id, purpose_key, approved_channels_json, eligible_payers_json) VALUES (?, 'class_fee', ?, '[]')`).run(id, channels);
    }
    db.sqlite.prepare(`INSERT INTO society_payment_obligations
      (id, public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      VALUES (80, 'OBL-POLICY-GATEWAY-ONLY', 83, ?, 100, 'GHS', '{"version":1,"status":"not_applicable","destinations":[]}')`).run(secondClassScope);
  });
  await check('invalid legacy policy cannot create not_applicable snapshots through direct SQL', () => {
    db.sqlite.exec('DROP TRIGGER trg_sp_payment_request_policy_initial_guard');
    db.sqlite.prepare(`INSERT INTO society_payment_request_policies
      (request_id, purpose_key, approved_channels_json, eligible_payers_json) VALUES (84, 'class_fee', '["cash"]', '[]')`).run();
    db.sqlite.exec(paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes('CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_policy_initial_guard')));
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligations
      (public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      VALUES ('OBL-POLICY-INVALID-NOT-APPLICABLE', 84, ?, 100, 'GHS', '{"version":1,"status":"not_applicable","destinations":[]}')`).run(secondClassScope), /valid approved encrypted destinations/);
  });

  const grant = await service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.request.create', reason: 'explicit financial grant' });
  await check('explicit request permission grants to member', () => assert.equal(grant.created, true));
  await service.authorizePaymentScope(db, admin, classScope, 'payments.request.create');
  await rejects('no implicit permission in unrelated class', service.authorizePaymentScope(db, admin, secondClassScope, 'payments.request.create'), /authorized/);
  await rejects('class grant does not inherit to group scope', service.authorizePaymentScope(db, admin, groupScope, 'payments.request.create'), /authorized/);
  await rejects('PHANTOM-only capability cannot be delegated', service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.refund.approve' }), /PHANTOM-only/);
  await check('PHANTOM can see every scope including a suspended historical scope', async () => {
    await db.prepare("UPDATE society_payment_scopes SET status = 'suspended' WHERE id = ?").bind(secondClassScope).run();
    const scope = await service.authorizePaymentScope(db, phantom, secondClassScope, 'payments.reports.view');
    assert.equal(scope.status, 'suspended');
  });
  await check('permission revocation takes effect on the next authorization read', async () => {
    assert.equal(await service.revokePaymentPermission(db, phantom, grant.id, 'end of appointment'), true);
    await assert.rejects(service.authorizePaymentScope(db, admin, classScope, 'payments.request.create'), service.PaymentAuthorizationError);
  });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.direct.review' });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 3, scopeId: classScope, permission: 'payments.direct.review' });
  await check('scoped verifier cannot self-approve; different authorized member can', () => {
    assert.equal(service.canReviewerVerifyDirectSubmission({ reviewer: admin, payer: { kind: 'member', memberProfileId: 2 }, hasScopeReviewPermission: true, status: 'pending_review' }), false);
    assert.equal(service.canReviewerVerifyDirectSubmission({ reviewer: otherAdmin, payer: { kind: 'member', memberProfileId: 2 }, hasScopeReviewPermission: true, status: 'pending_review' }), true);
  });
  await check('PHANTOM refund approval guard is central-only', () => {
    assert.equal(service.canActorApproveRefund(phantom, 'pending_phantom_approval'), true);
    assert.equal(service.canActorApproveRefund(admin, 'pending_phantom_approval'), false);
    assert.equal(service.canActorApproveRefund(phantom, 'confirmed'), false);
  });

  // Obligation payer records reference existing identities and ownership is server-side.
  db.sqlite.prepare(`INSERT INTO society_payment_requests
    (id, public_ref, scope_id, title, currency, default_amount_minor, fee_treatment, status, version, created_by_profile_id, published_at)
    VALUES (1, 'REQ-1', ?, 'Class dues', 'GHS', 1000, 'society_absorbs', 'draft', 1, 1, NULL)`).run(classScope);
  db.sqlite.prepare(`INSERT INTO society_payment_request_policies (request_id, purpose_key, purpose_description, approved_channels_json, eligible_payers_json)
    VALUES (1, 'class_fee', '', '["gateway"]', '[]')`).run();
  db.sqlite.prepare(`INSERT INTO society_payment_obligations (id, public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
    VALUES (1, 'OBL-1', 1, ?, 1000, 'GHS', '{"version":1,"status":"not_applicable","destinations":[]}')`).run(classScope);
  db.sqlite.prepare("UPDATE society_payment_requests SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = 1").run();
  // Simulate a pre-v5 migrated obligation: seed the historical marker before
  // restoring the production insertion guard, without changing its snapshot later.
  db.sqlite.exec('DROP TRIGGER trg_sp_obligation_destination_snapshot_guard');
  db.sqlite.prepare(`INSERT INTO society_payment_obligations (id, public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
    VALUES (99, 'OBL-LEGACY-99', 1, ?, 1000, 'GHS', '{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}')`).run(classScope);
  db.sqlite.exec(paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes('CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_destination_snapshot_guard')));
  db.sqlite.prepare("INSERT INTO society_payment_obligation_payers (id, obligation_id, payer_kind, member_profile_id) VALUES (1, 1, 'member', 2)").run();
  db.sqlite.prepare("INSERT INTO society_payment_obligation_payers (id, obligation_id, payer_kind, student_id) VALUES (2, 1, 'cgm_student', 33)").run();
  await check('authenticated Society member owns only the linked obligation', async () => {
    assert.equal(await service.assertPayerOwnsObligation(db, admin, 1), 1);
    await assert.rejects(service.assertPayerOwnsObligation(db, otherAdmin, 1), service.PaymentAuthorizationError);
  });
  await check('authenticated CGM student resolves its own obligation link', async () => {
    assert.equal(await service.assertPayerOwnsObligation(db, student, 1), 2);
  });

  // Central account registry assignments are scope/channel/currency-bound.
  const fixtureAccountKey = Buffer.alloc(32, 41).toString('base64');
  const sealedFixtureAccount = await accountCrypto.sealReceivingAccountIdentifier(
    { SOCIETY_PAYMENT_ACCOUNT_KEYS: JSON.stringify({ v1: fixtureAccountKey }) }, '0550004321',
  );
  await check('database rejects plaintext account identifiers and activation rejects structurally plausible but unauthenticated ciphertext', async () => {
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_receiving_accounts
      (public_ref, channel, currency, display_name, provider_name, account_identifier_ciphertext, account_identifier_last4, encryption_key_version, status, created_by_profile_id, updated_by_profile_id)
      VALUES ('RA-PLAINTEXT', 'bank_transfer', 'GHS', 'Plaintext', 'Example Bank', '0551234567', '•••• 4567', 'v1', 'inactive', 1, 1)`).run(), /versioned encrypted/);
    db.sqlite.prepare(`INSERT INTO society_receiving_accounts
      (id, public_ref, channel, currency, display_name, provider_name, account_identifier_ciphertext, account_identifier_last4, encryption_key_version, status, created_by_profile_id, updated_by_profile_id)
      VALUES (900, 'RA-FAKE-CIPHER', 'bank_transfer', 'GHS', 'Fake', 'Example Bank', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAA', '•••• 4567', 'v1', 'inactive', 1, 1)`).run();
    await assert.rejects(workflow.setReceivingAccountStatus({ DB: db, SOCIETY_PAYMENT_ACCOUNT_KEYS: JSON.stringify({ v1: fixtureAccountKey }) }, phantom, db.sqlite.prepare("SELECT id FROM society_receiving_accounts WHERE public_ref='RA-FAKE-CIPHER'").get().id, 'active'));
    assert.equal(db.sqlite.prepare("SELECT status FROM society_receiving_accounts WHERE public_ref='RA-FAKE-CIPHER'").get().status, 'inactive');
  });
  db.sqlite.prepare(`INSERT INTO society_receiving_accounts
    (id, public_ref, channel, currency, display_name, provider_name, account_identifier_ciphertext, account_identifier_last4, encryption_key_version, status, created_by_profile_id, updated_by_profile_id)
    VALUES (1, 'RA-1', 'bank_transfer', 'GHS', 'Society Account', 'Example Bank', ?, ?, 'v1', 'inactive', 1, 1)`).run(sealedFixtureAccount.ciphertext, accountCrypto.accountIdentifierLastFour('0550004321'));
  db.sqlite.prepare("UPDATE society_receiving_accounts SET status = 'active' WHERE id = 1").run();
  const assignment = await service.assignReceivingAccountToScope(db, phantom, { scopeId: classScope, receivingAccountId: 1 });
  await check('only PHANTOM can assign official receiving accounts', async () => {
    await assert.rejects(service.assignReceivingAccountToScope(db, admin, { scopeId: classScope, receivingAccountId: 1 }), service.PaymentAuthorizationError);
  });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.receiving_account.select' });
  await service.authorizePaymentScope(db, admin, classScope, 'payments.receiving_account.select');
  await check('assigned approved destination is selectable only in exact scope/channel/currency', async () => {
    assert.equal(assignment.created, true);
    assert.equal(await service.hasAssignedReceivingAccount(db, { scopeId: classScope, receivingAccountId: 1, channel: 'bank_transfer', currency: 'GHS' }), true);
    assert.equal(await service.hasAssignedReceivingAccount(db, { scopeId: secondClassScope, receivingAccountId: 1, channel: 'bank_transfer', currency: 'GHS' }), false);
    assert.equal(await service.hasAssignedReceivingAccount(db, { scopeId: classScope, receivingAccountId: 1, channel: 'mobile_money', currency: 'GHS' }), false);
  });
  await check('assignment identity and start timestamps cannot be rewritten or backdated', () => {
    assert.throws(() => db.sqlite.prepare("UPDATE society_scope_receiving_accounts SET assigned_at = '2000-01-01 00:00:00' WHERE id = ?").run(assignment.id), /immutable|interval/);
    assert.throws(() => db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET receiving_account_id = 99 WHERE id = ?').run(assignment.id), /immutable|interval/);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_scope_receiving_accounts
      (assignment_ref, scope_id, receiving_account_id, assigned_by_profile_id, assigned_at)
      VALUES ('SRA-BACKDATED-TEST', ?, 1, 1, datetime('now','-1 day'))`).run(classScope), /current, active and PHANTOM/);
  });
  await check('direct SQL assignment insert and revocation cannot bypass central audit triggers', () => {
    db.sqlite.prepare(`INSERT INTO society_scope_receiving_accounts
      (assignment_ref, scope_id, receiving_account_id, assigned_by_profile_id)
      VALUES ('SRA-RAW-AUDIT-TEST', ?, 1, 1)`).run(activityGroupScope);
    const raw = db.sqlite.prepare("SELECT id FROM society_scope_receiving_accounts WHERE assignment_ref='SRA-RAW-AUDIT-TEST'").get();
    assert.ok(db.sqlite.prepare("SELECT id FROM society_payment_audit WHERE action='payment.account_scope.assigned' AND record_id='SRA-RAW-AUDIT-TEST'").get());
    db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status='revoked', revoked_by_profile_id=1,
      revoked_at=CURRENT_TIMESTAMP, revocation_reason='Raw SQL audit fixture' WHERE id=?`).run(raw.id);
    assert.ok(db.sqlite.prepare("SELECT id FROM society_payment_audit WHERE action='payment.account_scope.revoked' AND record_id='SRA-RAW-AUDIT-TEST'").get());
  });
  await check('assignment mutation and audit insertion roll back atomically', async () => {
    db.failAuditAction('payment.account_scope.assigned');
    await assert.rejects(service.assignReceivingAccountToScope(db, phantom, { scopeId: groupScope, receivingAccountId: 1 }), /injected audit insert failure/);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_scope_receiving_accounts WHERE scope_id=? AND receiving_account_id=1 AND status=\'active\'').get(groupScope).count, 0);
    db.allowAuditWrites();
    db.failAuditAction('payment.account_scope.revoked');
    await assert.rejects(service.revokeReceivingAccountFromScope(db, phantom, assignment.id, 'audit failure rollback'), /injected audit insert failure/);
    assert.equal(db.sqlite.prepare('SELECT status FROM society_scope_receiving_accounts WHERE id=?').get(assignment.id).status, 'active');
    db.allowAuditWrites();
  });
  await check('account assignment revocation immediately removes destination eligibility', async () => {
    assert.equal(await service.revokeReceivingAccountFromScope(db, phantom, assignment.id, 'scope change'), true);
    assert.equal(await service.hasAssignedReceivingAccount(db, { scopeId: classScope, receivingAccountId: 1, channel: 'bank_transfer', currency: 'GHS' }), false);
  });

  // Idempotency: only the inserting invocation owns the effect; retries replay or wait.
  const idempotencyInput = { actor: admin, operation: 'payment.attempt.create', idempotencyKey: 'key-0123456789-abcdef', scopeId: classScope, request: { obligationId: 1, amountMinor: 1000 } };
  const first = await service.beginPaymentIdempotency(db, idempotencyInput);
  const duplicate = await service.beginPaymentIdempotency(db, idempotencyInput);
  await check('first idempotent invocation owns execution', () => assert.equal(first.state, 'new'));
  await check('concurrent/repeated pending invocation does not re-execute', () => assert.equal(duplicate.state, 'pending'));
  await rejects('same key with changed payload conflicts', service.beginPaymentIdempotency(db, { ...idempotencyInput, request: { obligationId: 1, amountMinor: 999 } }), /different request/);
  await service.completePaymentIdempotency(db, first.id, { recordId: 42, status: 'created', accessToken: 'must-not-persist' });
  const replay = await service.beginPaymentIdempotency(db, idempotencyInput);
  await check('completed idempotent invocation replays result', () => assert.deepEqual(replay, { state: 'completed', id: first.id, response: { recordId: 42, status: 'created' } }));
  await check('different scope with same key cannot replay unrelated result', async () => {
    await assert.rejects(service.beginPaymentIdempotency(db, { ...idempotencyInput, scopeId: secondClassScope }), service.PaymentIdempotencyConflictError);
  });
  const failingKey = await service.beginPaymentIdempotency(db, { ...idempotencyInput, idempotencyKey: 'key-fail-0123456789' });
  await service.failPaymentIdempotency(db, failingKey.id, { error: 'safe-failure' });
  const failedReplay = await service.beginPaymentIdempotency(db, { ...idempotencyInput, idempotencyKey: 'key-fail-0123456789' });
  await check('failed idempotent operation does not silently retry', () => assert.equal(failedReplay.state, 'failed'));
  const concurrentInput = { ...idempotencyInput, idempotencyKey: 'key-concurrent-012345' };
  const concurrentResults = await Promise.all([
    service.beginPaymentIdempotency(db, concurrentInput),
    service.beginPaymentIdempotency(db, concurrentInput),
  ]);
  await check('concurrent idempotency requests have one execution owner', () => {
    assert.deepEqual(concurrentResults.map((result) => result.state).sort(), ['new', 'pending']);
    assert.equal(concurrentResults[0].id, concurrentResults[1].id);
  });

  // Financial audit is append-only, redacted, and required for permission mutations.
  await service.writePaymentAudit(db, { actor: admin, action: 'payment.test.audit', scopeId: classScope, recordType: 'test', recordId: '1', outcome: 'succeeded', after: { harmless: 'kept', accessToken: 'removed', evidenceObjectKey: 'removed' } });
  await check('audit payload omits credential and evidence values', () => {
    const row = db.sqlite.prepare("SELECT after_json FROM society_payment_audit WHERE action = 'payment.test.audit'").get();
    assert.deepEqual(JSON.parse(row.after_json), { harmless: 'kept' });
  });
  await check('audit table rejects mutation', () => assert.throws(() => db.sqlite.prepare("UPDATE society_payment_audit SET action = 'changed' WHERE action = 'payment.test.audit'").run(), /append-only/));
  db.sqlite.exec(`CREATE TRIGGER test_block_permission_audit BEFORE INSERT ON society_payment_audit
    WHEN NEW.action = 'payment.permission.granted' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
  await rejects('permission grant fails closed when audit cannot be written', service.grantPaymentPermission(db, phantom, { memberProfileId: 4, scopeId: classScope, permission: 'payments.reports.view' }), /audit unavailable/);
  await check('failed audited grant is compensated and remains revoked', () => {
    const row = db.sqlite.prepare("SELECT status FROM society_payment_permissions WHERE member_profile_id = 4 AND permission_key = 'payments.reports.view'").get();
    assert.equal(row.status, 'revoked');
  });
  db.sqlite.exec('DROP TRIGGER test_block_permission_audit');

  // Database constraints and guarded transitions protect the canonical records.
  db.sqlite.prepare(`INSERT INTO society_direct_payment_submissions
    (id, public_ref, obligation_id, payer_link_id, scope_id, receiving_account_id, destination_snapshot_json,
     amount_claimed_minor, currency, channel, transaction_reference, normalized_reference, status, submitted_at)
    VALUES (1, 'DIR-1', 1, 1, ?, 1, '{"account":"snapshot"}', 1000, 'GHS', 'bank_transfer', 'TX-100', 'TX100', 'pending_review', CURRENT_TIMESTAMP)`).run(classScope);
  const bucketObjects = new Map();
  const env = {
    DB: db,
    BUCKET: {
      async put(key, bytes, options) { bucketObjects.set(key, { bytes: Buffer.from(bytes), options }); },
      async get(key) { return bucketObjects.has(key) ? { key, body: bucketObjects.get(key).bytes, httpMetadata: bucketObjects.get(key).options.httpMetadata } : null; },
      async delete(key) { bucketObjects.delete(key); },
    },
  };
  await check('direct submission cannot be inserted as already verified', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_direct_payment_submissions
    (public_ref, obligation_id, payer_link_id, scope_id, receiving_account_id, destination_snapshot_json,
     amount_claimed_minor, currency, channel, status, reviewed_by_profile_id, reviewed_at)
    VALUES ('DIR-BYPASS', 1, 1, ?, 1, '{"account":"snapshot"}', 1000, 'GHS', 'bank_transfer', 'verified', 3, CURRENT_TIMESTAMP)`)
    .run(classScope), /pending review/));
  await check('evidence rejects MIME spoofing and oversized payloads', async () => {
    await assert.rejects(evidenceService.attachDirectSubmissionEvidence(env, admin, 1, {
      bytes: new Uint8Array([1, 2, 3, 4]), contentType: 'image/png',
    }), /content does not match/);
    await assert.rejects(evidenceService.attachDirectSubmissionEvidence(env, admin, 1, {
      bytes: new Uint8Array(8 * 1024 * 1024 + 1), contentType: 'image/png',
    }), /no larger than 8 MiB/);
  });
  const evidence = await evidenceService.attachDirectSubmissionEvidence(env, admin, 1, {
    bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), contentType: 'image/png',
  });
  await check('direct evidence is private, keyed, hashed, and attached once', async () => {
    assert.match(evidence.objectKey, /^society-payments\/evidence\//);
    assert.equal(evidence.sha256.length, 64);
    assert.equal(bucketObjects.has(evidence.objectKey), true);
    await assert.rejects(evidenceService.attachDirectSubmissionEvidence(env, admin, 1, {
      bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), contentType: 'image/png',
    }), /pending submission/);
  });
  await check('evidence retrieval is payer-owned or exact-scope authorized', async () => {
    await assert.rejects(evidenceService.getDirectSubmissionEvidence(env, otherAdmin, 1), (error) => error?.code === 'PAYMENT_FORBIDDEN');
    await service.grantPaymentPermission(db, phantom, { memberProfileId: 3, scopeId: classScope, permission: 'payments.receipt.evidence.view' });
    await service.grantPaymentPermission(db, phantom, { memberProfileId: 3, scopeId: classScope, permission: 'payments.direct.review' });
    const reviewerEvidence = await evidenceService.getDirectSubmissionEvidence(env, otherAdmin, 1);
    const payerEvidence = await evidenceService.getDirectSubmissionEvidence(env, admin, 1);
    assert.equal(reviewerEvidence.key, evidence.objectKey);
    assert.equal(payerEvidence.key, evidence.objectKey);
  });
  const directPaymentInsert = `INSERT INTO society_payment_records
    (id, public_ref, obligation_id, payer_link_id, scope_id, direct_submission_id, amount_minor, currency,
     fee_treatment, channel, receiving_account_id, destination_snapshot_json, confirmation_source,
     confirmed_by_profile_id, status, confirmed_at)
    VALUES (1, 'PAY-1', 1, 1, ?, 1, 1000, 'GHS', 'society_absorbs', 'bank_transfer', 1,
      '{"account":"snapshot"}', 'direct_verified', 3, 'pending_confirmation', NULL)`;
  await check('canonical direct payment requires matching source and independent reviewer', () => {
    db.sqlite.prepare(directPaymentInsert).run(classScope);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_records SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP WHERE id = 1").run(), /before its source/);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency)
      VALUES (1, 1, 1, 'GHS')`).run(), /allocation/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status = 'verified', reviewed_by_profile_id = 2, reviewed_at = CURRENT_TIMESTAMP WHERE id = 1").run(), /transition/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status = 'verified', reviewed_by_profile_id = 3, reviewed_at = CURRENT_TIMESTAMP WHERE id = 1").run(), /attestation/);
    db.sqlite.prepare(`INSERT INTO society_direct_payment_reviews
      (submission_id, reviewer_profile_id, outcome, actual_amount_minor, currency, actual_transaction_reference,
       normalized_reference, review_source, reason)
      VALUES (1, 3, 'verified', 1000, 'GHS', 'TX-100', 'TX100', 'bank_statement', '')`).run();
    db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status = 'verified', reviewed_by_profile_id = 3, reviewed_at = CURRENT_TIMESTAMP WHERE id = 1").run();
    db.sqlite.prepare("UPDATE society_payment_records SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP WHERE id = 1").run();
  });
  await check('canonical payment record cannot be edited', () => assert.throws(() => db.sqlite.prepare('UPDATE society_payment_records SET amount_minor = 900 WHERE id = 1').run(), /immutable/));
  await check('canonical payment record cannot be deleted', () => assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_records WHERE id = 1').run(), /immutable/));
  db.sqlite.prepare(`INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency)
    VALUES (1, 1, 1000, 'GHS')`).run();
  await check('allocation cannot exceed the confirmed payment total', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency)
    VALUES (1, 1, 1, 'GHS')`).run(), /allocation/));
  await check('allocation cannot be edited or deleted', () => assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_allocations WHERE payment_id = 1').run(), /immutable/));
  db.sqlite.prepare(`INSERT INTO society_direct_payment_submissions
    (id, public_ref, obligation_id, payer_link_id, scope_id, receiving_account_id, destination_snapshot_json,
     amount_claimed_minor, currency, channel, transaction_reference, normalized_reference, status, submitted_at)
    VALUES (2, 'DIR-2', 1, 1, ?, 1, '{"account":"snapshot"}', 1, 'GHS', 'bank_transfer', 'TX-200', 'TX200', 'pending_review', CURRENT_TIMESTAMP)`).run(classScope);
  db.sqlite.prepare(`INSERT INTO society_payment_records
    (id, public_ref, obligation_id, payer_link_id, scope_id, direct_submission_id, amount_minor, currency,
     fee_treatment, channel, receiving_account_id, destination_snapshot_json, confirmation_source,
     confirmed_by_profile_id, status, confirmed_at)
    VALUES (2, 'PAY-2', 1, 1, ?, 2, 1, 'GHS', 'society_absorbs', 'bank_transfer', 1,
      '{"account":"snapshot"}', 'direct_verified', 3, 'pending_confirmation', NULL)`).run(classScope);
  db.sqlite.prepare(`INSERT INTO society_direct_payment_reviews
    (submission_id, reviewer_profile_id, outcome, actual_amount_minor, currency, actual_transaction_reference,
     normalized_reference, review_source, reason)
    VALUES (2, 3, 'verified', 1, 'GHS', 'TX-200', 'TX200', 'bank_statement', '')`).run();
  db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status = 'verified', reviewed_by_profile_id = 3, reviewed_at = CURRENT_TIMESTAMP WHERE id = 2").run();
  await check('confirmation cannot exceed the unpaid obligation balance', () => assert.throws(() => db.sqlite.prepare("UPDATE society_payment_records SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP WHERE id = 2").run(), /before its source/));
  await check('allocation cannot exceed remaining obligation balance; excess stays unallocated', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_allocations (payment_id, obligation_id, amount_minor, currency)
    VALUES (2, 1, 1, 'GHS')`).run(), /allocation/));
  const allocatedToObligation = db.sqlite.prepare('SELECT COALESCE(SUM(amount_minor), 0) AS total FROM society_payment_allocations WHERE obligation_id = 1').get();
  await check('overpayment remainder is not silently allocated', () => assert.equal(Number(allocatedToObligation.total), 1000));

  db.sqlite.prepare(`INSERT INTO society_payment_requests
    (id, public_ref, scope_id, title, currency, default_amount_minor, fee_treatment, status, version, created_by_profile_id, published_at)
    VALUES (2, 'REQ-2', ?, 'Activity contribution', 'GHS', 700, 'payer_pays', 'draft', 1, 1, NULL)`).run(classScope);
  db.sqlite.prepare(`INSERT INTO society_payment_request_policies (request_id, purpose_key, purpose_description, approved_channels_json, eligible_payers_json)
    VALUES (2, 'class_fee', 'Activity contribution', '["gateway"]', '[]')`).run();
  db.sqlite.prepare(`INSERT INTO society_payment_obligations (id, public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
    VALUES (2, 'OBL-2', 2, ?, 700, 'GHS', '{"version":1,"status":"not_applicable","destinations":[]}')`).run(classScope);
  db.sqlite.prepare("UPDATE society_payment_requests SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = 2").run();
  await check('database rejects a newly inserted legacy_unavailable marker but accepts valid gateway-only not_applicable', () => {
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligations (id, public_ref, request_id, scope_id, amount_minor, currency)
      VALUES (3, 'OBL-3-INVALID-LEGACY', 2, ?, 500, 'GHS')`).run(classScope), /valid approved encrypted destinations/);
    db.sqlite.prepare(`INSERT INTO society_payment_obligations (id, public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      VALUES (3, 'OBL-3-NOT-APPLICABLE', 2, ?, 500, 'GHS', '{"version":1,"status":"not_applicable","destinations":[]}')`).run(classScope);
    assert.equal(db.sqlite.prepare('SELECT id FROM society_payment_obligations WHERE id = 3').get().id, 3);
  });
  db.sqlite.prepare("INSERT INTO society_payment_obligation_payers (id, obligation_id, payer_kind, member_profile_id) VALUES (3, 2, 'member', 3)").run();
  db.sqlite.prepare(`INSERT INTO society_payment_profiles
    (id, public_ref, provider_key, display_name, status, created_by_profile_id, updated_by_profile_id)
    VALUES (1, 'MP-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'test-provider', 'Synthetic provider fixture', 'draft', 1, 1)`).run();
  db.sqlite.prepare(`INSERT INTO society_payment_profile_configs
    (id, profile_id, config_version, mode, secret_binding_ref, application_identity, currencies_json, channels_json, capabilities_json, created_by_profile_id)
    VALUES (1, 1, 1, 'test', 'mock-test-binding', 'synthetic-app', '["GHS"]', '["gateway"]', '{"initialize":true,"verify":true}', 1)`).run();
  db.sqlite.prepare("UPDATE society_payment_profiles SET status = 'active' WHERE id = 1").run();
  db.sqlite.prepare(`INSERT INTO society_payment_profile_assignments (id, profile_id, scope_id, purpose_key, assigned_by_profile_id)
    VALUES (1, 1, ?, 'class_fee', 1)`).run(classScope);
  await check('gateway attempt DML and provider-sourced ledger writes are disabled', () => {
    const insertAttempt = db.sqlite.prepare(`INSERT INTO society_payment_attempts
      (public_ref, obligation_id, payer_link_id, channel, amount_minor, currency, fee_treatment,
       idempotency_key_hash, request_hash, destination_snapshot_json, merchant_profile_id, profile_config_id,
       provider_key_snapshot, provider_mode_snapshot, profile_config_version_snapshot, application_identity_snapshot,
       secret_binding_ref_snapshot, initialization_state)
      VALUES ('ATT-DIRECT-SQL-FORGED', 2, 3, 'gateway', 700, 'GHS', 'payer_pays', ?, ?, '{}',
       1, 1, 'test-provider', 'test', 1, 'synthetic-app', 'mock-test-binding', 'prepared')`);
    assert.throws(() => insertAttempt.run('e'.repeat(64), 'f'.repeat(64)), /Gateway attempts are disabled/);
    const attemptCount = Number(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_attempts').get().count);
    assert.equal(attemptCount, 0);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_records
      (public_ref, obligation_id, payer_link_id, scope_id, payment_attempt_id, amount_minor, currency, fee_treatment,
       channel, destination_snapshot_json, confirmation_source, status)
      VALUES ('PAY-DIRECT-SQL-FORGED', 2, 3, ?, 1, 700, 'GHS', 'payer_pays', 'gateway', '{}', 'provider_reconciled', 'pending_confirmation')`).run(classScope));
    assert.equal(Number(db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_records WHERE confirmation_source='provider_reconciled'").get().count), 0);
  });
  await check('verified direct submission cannot be transitioned back', () => assert.throws(() => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status = 'pending_review' WHERE id = 1").run(), /transition/));
  await check('submitted evidence details cannot be altered', () => assert.throws(() => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET amount_claimed_minor = 1 WHERE id = 1").run(), /immutable/));

  await check('refund cannot be inserted as already approved', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_refunds
    (public_ref, payment_id, amount_minor, currency, status, requested_by_profile_id, approved_by_profile_id, approved_at, reason)
    VALUES ('REF-BYPASS', 1, 1, 'GHS', 'approved_pending_execution', 2, 1, CURRENT_TIMESTAMP, 'bypass')`).run(), /pending PHANTOM/));
  db.sqlite.prepare(`INSERT INTO society_payment_refunds (id, public_ref, payment_id, amount_minor, currency, requested_by_profile_id, reason)
    VALUES (1, 'REF-1', 1, 500, 'GHS', 2, 'approved test fixture')`).run();
  await check('non-PHANTOM refund approval fails state guard', () => assert.throws(() => db.sqlite.prepare(`UPDATE society_payment_refunds
    SET status = 'approved_pending_execution', approved_by_profile_id = 2, approved_at = CURRENT_TIMESTAMP WHERE id = 1`).run(), /PHANTOM/));
  db.sqlite.prepare(`UPDATE society_payment_refunds SET status = 'approved_pending_execution', approved_by_profile_id = 1, approved_at = CURRENT_TIMESTAMP WHERE id = 1`).run();
  await check('PHANTOM-approved refund cannot exceed original payment', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_refunds
    (public_ref, payment_id, amount_minor, currency, requested_by_profile_id, reason)
    VALUES ('REF-2', 1, 501, 'GHS', 2, 'over limit')`).run(), /exceeds/));
  db.sqlite.prepare(`UPDATE society_payment_refunds SET status = 'submitted', executed_by_profile_id = 1, executed_at = CURRENT_TIMESTAMP WHERE id = 1`).run();
  db.sqlite.prepare(`UPDATE society_payment_refunds SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP WHERE id = 1`).run();
  await check('confirmed refund cannot return to pending', () => assert.throws(() => db.sqlite.prepare("UPDATE society_payment_refunds SET status = 'pending_phantom_approval' WHERE id = 1").run(), /transition/));

  await check('scope FK rejects nonexistent owner', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_scopes
    (scope_kind, class_id) VALUES ('class', 9999)`).run(), /FOREIGN KEY/));
  await check('scope trigger rejects mismatched group/activity/class', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_scopes
    (scope_kind, activity_id, group_id, source_class_id) VALUES ('activity_group', 200, 1000, 20)`).run(), /owner relationship/));
  await check('single Society scope uniqueness enforced', () => assert.throws(() => db.sqlite.prepare("INSERT INTO society_payment_scopes (scope_kind) VALUES ('society')").run(), /UNIQUE/));
  await check('payer table enforces exactly one existing identity type', () => assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
    (obligation_id, payer_kind, member_profile_id, student_id) VALUES (1, 'member', 2, 33)`).run(), /CHECK/));

  // End-to-end API coverage for official accounts, request creation, obligations,
  // private evidence, independent verification, linked resubmission and receipts.
  db.sqlite.prepare("INSERT INTO cgm_class_members (id, class_id, student_id, status) VALUES (1, 10, 33, 'active'), (2, 10, 44, 'active')").run();
  db.sqlite.prepare(`INSERT INTO cgm_students (id, full_name, index_number, index_number_key, institution, institution_key, status)
    VALUES (44, 'Student 44', 'IDX-44', 'idx-44', 'Example University', 'example-university', 'active')`).run();
  const student44Token = 'student-44-session-token-long-enough';
  const student44 = { kind: 'cgm_student', studentId: 44, sessionToken: student44Token };
  const student44Hash = await cgmService.studentSessionHash(student44Token);
  db.sqlite.prepare(`INSERT INTO cgm_student_sessions (student_id, token_hash, expires_at)
    VALUES (44, ?, datetime('now', '+1 day'))`).run(student44Hash);
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.request.create', reason: 'request creator for workflow tests' });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 2, scopeId: classScope, permission: 'payments.scope.collections.view' });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 3, scopeId: classScope, permission: 'payments.direct.review' });
  await service.grantPaymentPermission(db, phantom, { memberProfileId: 3, scopeId: classScope, permission: 'payments.receipt.evidence.view' });

  const accountKeyBase64 = Buffer.alloc(32, 41).toString('base64');
  const apiEnv = {
    ...env,
    JWT_SECRET: secret,
    SOCIETY_PAYMENT_ACCOUNT_KEYS: JSON.stringify({ v1: accountKeyBase64 }),
    SOCIETY_PAYMENT_TEST_SECRET_BINDINGS: JSON.stringify({
      'synthetic-test-binding': 'test-only-provider-secret',
      'alternate-test-binding': { activeVersion: 'v2', versions: {
        v1: { secret: 'alternate-test-only-secret-v1', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic:alternate-test-binding', purpose: 'api' },
        v2: { secret: 'alternate-test-only-secret-v2', status: 'active', providerKey: 'mock', accountIdentity: 'synthetic:alternate-test-binding', purpose: 'api' },
      } },
    }),
    SOCIETY_PAYMENT_LIVE_SECRET_BINDINGS: JSON.stringify({
      'synthetic-live-binding': 'live-only-test-fixture-secret',
    }),
  };
  db.sqlite.prepare("UPDATE society_payment_restore_barrier SET epoch = 1, state = 'cleared' WHERE id = 1").run();
  const paymentApp = new Hono();
  paymentRoutes.registerSocietyPaymentRoutes(paymentApp);
  const phantomBearer = await auth.signToken({ sub: '1', email: 'user1@example.test', role: 'member' }, secret);
  const adminBearer = await auth.signToken({ sub: '2', email: 'user2@example.test', role: 'member' }, secret);
  const reviewerBearer = await auth.signToken({ sub: '3', email: 'user3@example.test', role: 'member' }, secret);
  const unrelatedBearer = await auth.signToken({ sub: '4', email: 'user4@example.test', role: 'member' }, secret);
  const apiCall = async (path, options = {}) => {
    const headers = new Headers(options.headers || {});
    if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
    if (options.studentSession) headers.set(cgmService.STUDENT_SESSION_HEADER, options.studentSession);
    let body = options.body;
    if (body && !(body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }
    return paymentApp.request(`https://payment-test.local${path}`, { method: options.method || 'GET', headers, body }, apiEnv);
  };
  const jsonResponse = async (response) => response.json();
  await check('legacy recovery queue is PHANTOM-only and an unauthorized actor cannot resolve it', async () => {
    const denied = await apiCall('/api/society-payments/legacy-obligations', { token: adminBearer });
    assert.equal(denied.status, 403);
    const queue = await apiCall('/api/society-payments/legacy-obligations', { token: phantomBearer });
    assert.equal(queue.status, 200);
    const queueRows = (await jsonResponse(queue)).data.obligations;
    assert.ok(queueRows.some((item) => Number(item.id) === 99));
    const deniedResolution = await apiCall('/api/society-payments/obligations/99/legacy-destination-resolution', {
      method: 'POST', token: adminBearer, body: { decision: 'unresolved', reason: 'Not enough historical evidence to decide.' },
    });
    assert.equal(deniedResolution.status, 403);
    const resolvedWithoutEvidence = await apiCall('/api/society-payments/obligations/99/legacy-destination-resolution', {
      method: 'POST', token: phantomBearer, body: { decision: 'resolved', reason: 'Evidence is not present in the available historical records.', submissionId: 1 },
    });
    assert.equal(resolvedWithoutEvidence.status, 404);
    assert.equal((await jsonResponse(resolvedWithoutEvidence)).code, 'LEGACY_EVIDENCE_NOT_FOUND');
    const unresolved = await apiCall('/api/society-payments/obligations/99/legacy-destination-resolution', {
      method: 'POST', token: phantomBearer, body: { decision: 'unresolved', reason: 'Historical records cannot establish an authoritative receiving destination.' },
    });
    assert.equal(unresolved.status, 200);
    assert.equal((await jsonResponse(unresolved)).data.decision, 'unresolved');
    const afterResolution = await apiCall('/api/society-payments/legacy-obligations', { token: phantomBearer });
    const legacy99 = (await jsonResponse(afterResolution)).data.obligations.find((item) => Number(item.id) === 99);
    assert.equal(legacy99.latest_decision, 'unresolved');
    assert.equal(db.sqlite.prepare('SELECT json_extract(destination_snapshot_json, \'$.status\') AS status FROM society_payment_obligations WHERE id = 99').get().status, 'legacy_unavailable');
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id = 99').get().count, 1);
  });

  let syntheticProfile;
  let syntheticTestConfig;
  let syntheticAssignment;
  let syntheticV2Config;
  await check('merchant profile registry is PHANTOM-only, versioned, and redacts secret material', async () => {
    const denied = await apiCall('/api/society-payments/merchant-profiles', { token: adminBearer });
    assert.equal(denied.status, 403);
    const created = await apiCall('/api/society-payments/merchant-profiles', {
      method: 'POST', token: phantomBearer, body: { providerKey: 'mock', displayName: 'Synthetic test fixture only' },
    });
    assert.equal(created.status, 200);
    syntheticProfile = (await jsonResponse(created)).data;
    assert.equal(syntheticProfile.status, 'draft');
    const prematureActivation = await apiCall(`/api/society-payments/merchant-profiles/${syntheticProfile.id}/status`, {
      method: 'PATCH', token: phantomBearer, body: { status: 'active' },
    });
    assert.equal(prematureActivation.status, 400);
    assert.equal((await jsonResponse(prematureActivation)).code, 'TEST_CONFIG_REQUIRED');
    const testConfig = await apiCall(`/api/society-payments/merchant-profiles/${syntheticProfile.id}/configs`, {
      method: 'POST', token: phantomBearer,
      body: { mode: 'test', secretBindingRef: 'synthetic-test-binding', applicationIdentity: 'synthetic-app-v1',
        currencies: ['GHS'], channels: ['card', 'mobile_money'],
        capabilities: { initialize: true, verify: true, webhooks: true, refunds: true, reconciliation: true } },
    });
    assert.equal(testConfig.status, 200);
    syntheticTestConfig = (await jsonResponse(testConfig)).data;
    assert.equal(syntheticTestConfig.configVersion, 1);
    const liveConfig = await apiCall(`/api/society-payments/merchant-profiles/${syntheticProfile.id}/configs`, {
      method: 'POST', token: phantomBearer,
      body: { mode: 'live', secretBindingRef: 'synthetic-live-binding', applicationIdentity: 'synthetic-app-live',
        currencies: ['GHS'], channels: ['card'], capabilities: { initialize: true, verify: true, webhooks: true, refunds: true, reconciliation: true } },
    });
    assert.equal(liveConfig.status, 200);
    assert.equal((await jsonResponse(liveConfig)).data.configVersion, 1);
    const activated = await apiCall(`/api/society-payments/merchant-profiles/${syntheticProfile.id}/status`, {
      method: 'PATCH', token: phantomBearer, body: { status: 'active' },
    });
    assert.equal(activated.status, 200);
    const assigned = await apiCall('/api/society-payments/merchant-profile-assignments', {
      method: 'POST', token: phantomBearer,
      body: { profileId: syntheticProfile.id, scopeId: classScope, purposeKey: 'class_fee', reason: 'ephemeral test fixture' },
    });
    assert.equal(assigned.status, 200);
    syntheticAssignment = (await jsonResponse(assigned)).data;
    assert.equal(syntheticAssignment.created, true);
    const listed = await apiCall('/api/society-payments/merchant-profiles', { token: phantomBearer });
    const serialized = JSON.stringify((await jsonResponse(listed)).data.profiles);
    assert.equal(serialized.includes('test-only-provider-secret'), false);
    assert.equal(serialized.includes('live-only-test-fixture-secret'), false);
    assert.equal(serialized.includes('synthetic-test-binding'), true);
    const assignments = await apiCall(`/api/society-payments/merchant-profiles/${syntheticProfile.id}/assignments`, { token: phantomBearer });
    assert.equal((await jsonResponse(assignments)).data.assignments.length, 1);
  });
  await rejects('merchant profile assignment is exact-scope and exact-purpose', profiles.resolveAssignedMerchantProfile(db, {
    profileId: syntheticProfile?.id, scopeId: secondClassScope, purposeKey: 'class_fee', mode: 'test',
  }), /not assigned/);

  let createdAccount;
  await check('only PHANTOM can create protected official receiving accounts', async () => {
    const forbidden = await apiCall('/api/society-payments/receiving-accounts', {
      method: 'POST', token: adminBearer,
      body: { channel: 'bank_transfer', currency: 'GHS', displayName: 'Unsafe', providerName: 'Test Bank', accountIdentifier: '0551112222' },
    });
    assert.equal(forbidden.status, 403);
    const created = await apiCall('/api/society-payments/receiving-accounts', {
      method: 'POST', token: phantomBearer,
      body: { channel: 'bank_transfer', currency: 'GHS', displayName: 'Society Main Account', providerName: 'Example Bank', accountIdentifier: '0551234400', instructions: 'Use your obligation reference in the transfer narration.' },
    });
    assert.equal(created.status, 200);
    createdAccount = (await jsonResponse(created)).data;
    assert.equal(createdAccount.status, 'inactive');
    const activated = await apiCall(`/api/society-payments/receiving-accounts/${createdAccount.id}/status`, { method: 'PATCH', token: phantomBearer, body: { status: 'active' } });
    assert.equal(activated.status, 200);
    const assigned = await apiCall(`/api/society-payments/receiving-accounts/${createdAccount.id}/scopes`, { method: 'POST', token: phantomBearer, body: { scopeId: classScope } });
    assert.equal(assigned.status, 200);
    const list = await apiCall('/api/society-payments/receiving-accounts', { token: phantomBearer });
    const serialized = JSON.stringify((await jsonResponse(list)).data.accounts);
    assert.equal(serialized.includes('0551234400'), false);
    assert.equal(serialized.includes('•••• 4400'), true);
  });

  let unassignedAccount;
  await check('a recognized but unassigned account is not an approved destination', async () => {
    const created = await apiCall('/api/society-payments/receiving-accounts', {
      method: 'POST', token: phantomBearer,
      body: { channel: 'bank_transfer', currency: 'GHS', displayName: 'Other Account', providerName: 'Example Bank', accountIdentifier: '0559991122' },
    });
    unassignedAccount = (await jsonResponse(created)).data;
    await apiCall(`/api/society-payments/receiving-accounts/${unassignedAccount.id}/status`, { method: 'PATCH', token: phantomBearer, body: { status: 'active' } });
  });

  let mobileMoneyAccount;
  await check('Mobile Money account is active only after PHANTOM activation and exact-scope assignment', async () => {
    const created = await apiCall('/api/society-payments/receiving-accounts', {
      method: 'POST', token: phantomBearer,
      body: { channel: 'mobile_money', currency: 'GHS', displayName: 'Society Mobile Money', providerName: 'Example Mobile Network', accountIdentifier: '0245012345' },
    });
    assert.equal(created.status, 200);
    mobileMoneyAccount = (await jsonResponse(created)).data;
    assert.equal((await apiCall(`/api/society-payments/receiving-accounts/${mobileMoneyAccount.id}/status`, {
      method: 'PATCH', token: phantomBearer, body: { status: 'active' },
    })).status, 200);
    assert.equal((await apiCall(`/api/society-payments/receiving-accounts/${mobileMoneyAccount.id}/scopes`, {
      method: 'POST', token: phantomBearer, body: { scopeId: classScope },
    })).status, 200);
  });

  await check('event and Society-service obligations require active registration at that exact owner', async () => {
    await service.registerPaymentScopeParticipant(db, phantom, {
      scopeEntityId: eventEntityId, kind: 'member', participantId: 2, basis: 'Confirmed event registration for eligibility test',
    });
    const serviceEntityId = await service.createPaymentScopeEntity(db, phantom, {
      kind: 'society_service', publicRef: 'SVC-TEST-001', name: 'Test Society service',
    });
    const serviceScope = await service.ensurePaymentScope(db, phantom, { kind: 'society_service', scopeEntityId: serviceEntityId });
    await service.registerPaymentScopeParticipant(db, phantom, {
      scopeEntityId: serviceEntityId, kind: 'cgm_student', participantId: 33, basis: 'Confirmed service registration for eligibility test',
    });
    await service.assignReceivingAccountToScope(db, phantom, { scopeId: eventScope, receivingAccountId: createdAccount.id });
    await service.assignReceivingAccountToScope(db, phantom, { scopeId: serviceScope, receivingAccountId: createdAccount.id });
    const eventRequestBody = {
      scopeId: eventScope, title: 'Event fee eligibility test', purposeKey: 'event_competition', amountMinor: 100,
      currency: 'GHS', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'member', id: 2 }],
    };
    const eligibleEvent = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'event-eligibility-valid-0001' }, body: eventRequestBody,
    });
    assert.equal(eligibleEvent.status, 200);
    const unregisteredEvent = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'event-eligibility-invalid-001' },
      body: { ...eventRequestBody, eligiblePayers: [{ kind: 'member', id: 3 }] },
    });
    assert.equal(unregisteredEvent.status, 400);
    assert.equal((await jsonResponse(unregisteredEvent)).code, 'INELIGIBLE_PAYER');
    const serviceRequestBody = {
      scopeId: serviceScope, title: 'Service fee eligibility test', purposeKey: 'society_service', amountMinor: 100,
      currency: 'GHS', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }],
    };
    const eligibleService = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'service-eligibility-valid-001' }, body: serviceRequestBody,
    });
    assert.equal(eligibleService.status, 200);
    const unregisteredService = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'service-eligibility-invalid1' },
      body: { ...serviceRequestBody, eligiblePayers: [{ kind: 'cgm_student', id: 44 }] },
    });
    assert.equal(unregisteredService.status, 400);
    assert.equal((await jsonResponse(unregisteredService)).code, 'INELIGIBLE_PAYER');

    const eventRequestId = Number((await jsonResponse(eligibleEvent)).data.id);
    const eventSourceObligation = db.sqlite.prepare('SELECT * FROM society_payment_obligations WHERE request_id=? LIMIT 1').get(eventRequestId);
    const rawEventObligation = db.sqlite.prepare(`INSERT INTO society_payment_obligations
      (public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      VALUES ('OBL-EVENT-RAW-ELIGIBLE', ?, ?, ?, ?, ?)`)
      .run(eventRequestId, eventScope, eventSourceObligation.amount_minor, eventSourceObligation.currency, eventSourceObligation.destination_snapshot_json);
    const rawEventObligationId = Number(rawEventObligation.lastInsertRowid);
    db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, member_profile_id) VALUES (?, 'member', 2)`).run(rawEventObligationId);
    const historicalPayerLink = db.sqlite.prepare('SELECT id FROM society_payment_obligation_payers WHERE obligation_id=? AND member_profile_id=2').get(rawEventObligationId);
    assert.ok(historicalPayerLink);
    assert.throws(() => db.sqlite.prepare('UPDATE society_payment_obligation_payers SET member_profile_id=3 WHERE id=?').run(historicalPayerLink.id), /historical and immutable/);
    assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_obligation_payers WHERE id=?').run(historicalPayerLink.id), /cannot be deleted/);

    const otherEventEntity = await service.createPaymentScopeEntity(db, phantom, {
      kind: 'event', publicRef: 'EVT-TEST-002', name: 'Second test event',
    });
    await service.ensurePaymentScope(db, phantom, { kind: 'event', scopeEntityId: otherEventEntity });
    await service.registerPaymentScopeParticipant(db, phantom, {
      scopeEntityId: otherEventEntity, kind: 'member', participantId: 3, basis: 'Registration at another event only',
    });
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, member_profile_id) VALUES (?, 'member', 3)`).run(rawEventObligationId), /exact-owner participant registration/);

    const secondServiceEntity = await service.createPaymentScopeEntity(db, phantom, {
      kind: 'society_service', publicRef: 'SVC-TEST-002', name: 'Second test Society service',
    });
    const secondServiceScope = await service.ensurePaymentScope(db, phantom, { kind: 'society_service', scopeEntityId: secondServiceEntity });
    await service.registerPaymentScopeParticipant(db, phantom, {
      scopeEntityId: secondServiceEntity, kind: 'cgm_student', participantId: 44, basis: 'Registration at another service only',
    });
    const serviceRequestId = Number((await jsonResponse(eligibleService)).data.id);
    const serviceSourceObligation = db.sqlite.prepare('SELECT * FROM society_payment_obligations WHERE request_id=? LIMIT 1').get(serviceRequestId);
    const rawServiceObligation = db.sqlite.prepare(`INSERT INTO society_payment_obligations
      (public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      VALUES ('OBL-SERVICE-RAW-EXACT', ?, ?, ?, ?, ?)`)
      .run(serviceRequestId, serviceScope, serviceSourceObligation.amount_minor, serviceSourceObligation.currency, serviceSourceObligation.destination_snapshot_json);
    const rawServiceObligationId = Number(rawServiceObligation.lastInsertRowid);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, student_id) VALUES (?, 'cgm_student', 44)`).run(rawServiceObligationId), /exact-owner participant registration/);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, student_id) VALUES (?, 'cgm_student', 33)`).run(rawEventObligationId), /exact-owner participant registration/);

    const activeEventRegistration = Number(db.sqlite.prepare(`SELECT id FROM society_payment_scope_participants
      WHERE scope_entity_id=? AND participant_kind='member' AND member_profile_id=2 AND status='active' LIMIT 1`).get(eventEntityId).id);
    const eventObligationId = Number(db.sqlite.prepare('SELECT id FROM society_payment_obligations WHERE request_id=? LIMIT 1').get(eventRequestId).id);
    const concurrentRequestBody = { ...eventRequestBody, title: 'Concurrent event registration race' };
    const [deactivation, concurrentRequest] = await Promise.all([
      service.deactivatePaymentScopeParticipant(db, phantom, activeEventRegistration, 'Eligibility concurrency fixture removal'),
      apiCall('/api/society-payments/requests', {
        method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'event-eligibility-race-000001' }, body: concurrentRequestBody,
      }),
    ]);
    assert.equal(deactivation, true);
    assert.ok([200, 400, 500].includes(concurrentRequest.status));
    if (concurrentRequest.status === 200) {
      const racedRequestId = Number((await jsonResponse(concurrentRequest)).data.id);
      assert.ok(db.sqlite.prepare(`SELECT payer.id FROM society_payment_obligation_payers payer
        JOIN society_payment_obligations obligation ON obligation.id=payer.obligation_id
        WHERE obligation.request_id=? AND payer.member_profile_id=2`).get(racedRequestId));
    } else {
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_requests WHERE title='Concurrent event registration race'").get().count, 0);
    }
    assert.equal(db.sqlite.prepare("SELECT status FROM society_payment_scope_participants WHERE id=?").get(activeEventRegistration).status, 'inactive');
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, member_profile_id) VALUES (?, 'member', 2)`).run(rawEventObligationId), /exact-owner participant registration/);
    assert.ok(db.sqlite.prepare('SELECT id FROM society_payment_obligation_payers WHERE obligation_id=? AND member_profile_id=2').get(eventObligationId));
    const historicalObligation = await apiCall(`/api/society-payments/obligations/${eventObligationId}`, { token: adminBearer });
    assert.equal(historicalObligation.status, 200);
  });

  let requestResult;
  const requestBody = {
    scopeId: classScope, title: 'Class 10 contribution', description: 'Approved class trip contribution.',
    purposeKey: 'class_fee', purposeDescription: 'Class trip', amountMinor: 1000, currency: 'GHS',
    dueAt: '2030-12-31T23:59:59.000Z', feeTreatment: 'society_absorbs',
    approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }, { kind: 'cgm_student', id: 44 }],
  };
  await check('request creation rejects unauthorized scopes and non-members of a class financial scope', async () => {
    const forbiddenScope = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: adminBearer, headers: { 'Idempotency-Key': 'cross-scope-request-key-0001' },
      body: { ...requestBody, scopeId: secondClassScope },
    });
    assert.equal(forbiddenScope.status, 403);
    const invalidPayer = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: adminBearer, headers: { 'Idempotency-Key': 'invalid-class-payer-key-0001' },
      body: { ...requestBody, eligiblePayers: [{ kind: 'member', id: 2 }] },
    });
    assert.equal(invalidPayer.status, 400);
    assert.equal((await jsonResponse(invalidPayer)).code, 'INELIGIBLE_PAYER');
  });

  await check('authorized creator publishes obligations only for validated scope members', async () => {
    const response = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: adminBearer, headers: { 'Idempotency-Key': 'request-create-key-000001' }, body: requestBody,
    });
    assert.equal(response.status, 200);
    requestResult = (await jsonResponse(response)).data;
    assert.equal(requestResult.status, 'published');
    assert.equal(requestResult.obligationCount, 2);
    const replay = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: adminBearer, headers: { 'Idempotency-Key': 'request-create-key-000001' }, body: requestBody,
    });
    assert.equal(replay.status, 200);
    assert.equal((await jsonResponse(replay)).data.replayed, true);
    const requests = await apiCall(`/api/society-payments/requests?scopeId=${classScope}`, { token: adminBearer });
    assert.equal((await jsonResponse(requests)).data.requests.length, 3);
  });

  let obligation33;
  let obligation44;
  await check('obligations and destinations are visible only to their eligible payer', async () => {
    const own = await apiCall('/api/society-payments/obligations', { studentSession: studentToken });
    const ownData = (await jsonResponse(own)).data.obligations;
    const for33 = ownData.find((item) => Number(item.request_id) === Number(requestResult.id));
    assert.ok(for33);
    obligation33 = for33.id;
    const student44List = await apiCall('/api/society-payments/obligations', { studentSession: student44Token });
    obligation44 = (await jsonResponse(student44List)).data.obligations.find((item) => item.request_id === requestResult.id).id;
    const forbidden = await apiCall(`/api/society-payments/obligations/${obligation33}`, { studentSession: student44Token });
    assert.equal(forbidden.status, 403);
    const destinations = await apiCall(`/api/society-payments/obligations/${obligation33}/destinations?channel=bank_transfer`, { studentSession: studentToken });
    assert.equal(destinations.status, 200);
    const destination = (await jsonResponse(destinations)).data.destinations[0];
    assert.equal(destination.accountIdentifier, '0551234400');
    assert.equal(destination.maskedIdentifier, '•••• 4400');
    assert.equal(destination.instructions.includes('obligation reference'), true);
    const snapshotRow = await db.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').bind(obligation33).first();
    const snapshot = JSON.parse(snapshotRow.destination_snapshot_json);
    assert.equal(snapshot.status, 'captured');
    assert.equal(snapshot.destinations.length, 1);
    assert.equal(snapshot.destinations[0].receivingAccountId, createdAccount.id);
    assert.equal(snapshot.destinations[0].accountIdentifierLast4, '•••• 4400');
    assert.equal(snapshotRow.destination_snapshot_json.includes('0551234400'), false);
    assert.ok(db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='trg_sp_obligation_destination_snapshot_immutable'").get());
    assert.throws(() => db.sqlite.prepare('UPDATE society_payment_obligations SET destination_snapshot_json=? WHERE id=?').run('{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}', obligation33), /immutable/);
  });

  let submission33;
  await check('wrong account fails, then payer submits a linked direct transfer', async () => {
    const wrong = await apiCall(`/api/society-payments/obligations/${obligation33}/direct-submissions`, {
      method: 'POST', studentSession: studentToken, headers: { 'Idempotency-Key': 'direct-wrong-account-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: unassignedAccount.id, transactionReference: 'TX-WRONG-1', amountClaimedMinor: 1000 },
    });
    assert.equal(wrong.status, 400);
    assert.equal((await jsonResponse(wrong)).code, 'WRONG_RECEIVING_ACCOUNT');
    const created = await apiCall(`/api/society-payments/obligations/${obligation33}/direct-submissions`, {
      method: 'POST', studentSession: studentToken, headers: { 'Idempotency-Key': 'direct-valid-submission-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'BNK-EXACT-33', amountClaimedMinor: 1000 },
    });
    assert.equal(created.status, 200);
    submission33 = (await jsonResponse(created)).data;
    const duplicate = await apiCall(`/api/society-payments/obligations/${obligation33}/direct-submissions`, {
      method: 'POST', studentSession: studentToken, headers: { 'Idempotency-Key': 'direct-duplicate-reference-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'bnk exact 33', amountClaimedMinor: 1000 },
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await jsonResponse(duplicate)).code, 'DUPLICATE_TRANSACTION_REFERENCE');
    const balance = await apiCall(`/api/society-payments/obligations/${obligation33}`, { studentSession: studentToken });
    assert.equal((await jsonResponse(balance)).data.obligation.balanceMinor, 1000);
    assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM society_payment_records WHERE direct_submission_id=?").bind(submission33.id).first().then((row) => Number(row.count)), 0);
  });

  await check('evidence upload and retrieval require ownership or exact-scope review permission', async () => {
    const file = new File([new Uint8Array([137,80,78,71,13,10,26,10])], 'proof.png', { type: 'image/png' });
    const form = new FormData(); form.set('evidence', file);
    const upload = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/evidence`, { method: 'POST', studentSession: studentToken, body: form });
    assert.equal(upload.status, 201);
    const denied = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/evidence`, { token: unrelatedBearer });
    assert.equal(denied.status, 403);
    const reviewer = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/evidence`, { token: reviewerBearer });
    assert.equal(reviewer.status, 200);
    assert.equal(reviewer.headers.get('Cache-Control').includes('no-store'), true);
    assert.equal(reviewer.headers.get('Content-Type'), 'image/png');
    assert.equal(await reviewer.arrayBuffer().then((bytes) => bytes.byteLength), 8);
  });

  await check('unassigned reviewers and non-PHANTOMs cannot review; simultaneous approvals settle exactly once', async () => {
    const unauthorized = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, {
      method: 'POST', token: unrelatedBearer, body: { decision: 'approve', actualAmountMinor: 1000, actualCurrency: 'GHS', actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' },
    });
    assert.equal(unauthorized.status, 403);
    const mismatched = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, {
      method: 'POST', token: reviewerBearer, body: { decision: 'approve', actualAmountMinor: 999, actualCurrency: 'GHS', actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' },
    });
    assert.equal(mismatched.status, 409);
    assert.equal((await jsonResponse(mismatched)).code, 'VERIFICATION_MISMATCH');
    const missingCurrency = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: 1000, actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' },
    });
    assert.equal(missingCurrency.status, 400);
    assert.equal((await jsonResponse(missingCurrency)).code, 'INVALID_CURRENCY');
    const mismatchedCurrency = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: 1000, actualCurrency: 'USD', actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' },
    });
    assert.equal(mismatchedCurrency.status, 409);
    assert.equal((await jsonResponse(mismatchedCurrency)).code, 'CURRENCY_MISMATCH');
    db.sqlite.prepare("UPDATE society_payment_obligations SET currency='USD' WHERE id=?").run(obligation33);
    const obligationMismatch = await apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: 1000, actualCurrency: 'GHS', actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' },
    });
    db.sqlite.prepare("UPDATE society_payment_obligations SET currency='GHS' WHERE id=?").run(obligation33);
    assert.equal(obligationMismatch.status, 409);
    assert.equal((await jsonResponse(obligationMismatch)).code, 'CURRENCY_MISMATCH');
    const reviewBody = { decision: 'approve', actualAmountMinor: 1000, actualCurrency: 'GHS', actualTransactionReference: 'BNK-EXACT-33', reviewSource: 'bank_statement' };
    const attempts = await Promise.all([
      apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, { method: 'POST', token: reviewerBearer, body: reviewBody }),
      apiCall(`/api/society-payments/direct-submissions/${submission33.id}/review`, { method: 'POST', token: reviewerBearer, body: reviewBody }),
    ]);
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
    const confirmed = await db.prepare("SELECT id FROM society_payment_records WHERE direct_submission_id=? AND status='confirmed'").bind(submission33.id).first();
    assert.ok(confirmed);
    assert.equal(await db.prepare('SELECT COUNT(*) AS count FROM society_payment_records WHERE direct_submission_id=?').bind(submission33.id).first().then((row) => Number(row.count)), 1);
    assert.equal(await db.prepare('SELECT COUNT(*) AS count FROM society_payment_allocations WHERE payment_id=?').bind(confirmed.id).first().then((row) => Number(row.count)), 1);
    const attestation = await db.prepare('SELECT currency FROM society_direct_payment_reviews WHERE submission_id=?').bind(submission33.id).first();
    assert.equal(attestation.currency, 'GHS');
    assert.equal(await db.prepare('SELECT currency FROM society_payment_records WHERE id=?').bind(confirmed.id).first().then((row) => row.currency), 'GHS');
    assert.equal(await db.prepare('SELECT currency FROM society_payment_allocations WHERE payment_id=?').bind(confirmed.id).first().then((row) => row.currency), 'GHS');
  });

  await check('verified historical payment and retained review attestation recover only the exact past assignment', async () => {
    const original = db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(obligation33).destination_snapshot_json;
    db.sqlite.exec('DROP TRIGGER IF EXISTS trg_sp_obligation_destination_snapshot_immutable');
    db.sqlite.prepare(`UPDATE society_payment_obligations SET destination_snapshot_json='{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}' WHERE id=?`).run(obligation33);
    const immutableTrigger = paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes('CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_destination_snapshot_immutable'));
    db.sqlite.exec(immutableTrigger);
    const validSnapshot = JSON.parse(original);
    const validDestination = validSnapshot.destinations[0];
    const triggerSql = (name) => paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes(`CREATE TRIGGER IF NOT EXISTS ${name}`));
    const expectNoHistoricalMatch = async (label, expectedCode = 'LEGACY_EVIDENCE_NOT_FOUND') => {
      const response = await apiCall(`/api/society-payments/obligations/${obligation33}/legacy-destination-resolution`, {
        method: 'POST', token: phantomBearer,
        body: { decision: 'resolved', reason: `Regression rejects ${label} evidence before any destination is restored.`, submissionId: submission33.id },
      });
      assert.equal(response.status, expectedCode.endsWith('_NOT_FOUND') ? 404 : 400, label);
      assert.equal((await jsonResponse(response)).code, expectedCode, label);
    };
    const originalReview = db.sqlite.prepare('SELECT * FROM society_direct_payment_reviews WHERE submission_id=?').get(submission33.id);
    db.sqlite.exec('DROP TRIGGER trg_sp_direct_review_immutable_update');
    db.sqlite.prepare('UPDATE society_direct_payment_reviews SET reviewer_profile_id=2 WHERE submission_id=?').run(submission33.id);
    db.sqlite.exec(triggerSql('trg_sp_direct_review_immutable_update'));
    await expectNoHistoricalMatch('wrong reviewer');
    db.sqlite.exec('DROP TRIGGER trg_sp_direct_review_immutable_update');
    db.sqlite.prepare('UPDATE society_direct_payment_reviews SET reviewer_profile_id=? WHERE submission_id=?').run(originalReview.reviewer_profile_id, submission33.id);
    db.sqlite.exec(triggerSql('trg_sp_direct_review_immutable_update'));

    db.sqlite.exec('DROP TRIGGER trg_sp_direct_review_immutable_delete');
    db.sqlite.exec('DROP TRIGGER trg_sp_direct_review_initial_guard');
    db.sqlite.prepare('DELETE FROM society_direct_payment_reviews WHERE submission_id=?').run(submission33.id);
    db.sqlite.exec(triggerSql('trg_sp_direct_review_initial_guard'));
    db.sqlite.exec(triggerSql('trg_sp_direct_review_immutable_delete'));
    await expectNoHistoricalMatch('missing reviewer attestation');
    db.sqlite.exec('DROP TRIGGER trg_sp_direct_review_initial_guard');
    db.sqlite.prepare(`INSERT INTO society_direct_payment_reviews
      (submission_id, reviewer_profile_id, outcome, actual_amount_minor, currency, actual_transaction_reference,
       normalized_reference, review_source, reason, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(originalReview.submission_id, originalReview.reviewer_profile_id, originalReview.outcome,
        originalReview.actual_amount_minor, originalReview.currency, originalReview.actual_transaction_reference,
        originalReview.normalized_reference, originalReview.review_source, originalReview.reason, originalReview.reviewed_at);
    db.sqlite.exec(triggerSql('trg_sp_direct_review_initial_guard'));
    db.sqlite.exec(triggerSql('trg_sp_direct_review_immutable_delete'));

    const originalAssignment = db.sqlite.prepare('SELECT * FROM society_scope_receiving_accounts WHERE id=?').get(validDestination.assignmentId);
    const originalSubmission = db.sqlite.prepare('SELECT submitted_at, normalized_reference, receiving_account_id, scope_id, channel, currency FROM society_direct_payment_submissions WHERE id=?').get(submission33.id);
    const runHistoricalCorruptionCase = async (label, names, mutate, restore, expectedCode = 'LEGACY_EVIDENCE_NOT_FOUND') => {
      for (const name of names) db.sqlite.exec(`DROP TRIGGER ${name}`);
      mutate();
      for (const name of names) db.sqlite.exec(triggerSql(name));
      await expectNoHistoricalMatch(label, expectedCode);
      for (const name of names) db.sqlite.exec(`DROP TRIGGER ${name}`);
      restore();
      for (const name of names) db.sqlite.exec(triggerSql(name));
    };
    const assignmentGuardNames = [
      'trg_sp_scope_account_assignment_identity_immutable',
      'trg_sp_scope_account_assignment_status_transition',
      'trg_sp_scope_account_assignment_audit_revoke',
    ];
    const submissionGuardNames = ['trg_sp_direct_details_immutable'];
    await runHistoricalCorruptionCase('assignment starting after obligation creation', assignmentGuardNames.concat(submissionGuardNames),
      () => {
        db.sqlite.prepare("UPDATE society_scope_receiving_accounts SET assigned_at='2090-01-01 00:00:00' WHERE id=?").run(validDestination.assignmentId);
        db.sqlite.prepare("UPDATE society_direct_payment_submissions SET submitted_at='2099-01-01 00:00:00' WHERE id=?").run(submission33.id);
      },
      () => {
        db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET assigned_at=? WHERE id=?').run(originalAssignment.assigned_at, validDestination.assignmentId);
        db.sqlite.prepare('UPDATE society_direct_payment_submissions SET submitted_at=? WHERE id=?').run(originalSubmission.submitted_at, submission33.id);
      });
    await runHistoricalCorruptionCase('assignment starting after submission', submissionGuardNames,
      () => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET submitted_at='2000-01-01 00:00:00' WHERE id=?").run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET submitted_at=? WHERE id=?').run(originalSubmission.submitted_at, submission33.id));
    await runHistoricalCorruptionCase('incomplete submission', submissionGuardNames,
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET normalized_reference=NULL WHERE id=?').run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET normalized_reference=? WHERE id=?').run(originalSubmission.normalized_reference, submission33.id));
    await runHistoricalCorruptionCase('wrong receiving-account identity', submissionGuardNames,
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET receiving_account_id=? WHERE id=?').run(unassignedAccount.id, submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET receiving_account_id=? WHERE id=?').run(originalSubmission.receiving_account_id, submission33.id));
    await runHistoricalCorruptionCase('wrong scope', submissionGuardNames,
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(secondClassScope, submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(originalSubmission.scope_id, submission33.id));
    await runHistoricalCorruptionCase('wrong channel', submissionGuardNames,
      () => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET channel='mobile_money' WHERE id=?").run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET channel=? WHERE id=?').run(originalSubmission.channel, submission33.id));
    await runHistoricalCorruptionCase('wrong currency', submissionGuardNames,
      () => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET currency='USD' WHERE id=?").run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET currency=? WHERE id=?').run(originalSubmission.currency, submission33.id));
    await runHistoricalCorruptionCase('revocation before submission', assignmentGuardNames,
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status='revoked', revoked_by_profile_id=1,
        revoked_at='2000-01-01 00:00:00' WHERE id=?`).run(validDestination.assignmentId),
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status=?, revoked_by_profile_id=?, revoked_at=?, revocation_reason=? WHERE id=?`)
        .run(originalAssignment.status, originalAssignment.revoked_by_profile_id, originalAssignment.revoked_at,
          originalAssignment.revocation_reason, validDestination.assignmentId));

    const directResolutionSql = db.sqlite.prepare(`INSERT INTO society_payment_legacy_destination_resolutions
      (public_ref, obligation_id, resolution_version, decision, reason, destination_snapshot_json, evidence_refs_json, resolved_by_profile_id)
      VALUES (?, ?, 1, 'resolved', 'Direct SQL timestamp validation fixture is sufficiently reasoned.', ?, ?, 1)`);
    let malformedTimestampSequence = 0;
    const runMalformedTimestampCase = async (label, triggerNames, mutate, restore) => {
      for (const name of triggerNames) db.sqlite.exec(`DROP TRIGGER IF EXISTS ${name}`);
      try {
        mutate();
        for (const name of triggerNames) db.sqlite.exec(triggerSql(name));
        await expectNoHistoricalMatch(label);
        const auditBefore = db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_audit WHERE record_type='payment_legacy_destination_resolution'").get().count;
        assert.throws(() => directResolutionSql.run(`LDR-TIMESTAMP-REJECT-${++malformedTimestampSequence}`,
          obligation33, original, JSON.stringify([{ type: 'direct_submission', submissionId: submission33.id, assignmentId: validDestination.assignmentId }])),
        /Legacy destination resolution is unauthorized/);
        assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?').get(obligation33).count, 0);
        assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM society_payment_audit WHERE record_type='payment_legacy_destination_resolution'").get().count, auditBefore);
      } finally {
        for (const name of triggerNames) db.sqlite.exec(`DROP TRIGGER IF EXISTS ${name}`);
        restore();
        for (const name of triggerNames) db.sqlite.exec(triggerSql(name));
      }
    };
    const assignmentTimestampGuards = ['trg_sp_scope_account_assignment_identity_immutable', 'trg_sp_scope_account_assignment_status_transition'];
    for (const [index, malformed] of [
      'not-a-timestamp', '2023-02-29 12:00:00', '2024-02-30 12:00:00', '2024-13-01 12:00:00',
      '2024-01-32 12:00:00', '2024-01-01 24:00:00', '2024-01-01 23:60:00',
      '2024-01-01 23:59:60', '2024-01-01T00:00:00Z', '2024-01-01 00:00:00+00:00', '',
    ].entries()) {
      await runMalformedTimestampCase(`malformed assignment timestamp ${index + 1}`, assignmentTimestampGuards,
        () => db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET assigned_at=? WHERE id=?').run(malformed, validDestination.assignmentId),
        () => db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET assigned_at=? WHERE id=?').run(originalAssignment.assigned_at, validDestination.assignmentId));
    }
    const originalObligationCreatedAt = db.sqlite.prepare('SELECT created_at FROM society_payment_obligations WHERE id=?').get(obligation33).created_at;
    await runMalformedTimestampCase('impossible obligation calendar date', [],
      () => db.sqlite.prepare("UPDATE society_payment_obligations SET created_at='2024-02-30 12:00:00' WHERE id=?").run(obligation33),
      () => db.sqlite.prepare('UPDATE society_payment_obligations SET created_at=? WHERE id=?').run(originalObligationCreatedAt, obligation33));
    await runMalformedTimestampCase('timezone-bearing submission timestamp', ['trg_sp_direct_details_immutable'],
      () => db.sqlite.prepare("UPDATE society_direct_payment_submissions SET submitted_at='2026-12-16T00:00:00Z' WHERE id=?").run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_submissions SET submitted_at=? WHERE id=?').run(originalSubmission.submitted_at, submission33.id));
    await runMalformedTimestampCase('invalid reviewer-attestation time component', ['trg_sp_direct_review_immutable_update'],
      () => db.sqlite.prepare("UPDATE society_direct_payment_reviews SET reviewed_at='2026-12-16 24:00:00' WHERE submission_id=?").run(submission33.id),
      () => db.sqlite.prepare('UPDATE society_direct_payment_reviews SET reviewed_at=? WHERE submission_id=?').run(originalReview.reviewed_at, submission33.id));
    const assignmentStatusGuards = ['trg_sp_scope_account_assignment_status_transition', 'trg_sp_scope_account_assignment_audit_revoke'];
    await runMalformedTimestampCase('empty revocation timestamp', assignmentStatusGuards,
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status='revoked', revoked_by_profile_id=1,
        revoked_at='', revocation_reason='malformed timestamp fixture' WHERE id=?`).run(validDestination.assignmentId),
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status=?, revoked_by_profile_id=?, revoked_at=?, revocation_reason=? WHERE id=?`)
        .run(originalAssignment.status, originalAssignment.revoked_by_profile_id, originalAssignment.revoked_at, originalAssignment.revocation_reason, validDestination.assignmentId));
    await runMalformedTimestampCase('missing revocation timestamp', assignmentStatusGuards,
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status='revoked', revoked_by_profile_id=1,
        revoked_at=NULL, revocation_reason='missing timestamp fixture' WHERE id=?`).run(validDestination.assignmentId),
      () => db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status=?, revoked_by_profile_id=?, revoked_at=?, revocation_reason=? WHERE id=?`)
        .run(originalAssignment.status, originalAssignment.revoked_by_profile_id, originalAssignment.revoked_at, originalAssignment.revocation_reason, validDestination.assignmentId));

    const insertGuard = 'trg_sp_scope_account_assignment_insert_guard';
    for (const name of [...assignmentGuardNames, insertGuard]) db.sqlite.exec(`DROP TRIGGER ${name}`);
    db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status='revoked', revoked_by_profile_id=1,
      revoked_at='2099-01-01 00:00:00', revocation_reason='ambiguous historical fixture' WHERE id=?`).run(validDestination.assignmentId);
    db.sqlite.prepare(`INSERT INTO society_scope_receiving_accounts
      (assignment_ref, scope_id, receiving_account_id, status, assigned_by_profile_id, assigned_at, revoked_by_profile_id, revoked_at)
      VALUES ('SRA-AMBIGUOUS-HISTORY-0001', ?, ?, 'revoked', 1, ?, 1, '2099-01-01 00:00:00')`)
      .run(originalAssignment.scope_id, originalAssignment.receiving_account_id, originalAssignment.assigned_at);
    for (const name of [...assignmentGuardNames, insertGuard]) db.sqlite.exec(triggerSql(name));
    await expectNoHistoricalMatch('ambiguous assignment evidence', 'LEGACY_EVIDENCE_AMBIGUOUS');
    db.sqlite.exec('DROP TRIGGER trg_sp_scope_account_assignment_immutable_delete');
    for (const name of [...assignmentGuardNames, insertGuard]) db.sqlite.exec(`DROP TRIGGER ${name}`);
    db.sqlite.exec("DELETE FROM society_scope_receiving_accounts WHERE assignment_ref='SRA-AMBIGUOUS-HISTORY-0001'");
    db.sqlite.prepare(`UPDATE society_scope_receiving_accounts SET status=?, revoked_by_profile_id=?, revoked_at=?, revocation_reason=? WHERE id=?`)
      .run(originalAssignment.status, originalAssignment.revoked_by_profile_id, originalAssignment.revoked_at,
        originalAssignment.revocation_reason, validDestination.assignmentId);
    for (const name of [...assignmentGuardNames, insertGuard, 'trg_sp_scope_account_assignment_immutable_delete']) db.sqlite.exec(triggerSql(name));

    const evidenceRefs = JSON.stringify([{ type: 'direct_submission', submissionId: submission33.id, assignmentId: validDestination.assignmentId }]);
    const invalidCandidates = [
      ['wrong account', { ...validDestination, receivingAccountId: 999999 }],
      ['wrong assignment/scope', { ...validDestination, assignmentId: Number(db.sqlite.prepare('SELECT id FROM society_scope_receiving_accounts WHERE scope_id<>? LIMIT 1').get(classScope).id) }],
      ['wrong channel', { ...validDestination, channel: 'mobile_money' }],
      ['wrong currency', { ...validDestination, currency: 'USD' }],
      ['wrong public account identity', { ...validDestination, receivingAccountPublicRef: 'RA-FABRICATED-IDENTITY' }],
      ['wrong ciphertext', { ...validDestination, accountIdentifierCiphertext: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAA' }],
      ['wrong key version', { ...validDestination, encryptionKeyVersion: 'v999' }],
    ];
    for (const [label, destination] of invalidCandidates) {
      const forged = JSON.stringify({ ...validSnapshot, destinations: [destination] });
      assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_legacy_destination_resolutions
        (public_ref, obligation_id, resolution_version, decision, reason, destination_snapshot_json, evidence_refs_json, resolved_by_profile_id)
        VALUES (?, ?, 1, 'resolved', 'Forged fixture must be rejected by the database guard.', ?, ?, 1)`)
        .run(`LDR-FORGE-${String(label).replace(/[^A-Z]/gi, '').toUpperCase()}-${Math.random().toString(36).slice(2, 8)}`,
          obligation33, forged, evidenceRefs), /unauthorized|unsupported|historical evidence/);
    }
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?').get(obligation33).count, 0);

    db.failAuditAction('payment.obligation.legacy_destination.resolved');
    const auditFailure = await apiCall(`/api/society-payments/obligations/${obligation33}/legacy-destination-resolution`, {
      method: 'POST', token: phantomBearer,
      body: { decision: 'resolved', reason: 'Verified bank evidence and the retained review identify the assignment active at submission.', submissionId: submission33.id },
    });
    assert.equal(auditFailure.status, 500);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?').get(obligation33).count, 0);
    db.allowAuditWrites();
    db.sqlite.exec(`CREATE TRIGGER test_fail_legacy_snapshot BEFORE UPDATE OF destination_snapshot_json ON society_payment_obligations
      WHEN OLD.id=${Number(obligation33)} BEGIN SELECT RAISE(ABORT, 'injected snapshot update failure'); END`);
    const snapshotFailure = await apiCall(`/api/society-payments/obligations/${obligation33}/legacy-destination-resolution`, {
      method: 'POST', token: phantomBearer,
      body: { decision: 'resolved', reason: 'Verified bank evidence and the retained review identify the assignment active at submission.', submissionId: submission33.id },
    });
    assert.equal(snapshotFailure.status, 500);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?').get(obligation33).count, 0);
    db.sqlite.exec('DROP TRIGGER test_fail_legacy_snapshot');

    const recoveryAttempts = await Promise.all([1, 2].map(() => apiCall(`/api/society-payments/obligations/${obligation33}/legacy-destination-resolution`, {
      method: 'POST', token: phantomBearer,
      body: { decision: 'resolved', reason: 'Verified bank evidence and the retained review identify the assignment active at submission.', submissionId: submission33.id },
    })));
    assert.deepEqual(recoveryAttempts.map((response) => response.status).sort(), [200, 500]);
    const restored = JSON.parse(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(obligation33).destination_snapshot_json);
    const originalSnapshot = JSON.parse(original);
    assert.equal(restored.status, 'captured');
    assert.equal(restored.destinations.length, 1);
    assert.equal(restored.destinations[0].assignmentId, originalSnapshot.destinations[0].assignmentId);
    assert.equal(restored.destinations[0].receivingAccountId, originalSnapshot.destinations[0].receivingAccountId);
    const resolvedRow = db.sqlite.prepare("SELECT * FROM society_payment_legacy_destination_resolutions WHERE obligation_id=? AND decision='resolved'").get(obligation33);
    assert.ok(resolvedRow);
    const resolvedAudit = db.sqlite.prepare(`SELECT * FROM society_payment_audit
      WHERE record_type='payment_legacy_destination_resolution' AND record_id=?`).get(resolvedRow.public_ref);
    assert.ok(resolvedAudit);
    assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS count FROM society_payment_audit
      WHERE record_type='payment_legacy_destination_resolution' AND record_id=?`).get(resolvedRow.public_ref).count, 1);
    assert.equal(resolvedAudit.actor_member_profile_id, 1);
    assert.equal(resolvedAudit.action, 'payment.obligation.legacy_destination.resolved');
    assert.equal(resolvedAudit.outcome, 'succeeded');
    assert.equal(JSON.parse(resolvedAudit.after_json).resolutionVersion, resolvedRow.resolution_version);
    assert.equal(JSON.parse(resolvedAudit.after_json).obligationId, obligation33);
    assert.equal(resolvedAudit.after_json.includes('accountIdentifierCiphertext'), false);
    assert.equal(resolvedAudit.after_json.includes('0551234400'), false);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_audit SET action='tampered' WHERE id=?").run(resolvedAudit.id), /append-only/);
    assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_audit WHERE id=?').run(resolvedAudit.id), /append-only/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_legacy_destination_resolutions SET reason='rewritten resolution' WHERE id=?").run(resolvedRow.id), /append-only/);
    assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_legacy_destination_resolutions WHERE id=?').run(resolvedRow.id), /append-only/);
    const duplicate = await apiCall(`/api/society-payments/obligations/${obligation33}/legacy-destination-resolution`, {
      method: 'POST', token: phantomBearer,
      body: { decision: 'resolved', reason: 'Attempt to resolve the already resolved historical obligation again.', submissionId: submission33.id },
    });
    assert.notEqual(duplicate.status, 200);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?').get(obligation33).count, 1);
  });

  await check('v13-to-v14 trigger migration preserves financial rows, retries partial failures, and keeps direct SQL guarded', async () => {
    const prior = db.sqlite.prepare('SELECT destination_snapshot_json, scope_id, request_id, amount_minor, currency FROM society_payment_obligations WHERE id=?').get(obligation44);
    const payer = db.sqlite.prepare('SELECT payer_kind, member_profile_id, student_id FROM society_payment_obligation_payers WHERE obligation_id=? LIMIT 1').get(obligation44);
    const obligationInsert = db.sqlite.prepare(`INSERT INTO society_payment_obligations
      (public_ref, request_id, scope_id, amount_minor, currency, destination_snapshot_json)
      SELECT 'OBL-DIRECT-SQL-AUDIT-FIXTURE', request_id, scope_id, amount_minor, currency, ?
      FROM society_payment_obligations WHERE id=?`).run(prior.destination_snapshot_json, obligation44);
    const directAuditObligationId = Number(obligationInsert.lastInsertRowid);
    const payerInsert = db.sqlite.prepare(`INSERT INTO society_payment_obligation_payers
      (obligation_id, payer_kind, member_profile_id, student_id) VALUES (?, ?, ?, ?)`)
      .run(directAuditObligationId, payer.payer_kind, payer.member_profile_id, payer.student_id);
    const directPayerLinkId = Number(payerInsert.lastInsertRowid);
    const submittedResponse = await apiCall(`/api/society-payments/obligations/${directAuditObligationId}/direct-submissions`, {
      method: 'POST', studentSession: student44Token, headers: { 'Idempotency-Key': 'direct-sql-audit-submit-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'DIRECTSQLAUDIT44', amountClaimedMinor: Number(prior.amount_minor) },
    });
    assert.equal(submittedResponse.status, 200);
    const directSubmission = (await jsonResponse(submittedResponse)).data;
    const reviewed = await apiCall(`/api/society-payments/direct-submissions/${directSubmission.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: Number(prior.amount_minor), actualCurrency: prior.currency,
        actualTransactionReference: 'DIRECTSQLAUDIT44', reviewSource: 'bank_statement' },
    });
    assert.equal(reviewed.status, 200);
    const financialBeforeMigration = db.sqlite.prepare(`SELECT
      (SELECT COUNT(*) FROM society_payment_records) AS payments,
      (SELECT COALESCE(SUM(amount_minor), 0) FROM society_payment_records) AS payment_total,
      (SELECT COUNT(*) FROM society_payment_allocations) AS allocations,
      (SELECT COALESCE(SUM(amount_minor), 0) FROM society_payment_allocations) AS allocation_total`).get();
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=13 WHERE id=1').run();
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'v13 schema is not ready for code requiring v14 triggers');
    const originalSnapshot = JSON.parse(prior.destination_snapshot_json);
    const assignmentId = Number(originalSnapshot.destinations[0].assignmentId);
    const legacySnapshot = '{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}';
    const immutable = paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes('CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_destination_snapshot_immutable'));
    db.sqlite.exec('DROP TRIGGER trg_sp_obligation_destination_snapshot_immutable');
    db.sqlite.prepare('UPDATE society_payment_obligations SET destination_snapshot_json=? WHERE id=?').run(legacySnapshot, directAuditObligationId);
    db.sqlite.exec(immutable);

    const publicRef = 'LDR-DIRECT-SQL-AUDIT-0001';
    const evidenceRefs = JSON.stringify([{ type: 'direct_submission', submissionId: directSubmission.id, assignmentId }]);
    const triggerSql = (name) => paymentTriggers.SOCIETY_PAYMENT_TRIGGERS.find((sql) => sql.includes(`CREATE TRIGGER IF NOT EXISTS ${name}`));
    const action = 'payment.obligation.legacy_destination.resolved';
    const insert = db.sqlite.prepare(`INSERT INTO society_payment_legacy_destination_resolutions
      (public_ref, obligation_id, resolution_version, decision, reason, destination_snapshot_json, evidence_refs_json, resolved_by_profile_id)
      VALUES (?, ?, 1, 'resolved', 'Direct SQL audit integrity fixture uses retained verified evidence.', ?, ?, ?)`);
    const auditCount = () => Number(db.sqlite.prepare(`SELECT COUNT(*) AS count FROM society_payment_audit
      WHERE record_type='payment_legacy_destination_resolution' AND record_id=?`).get(publicRef).count);
    const auditCountForObligation = () => Number(db.sqlite.prepare(`SELECT COUNT(*) AS count FROM society_payment_audit
      WHERE record_type='payment_legacy_destination_resolution' AND json_extract(after_json, '$.obligationId')=?`).get(directAuditObligationId).count);
    const resolutionCountForObligation = () => Number(db.sqlite.prepare(
      'SELECT COUNT(*) AS count FROM society_payment_legacy_destination_resolutions WHERE obligation_id=?',
    ).get(directAuditObligationId).count);
    const assertRejectedDirectResolution = (label, evidence = evidenceRefs, snapshot = prior.destination_snapshot_json,
      mutate = () => {}, restore = () => {}, actorId = 1) => {
      const rejectedRef = `LDR-DIRECT-SQL-REJECT-${label.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`;
      const beforeSnapshot = db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json;
      try {
        mutate();
        assert.throws(() => insert.run(rejectedRef, directAuditObligationId, snapshot, evidence, actorId),
          /Legacy destination resolution is unauthorized|historical evidence/);
      } finally {
        restore();
      }
      assert.equal(resolutionCountForObligation(), 0, `${label}: no resolution row`);
      assert.equal(auditCountForObligation(), 0, `${label}: no central audit row`);
      assert.equal(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json,
        beforeSnapshot, `${label}: destination snapshot unchanged`);
    };

    const guardName = paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME;
    const correctedGuardSql = paymentTriggers.SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL;
    const vulnerableGuardSql = correctedGuardSql.replace('           AND submission.scope_id = obligation.scope_id\n', '');
    assert.notEqual(vulnerableGuardSql, correctedGuardSql, 'fixture derives the prior vulnerable guard from production SQL');
    const installedGuardSql = () => db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(guardName)?.sql;
    const unrelatedTriggerSql = () => db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_sp_audit_immutable_update'").get()?.sql;
    const unrelatedTriggerBeforeUpgrade = unrelatedTriggerSql();
    assert.ok(unrelatedTriggerBeforeUpgrade);
    const installVulnerableGuard = () => {
      db.sqlite.exec(`DROP TRIGGER IF EXISTS ${guardName}`);
      db.sqlite.exec(vulnerableGuardSql);
    };
    installVulnerableGuard();
    assert.ok(installedGuardSql()?.includes('CREATE TRIGGER'));
    assert.notEqual(paymentTriggers.normalizeSqliteTriggerDefinition(installedGuardSql()),
      paymentTriggers.normalizeSqliteTriggerDefinition(correctedGuardSql));
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'name-existing stale trigger must not satisfy readiness');

    assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), true,
      'production installation replaces the stale definition');
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=? WHERE id=1').run(paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION);
    assert.deepEqual(db.sqlite.prepare(`SELECT
      (SELECT COUNT(*) FROM society_payment_records) AS payments,
      (SELECT COALESCE(SUM(amount_minor), 0) FROM society_payment_records) AS payment_total,
      (SELECT COUNT(*) FROM society_payment_allocations) AS allocations,
      (SELECT COALESCE(SUM(amount_minor), 0) FROM society_payment_allocations) AS allocation_total`).get(), financialBeforeMigration,
    'trigger-only v13-to-v14 installation leaves payment and allocation rows untouched');
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(installedGuardSql()),
      paymentTriggers.normalizeSqliteTriggerDefinition(correctedGuardSql));
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='trigger' AND name=?").get(guardName).count, 1);
    assert.equal(unrelatedTriggerSql(), unrelatedTriggerBeforeUpgrade, 'replacement preserves unrelated trigger definitions');
    await service.assertSocietyPaymentSchemaReady(db);
    assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), true, 'reinstallation is idempotent');
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='trigger' AND name=?").get(guardName).count, 1);

    const attemptGuardName = 'trg_sp_attempt_initial_state';
    const expectedAttemptGuard = paymentTriggers.SOCIETY_PAYMENT_TRIGGER_DEFINITIONS.get(attemptGuardName);
    const staleAttemptGuard = expectedAttemptGuard.replace("NEW.initialization_state <> 'prepared'", "NEW.initialization_state = 'impossible'");
    db.sqlite.exec(`DROP TRIGGER ${attemptGuardName}`);
    db.sqlite.exec(staleAttemptGuard);
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'readiness compares every installed security trigger definition, not only the legacy guard');
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=13 WHERE id=1').run();
    const originalNonLegacyBatch = db.batch.bind(db);
    db.batch = async (statements) => {
      if (statements.some((statement) => statement.sql === `DROP TRIGGER IF EXISTS ${attemptGuardName}`)) {
        db.sqlite.exec('BEGIN IMMEDIATE');
        try {
          await statements[0].run();
          throw new Error('injected v13-to-v14 non-legacy trigger replacement failure');
        } catch (error) {
          db.sqlite.exec('ROLLBACK');
          throw error;
        }
      }
      return originalNonLegacyBatch(statements);
    };
    try {
      assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), false,
        'non-legacy trigger pair failure refuses migration');
    } finally {
      db.batch = originalNonLegacyBatch;
    }
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(attemptGuardName)?.sql),
      paymentTriggers.normalizeSqliteTriggerDefinition(staleAttemptGuard), 'failed trigger pair retains the previous definition atomically');
    assert.equal(db.sqlite.prepare('SELECT version FROM society_payment_schema_version WHERE id=1').get().version, 13,
      'non-legacy trigger failure cannot advance the v13 schema marker');
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'readiness remains closed after non-legacy trigger failure');
    const unrelatedTriggerCount = db.sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='trigger' AND name LIKE 'test_%'").get().count;
    assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), true,
      'retry atomically replaces the stale same-name attempt guard');
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=? WHERE id=1').run(paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION);
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(attemptGuardName)?.sql),
      paymentTriggers.normalizeSqliteTriggerDefinition(expectedAttemptGuard));
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='trigger' AND name LIKE 'test_%'").get().count,
      unrelatedTriggerCount, 'replacement preserves unrelated test/application triggers');
    await service.assertSocietyPaymentSchemaReady(db);
    assertRejectedDirectResolution('stale-trigger-upgrade-scope-attack', evidenceRefs, prior.destination_snapshot_json,
      () => {
        db.sqlite.exec('DROP TRIGGER trg_sp_direct_details_immutable');
        db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(secondClassScope, directSubmission.id);
      },
      () => {
        db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(prior.scope_id, directSubmission.id);
        db.sqlite.exec(triggerSql('trg_sp_direct_details_immutable'));
      });

    const originalBatch = db.batch.bind(db);
    installVulnerableGuard();
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=7 WHERE id=1').run();
    let failedAfterDrop = false;
    db.batch = async (statements) => {
      if (statements.some((statement) => statement.sql === `DROP TRIGGER IF EXISTS ${guardName}`)) {
        failedAfterDrop = true;
        db.sqlite.exec('BEGIN IMMEDIATE');
        try {
          await statements[0].run();
          throw new Error('injected failure after trigger DROP, before corrected CREATE');
        } catch (error) {
          db.sqlite.exec('ROLLBACK');
          throw error;
        }
      }
      return originalBatch(statements);
    };
    try {
      assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), false);
    } finally {
      db.batch = originalBatch;
    }
    assert.equal(failedAfterDrop, true);
    assert.ok(installedGuardSql(), 'failed transactional replacement retains the preexisting trigger');
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(installedGuardSql()),
      paymentTriggers.normalizeSqliteTriggerDefinition(vulnerableGuardSql));
    assert.equal(db.sqlite.prepare('SELECT version FROM society_payment_schema_version WHERE id=1').get().version, 7,
      'failed replacement does not advance schema version');
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'readiness remains closed after failed replacement');
    db.sqlite.exec(`DROP TRIGGER ${guardName}`);
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'readiness also fails closed when a partially upgraded database has no guard');
    assert.equal(await platformSchema.installSocietyPaymentIntegrityTriggers(db), true, 'retry installs corrected trigger from missing or stale state');
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(installedGuardSql()),
      paymentTriggers.normalizeSqliteTriggerDefinition(correctedGuardSql));
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=? WHERE id=1').run(paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION);
    await service.assertSocietyPaymentSchemaReady(db);

    assertRejectedDirectResolution('missing-submission', JSON.stringify([{ type: 'direct_submission', submissionId: 99999999, assignmentId }]));
    assertRejectedDirectResolution('wrong-submission-identity', JSON.stringify([{ type: 'direct_submission', submissionId: submission33.id, assignmentId }]));
    assertRejectedDirectResolution('mismatched-submission-scope', evidenceRefs, prior.destination_snapshot_json,
      () => {
        db.sqlite.exec('DROP TRIGGER trg_sp_direct_details_immutable');
        db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(secondClassScope, directSubmission.id);
      },
      () => {
        db.sqlite.prepare('UPDATE society_direct_payment_submissions SET scope_id=? WHERE id=?').run(prior.scope_id, directSubmission.id);
        db.sqlite.exec(triggerSql('trg_sp_direct_details_immutable'));
      });
    assertRejectedDirectResolution('mismatched-assignment-scope', evidenceRefs, prior.destination_snapshot_json,
      () => {
        db.sqlite.exec('DROP TRIGGER trg_sp_scope_account_assignment_identity_immutable');
        db.sqlite.exec('DROP TRIGGER trg_sp_scope_account_assignment_status_transition');
        db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET scope_id=? WHERE id=?').run(secondClassScope, assignmentId);
      },
      () => {
        db.sqlite.prepare('UPDATE society_scope_receiving_accounts SET scope_id=? WHERE id=?').run(prior.scope_id, assignmentId);
        db.sqlite.exec(triggerSql('trg_sp_scope_account_assignment_identity_immutable'));
        db.sqlite.exec(triggerSql('trg_sp_scope_account_assignment_status_transition'));
      });
    const reviewedSubmission = db.sqlite.prepare('SELECT reviewed_by_profile_id, reviewed_at FROM society_direct_payment_submissions WHERE id=?').get(directSubmission.id);
    assertRejectedDirectResolution('unverified-submission', evidenceRefs, prior.destination_snapshot_json,
      () => {
        db.sqlite.exec('DROP TRIGGER trg_sp_direct_status_transition');
        db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status='pending_review', reviewed_by_profile_id=NULL, reviewed_at=NULL WHERE id=?").run(directSubmission.id);
      },
      () => {
        db.sqlite.prepare("UPDATE society_direct_payment_submissions SET status='verified', reviewed_by_profile_id=?, reviewed_at=? WHERE id=?")
          .run(reviewedSubmission.reviewed_by_profile_id, reviewedSubmission.reviewed_at, directSubmission.id);
        db.sqlite.exec(triggerSql('trg_sp_direct_status_transition'));
      });
    assertRejectedDirectResolution('invalid-historical-evidence', evidenceRefs,
      JSON.stringify({ ...originalSnapshot, destinations: [{ ...originalSnapshot.destinations[0], accountIdentifierCiphertext: 'fabricated-ciphertext' }] }));
    assertRejectedDirectResolution('inactive-phantom-actor', evidenceRefs, prior.destination_snapshot_json,
      () => db.sqlite.prepare("UPDATE member_profiles SET status='inactive' WHERE id=1").run(),
      () => db.sqlite.prepare("UPDATE member_profiles SET status='active' WHERE id=1").run());

    db.failAuditAction(action);
    assert.throws(() => insert.run(publicRef, directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 1), /injected audit insert failure/);
    assert.equal(resolutionCountForObligation(), 0);
    assert.equal(auditCount(), 0);
    assert.equal(auditCountForObligation(), 0);
    assert.equal(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json, legacySnapshot);
    db.allowAuditWrites();

    assert.throws(() => insert.run('LDR-DIRECT-SQL-INVALID-ACTOR-0001', directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 2), /Legacy destination resolution is unauthorized/);
    assert.equal(resolutionCountForObligation(), 0);
    assert.equal(auditCount(), 0);
    assert.equal(auditCountForObligation(), 0);
    assert.equal(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json, legacySnapshot);

    db.sqlite.exec(`CREATE TRIGGER test_fail_direct_resolution_snapshot BEFORE UPDATE OF destination_snapshot_json ON society_payment_obligations
      WHEN OLD.id=${directAuditObligationId} BEGIN SELECT RAISE(ABORT, 'injected snapshot update failure'); END`);
    assert.throws(() => insert.run(publicRef, directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 1), /injected snapshot update failure/);
    assert.equal(resolutionCountForObligation(), 0);
    assert.equal(auditCount(), 0);
    assert.equal(auditCountForObligation(), 0);
    assert.equal(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json, legacySnapshot);
    db.sqlite.exec('DROP TRIGGER test_fail_direct_resolution_snapshot');

    db.sqlite.exec(`CREATE TRIGGER test_fail_direct_resolution_insert BEFORE INSERT ON society_payment_legacy_destination_resolutions
      WHEN NEW.obligation_id=${directAuditObligationId} BEGIN SELECT RAISE(ABORT, 'injected resolution insert failure'); END`);
    assert.throws(() => insert.run(publicRef, directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 1), /injected resolution insert failure/);
    assert.equal(resolutionCountForObligation(), 0);
    assert.equal(auditCount(), 0);
    assert.equal(auditCountForObligation(), 0);
    assert.equal(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json, legacySnapshot);
    db.sqlite.exec('DROP TRIGGER test_fail_direct_resolution_insert');

    insert.run(publicRef, directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 1);
    const resolution = db.sqlite.prepare('SELECT * FROM society_payment_legacy_destination_resolutions WHERE public_ref=?').get(publicRef);
    const audit = db.sqlite.prepare(`SELECT * FROM society_payment_audit
      WHERE record_type='payment_legacy_destination_resolution' AND record_id=?`).get(resolution.public_ref);
    assert.ok(resolution && audit);
    assert.equal(auditCount(), 1);
    assert.equal(auditCountForObligation(), 1);
    assert.equal(audit.scope_id, prior.scope_id);
    assert.equal(audit.actor_member_profile_id, 1);
    assert.equal(audit.action, action);
    assert.equal(audit.outcome, 'succeeded');
    assert.equal(JSON.parse(audit.after_json).obligationId, directAuditObligationId);
    assert.equal(JSON.parse(audit.after_json).resolutionRef, resolution.public_ref);
    assert.equal(JSON.parse(audit.after_json).resolutionVersion, 1);
    assert.equal(JSON.parse(audit.after_json).decision, 'resolved');
    assert.deepEqual(JSON.parse(audit.after_json).evidenceRefs, [{ type: 'direct_submission', submissionId: directSubmission.id, assignmentId }]);
    assert.equal(audit.after_json.includes('accountIdentifierCiphertext'), false);
    assert.equal(audit.after_json.includes('0551234400'), false);
    assert.equal(JSON.parse(db.sqlite.prepare('SELECT destination_snapshot_json FROM society_payment_obligations WHERE id=?').get(directAuditObligationId).destination_snapshot_json).status, 'captured');

    const countBeforeRejectedInsert = auditCount();
    assert.throws(() => insert.run('LDR-DIRECT-SQL-INVALID-ACTOR-0001', directAuditObligationId, prior.destination_snapshot_json, evidenceRefs, 2), /Legacy destination resolution is unauthorized/);
    assert.equal(auditCount(), countBeforeRejectedInsert);
    assert.throws(() => db.sqlite.prepare(`INSERT INTO society_payment_audit
      (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome)
      VALUES ('member', 1, ?, ?, 'payment_legacy_destination_resolution', ?, 'succeeded')`)
      .run(action, prior.scope_id, resolution.public_ref), /UNIQUE constraint failed/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_legacy_destination_resolutions SET reason='tampered resolution' WHERE id=?").run(resolution.id), /append-only/);
    assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_legacy_destination_resolutions WHERE id=?').run(resolution.id), /append-only/);
    assert.throws(() => db.sqlite.prepare("UPDATE society_payment_audit SET action='tampered' WHERE id=?").run(audit.id), /append-only/);
    assert.throws(() => db.sqlite.prepare('DELETE FROM society_payment_audit WHERE id=?').run(audit.id), /append-only/);
    assert.equal(directPayerLinkId > 0, true);
  });

  await check('Mobile Money direct submission requires its own actual-currency reviewer attestation', async () => {
    const createdRequest = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'mobile-money-request-0000001' },
      body: { scopeId: classScope, title: 'Mobile Money contribution', purposeKey: 'class_fee', amountMinor: 250, currency: 'GHS',
        approvedChannels: ['mobile_money'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }] },
    });
    assert.equal(createdRequest.status, 200);
    const request = (await jsonResponse(createdRequest)).data;
    const obligation = await db.prepare('SELECT id FROM society_payment_obligations WHERE request_id=? LIMIT 1').bind(request.id).first();
    const submitted = await apiCall(`/api/society-payments/obligations/${obligation.id}/direct-submissions`, {
      method: 'POST', studentSession: studentToken, headers: { 'Idempotency-Key': 'mobile-money-submission-0001' },
      body: { channel: 'mobile_money', receivingAccountId: mobileMoneyAccount.id, transactionReference: 'MM-REF-33-001', amountClaimedMinor: 250 },
    });
    assert.equal(submitted.status, 200);
    const submission = (await jsonResponse(submitted)).data;
    const reviewed = await apiCall(`/api/society-payments/direct-submissions/${submission.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: 250, actualCurrency: 'GHS', actualTransactionReference: 'MM-REF-33-001', reviewSource: 'mobile_money_statement' },
    });
    assert.equal(reviewed.status, 200);
    const record = await db.prepare("SELECT status, currency FROM society_payment_records WHERE direct_submission_id=?").bind(submission.id).first();
    assert.equal(record.status, 'confirmed');
    assert.equal(record.currency, 'GHS');
  });

  await check('confirmation notifies the payer and receipt is available only to payer', async () => {
    const receipt = await apiCall(`/api/society-payments/payments/${(await db.prepare('SELECT id FROM society_payment_records WHERE direct_submission_id=?').bind(submission33.id).first()).id}/receipt`, { studentSession: studentToken });
    assert.equal(receipt.status, 200);
    const receiptData = (await jsonResponse(receipt)).data.receipt;
    assert.match(receiptData.publicRef, /^RCPT-/);
    assert.equal(receiptData.snapshot.amountMinor, 1000);
    assert.equal(JSON.stringify(receiptData).includes('0551234400'), false);
    const paymentId = (await db.prepare('SELECT id FROM society_payment_records WHERE direct_submission_id=?').bind(submission33.id).first()).id;
    const denied = await apiCall(`/api/society-payments/payments/${paymentId}/receipt`, { token: reviewerBearer });
    assert.equal(denied.status, 403);
    assert.ok(await db.prepare("SELECT id FROM cgm_student_notifications WHERE student_id=33 AND title='Society payment confirmed' LIMIT 1").first());
  });

  let rejectedSubmission;
  let resubmitted44;
  await check('rejected submission can only be resubmitted with explicit lineage and a new unique reference', async () => {
    const created = await apiCall(`/api/society-payments/obligations/${obligation44}/direct-submissions`, {
      method: 'POST', studentSession: student44Token, headers: { 'Idempotency-Key': 'direct-rejected-submission-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'BNK-REJECT-44', amountClaimedMinor: 1000 },
    });
    rejectedSubmission = (await jsonResponse(created)).data;
    const rejection = await apiCall(`/api/society-payments/direct-submissions/${rejectedSubmission.id}/review`, {
      method: 'POST', token: reviewerBearer, body: { decision: 'reject', reason: 'The actual bank account has no matching transfer.' },
    });
    assert.equal(rejection.status, 200);
    const duplicate = await apiCall(`/api/society-payments/obligations/${obligation44}/direct-submissions`, {
      method: 'POST', studentSession: student44Token, headers: { 'Idempotency-Key': 'direct-rejected-duplicate-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'BNK-REJECT-44', amountClaimedMinor: 1000 },
    });
    assert.equal(duplicate.status, 409);
    const resubmitted = await apiCall(`/api/society-payments/obligations/${obligation44}/direct-submissions`, {
      method: 'POST', studentSession: student44Token, headers: { 'Idempotency-Key': 'direct-resubmitted-reference-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'BNK-RESUB-44', amountClaimedMinor: 1000, previousSubmissionId: rejectedSubmission.id },
    });
    assert.equal(resubmitted.status, 200);
    const linked = (await jsonResponse(resubmitted)).data;
    resubmitted44 = linked;
    assert.ok(await db.prepare('SELECT submission_id FROM society_direct_payment_resubmissions WHERE submission_id=? AND previous_submission_id=?').bind(linked.id, rejectedSubmission.id).first());
  });

  await check('pending external payment remains reviewable when its request closes', async () => {
    const closed = await apiCall(`/api/society-payments/requests/${requestResult.id}/status`, { method: 'PATCH', token: adminBearer, body: { status: 'closed' } });
    assert.equal(closed.status, 200);
    const result = await apiCall(`/api/society-payments/direct-submissions/${resubmitted44.id}/review`, {
      method: 'POST', token: reviewerBearer,
      body: { decision: 'approve', actualAmountMinor: 1000, actualCurrency: 'GHS', actualTransactionReference: 'BNK-RESUB-44', reviewSource: 'bank_statement' },
    });
    assert.equal(result.status, 200);
    assert.equal((await jsonResponse(result)).data.status, 'verified');
    assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM society_payment_allocations a JOIN society_payment_records p ON p.id=a.payment_id WHERE p.direct_submission_id=?").bind(resubmitted44.id).first().then((row) => Number(row.count)), 1);
  });

  await check('PHANTOM payer cannot review their own submission and payer-paid fees remain disabled', async () => {
    await service.assignReceivingAccountToScope(db, phantom, { scopeId: societyScope, receivingAccountId: createdAccount.id });
    const donation = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'society-donation-request-key-01' },
      body: { scopeId: societyScope, title: 'Voluntary Society donation', purposeKey: 'donation', amountMinor: 250, currency: 'GHS', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'member', id: 2 }] },
    });
    const sponsorship = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'society-sponsorship-request-key-01' },
      body: { scopeId: societyScope, title: 'Society sponsorship pledge', purposeKey: 'sponsorship', amountMinor: 500, currency: 'GHS', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'member', id: 3 }] },
    });
    assert.equal(donation.status, 200);
    assert.equal(sponsorship.status, 200);
    assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM society_payment_request_policies WHERE purpose_key IN ('donation','sponsorship')").first().then((row) => Number(row.count)), 2);
    const societyRequest = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'society-membership-request-key-01' },
      body: { scopeId: societyScope, title: 'Society membership fee', purposeKey: 'membership_fee', amountMinor: 500, currency: 'GHS', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'member', id: 1 }] },
    });
    assert.equal(societyRequest.status, 200);
    const wrongFee = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'society-fee-request-key-0001' },
      body: { scopeId: societyScope, title: 'Payer surcharge', purposeKey: 'donation', amountMinor: 500, currency: 'GHS', feeTreatment: 'payer_pays', approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'member', id: 1 }] },
    });
    assert.equal(wrongFee.status, 400);
    assert.equal((await jsonResponse(wrongFee)).code, 'UNSUPPORTED_FEE_TREATMENT');
    const phantomObligations = await apiCall('/api/society-payments/obligations', { token: phantomBearer });
    const own = (await jsonResponse(phantomObligations)).data.obligations.find((item) => item.title === 'Society membership fee');
    const submitted = await apiCall(`/api/society-payments/obligations/${own.id}/direct-submissions`, {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'phantom-own-submission-key-0001' },
      body: { channel: 'bank_transfer', receivingAccountId: createdAccount.id, transactionReference: 'PHANTOM-SELF-1', amountClaimedMinor: 500 },
    });
    const pending = (await jsonResponse(submitted)).data;
    const selfReview = await apiCall(`/api/society-payments/direct-submissions/${pending.id}/review`, {
      method: 'POST', token: phantomBearer, body: { decision: 'reject', reason: 'test self-review denial' },
    });
    assert.equal(selfReview.status, 403);
    assert.equal((await jsonResponse(selfReview)).code, 'SELF_APPROVAL_FORBIDDEN');
  });

  await check('obligation snapshots survive assignment revocation, reassignment, and account retirement', async () => {
    const priorRequestResponse = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'before-reassignment-obligation-0001' },
      body: { scopeId: classScope, title: 'Original destination snapshot', purposeKey: 'class_fee', amountMinor: 100, currency: 'GHS',
        approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }] },
    });
    assert.equal(priorRequestResponse.status, 200);
    const priorRequestId = (await jsonResponse(priorRequestResponse)).data.id;
    const priorObligation = await db.prepare('SELECT id FROM society_payment_obligations WHERE request_id=? LIMIT 1').bind(priorRequestId).first();
    const originalAssignment = await db.prepare("SELECT id FROM society_scope_receiving_accounts WHERE scope_id=? AND receiving_account_id=? AND status='active' LIMIT 1")
      .bind(classScope, createdAccount.id).first();
    assert.ok(originalAssignment);
    assert.equal(await service.revokeReceivingAccountFromScope(db, phantom, Number(originalAssignment.id), 'snapshot reassignment regression'), true);
    const reassigned = await apiCall(`/api/society-payments/receiving-accounts/${unassignedAccount.id}/scopes`, {
      method: 'POST', token: phantomBearer, body: { scopeId: classScope },
    });
    assert.equal(reassigned.status, 200);
    const reassignedRequestResponse = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'after-reassignment-obligation-0001' },
      body: { scopeId: classScope, title: 'Reassigned destination snapshot', purposeKey: 'class_fee', amountMinor: 100, currency: 'GHS',
        approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }] },
    });
    assert.equal(reassignedRequestResponse.status, 200);
    const reassignedRequestId = (await jsonResponse(reassignedRequestResponse)).data.id;
    const reassignedObligation = await db.prepare('SELECT id FROM society_payment_obligations WHERE request_id=? LIMIT 1').bind(reassignedRequestId).first();
    const oldDestination = await apiCall(`/api/society-payments/obligations/${priorObligation.id}/destinations?channel=bank_transfer`, { studentSession: studentToken });
    assert.equal(oldDestination.status, 200);
    assert.equal((await jsonResponse(oldDestination)).data.destinations[0].accountIdentifier, '0551234400');
    const newDestination = await apiCall(`/api/society-payments/obligations/${reassignedObligation.id}/destinations?channel=bank_transfer`, { studentSession: studentToken });
    assert.equal(newDestination.status, 200);
    assert.equal((await jsonResponse(newDestination)).data.destinations[0].accountIdentifier, '0559991122');

    const retired = await apiCall(`/api/society-payments/receiving-accounts/${unassignedAccount.id}/status`, { method: 'PATCH', token: phantomBearer, body: { status: 'deactivated' } });
    assert.equal(retired.status, 200);
    assert.equal(await service.hasAssignedReceivingAccount(db, { scopeId: classScope, receivingAccountId: unassignedAccount.id, channel: 'bank_transfer', currency: 'GHS' }), false);
    const reactivate = await apiCall(`/api/society-payments/receiving-accounts/${unassignedAccount.id}/status`, { method: 'PATCH', token: phantomBearer, body: { status: 'active' } });
    assert.equal(reactivate.status, 409);
    const retiredSnapshotDestination = await apiCall(`/api/society-payments/obligations/${reassignedObligation.id}/destinations?channel=bank_transfer`, { studentSession: studentToken });
    assert.equal(retiredSnapshotDestination.status, 200);
    assert.equal((await jsonResponse(retiredSnapshotDestination)).data.destinations[0].accountIdentifier, '0559991122');
    const newRequest = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'retired-account-new-obligation-0001' },
      body: { scopeId: classScope, title: 'No retired account', purposeKey: 'class_fee', amountMinor: 100, currency: 'GHS',
        approvedChannels: ['bank_transfer'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }] },
    });
    assert.equal(newRequest.status, 400);
    assert.equal((await jsonResponse(newRequest)).code, 'NO_APPROVED_DESTINATION');
  });

  await check('gateway request, initialization, restore, verification, recovery, webhook, and reconciliation stay blocked', async () => {
    let syntheticVerifierCalls = 0;
    const fabricatedEnv = { ...apiEnv, __syntheticRestoreManifestVerifier: async () => {
      syntheticVerifierCalls += 1;
      return { status: 'verified', epoch: 1, outstandingIntentsReconciled: true, manifestId: 'forged-manifest' };
    } };
    await assert.rejects(providerWorkflow.assertGatewayRestoreClearance(fabricatedEnv), /Gateway initialization is blocked/);
    assert.equal(syntheticVerifierCalls, 0, 'synthetic callback is never invoked or accepted');
    await assert.rejects(providerWorkflow.createGatewayAttempt(fabricatedEnv, student, {
      obligationId: 2, profileId: 1, mode: 'test', idempotencyKey: 'blocked-test-gateway-attempt-001',
    }, provider.createSyntheticTestProvider().registry), /blocked until an isolated settlement authority/);
    await assert.rejects(providerWorkflow.verifyGatewayAttempt(fabricatedEnv, student, 1,
      provider.createSyntheticTestProvider().registry), /blocked until an isolated settlement authority/);
    await assert.rejects(providerWorkflow.recoverGatewayInitialization(fabricatedEnv, phantom, 1,
      provider.createSyntheticTestProvider().registry), /blocked until an isolated settlement authority/);
    await assert.rejects(providerWorkflow.handleProviderWebhook(fabricatedEnv, {
      profileRef: 'MP-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', mode: 'test', configVersion: 1,
      rawBody: new Uint8Array(), signature: 'fabricated',
    }, provider.createSyntheticTestProvider().registry), /blocked until an isolated settlement authority/);
    await assert.rejects(providerWorkflow.reconcileProviderAttempt(fabricatedEnv, phantom, 1,
      provider.createSyntheticTestProvider().registry), /blocked until an isolated settlement authority/);

    const gatewayRequest = await apiCall('/api/society-payments/requests', {
      method: 'POST', token: phantomBearer, headers: { 'Idempotency-Key': 'blocked-gateway-request-0001' },
      body: { scopeId: classScope, title: 'Blocked gateway request', purposeKey: 'class_fee', amountMinor: 100,
        currency: 'GHS', approvedChannels: ['gateway'], eligiblePayers: [{ kind: 'cgm_student', id: 33 }] },
    });
    assert.equal(gatewayRequest.status, 503);
    assert.equal((await jsonResponse(gatewayRequest)).code, 'GATEWAY_SETTLEMENT_UNAVAILABLE');
    const gatewayAttemptRoute = await apiCall('/api/society-payments/obligations/1/gateway-attempts', { method: 'POST' });
    assert.equal(gatewayAttemptRoute.status, 503);
    assert.equal((await jsonResponse(gatewayAttemptRoute)).code, 'GATEWAY_SETTLEMENT_UNAVAILABLE');
  });

  await check('test-only provider factory remains non-dispatchable and cannot grant payment authority', () => {
    const mock = provider.createSyntheticTestProvider();
    assert.equal(mock.invoke, undefined);
    assert.throws(() => mock.adapter.initialize({ mode: 'test' }, {}), /blocked until an isolated settlement authority/);
    assert.throws(() => mock.adapter.verifyTransaction('ref', { mode: 'test' }, {}), /blocked until an isolated settlement authority/);
  });

  await check('complete ensureSchema v13-to-v14 orchestration preserves ledger rows, does not stamp failure, and retries safely', async () => {
    const guardName = 'trg_sp_attempt_no_replace_conflict';
    const stale = `CREATE TRIGGER ${guardName} BEFORE INSERT ON society_payment_attempts
      BEGIN SELECT RAISE(ABORT, 'stale attempt guard'); END`;
    const cgmColumns = new Set(db.sqlite.prepare('PRAGMA table_info(cgm_students)').all().map((column) => column.name));
    if (!cgmColumns.has('passkey_sequence')) db.sqlite.exec('ALTER TABLE cgm_students ADD COLUMN passkey_sequence INTEGER');
    const roleColumns = new Set(db.sqlite.prepare('PRAGMA table_info(roles)').all().map((column) => column.name));
    if (!roleColumns.has('name')) db.sqlite.exec("ALTER TABLE roles ADD COLUMN name TEXT NOT NULL DEFAULT ''");
    if (!roleColumns.has('description')) db.sqlite.exec("ALTER TABLE roles ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    if (!roleColumns.has('is_system')) db.sqlite.exec('ALTER TABLE roles ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0');
    const profileColumns = new Set(db.sqlite.prepare('PRAGMA table_info(member_profiles)').all().map((column) => column.name));
    if (!profileColumns.has('updated_at')) db.sqlite.exec('ALTER TABLE member_profiles ADD COLUMN updated_at TEXT');
    const memberColumns = new Set(db.sqlite.prepare('PRAGMA table_info(members)').all().map((column) => column.name));
    if (!memberColumns.has('phone')) db.sqlite.exec('ALTER TABLE members ADD COLUMN phone TEXT');
    if (!memberColumns.has('phone_login_key')) db.sqlite.exec('ALTER TABLE members ADD COLUMN phone_login_key TEXT');
    if (!memberColumns.has('points')) db.sqlite.exec('ALTER TABLE members ADD COLUMN points INTEGER NOT NULL DEFAULT 0');
    if (!memberColumns.has('level')) db.sqlite.exec("ALTER TABLE members ADD COLUMN level TEXT NOT NULL DEFAULT 'Pharmacy Technologist'");
    const codenameColumns = new Set(db.sqlite.prepare('PRAGMA table_info(codenames)').all().map((column) => column.name));
    if (!codenameColumns.has('reserved_note')) db.sqlite.exec('ALTER TABLE codenames ADD COLUMN reserved_note TEXT');
    if (!codenameColumns.has('pool')) db.sqlite.exec("ALTER TABLE codenames ADD COLUMN pool TEXT NOT NULL DEFAULT 'member'");
    if (!codenameColumns.has('status')) db.sqlite.exec("ALTER TABLE codenames ADD COLUMN status TEXT NOT NULL DEFAULT 'available'");
    if (!codenameColumns.has('normalized_name')) db.sqlite.exec("ALTER TABLE codenames ADD COLUMN normalized_name TEXT NOT NULL DEFAULT ''");
    if (!codenameColumns.has('updated_at')) db.sqlite.exec("ALTER TABLE codenames ADD COLUMN updated_at TEXT DEFAULT CURRENT_TIMESTAMP");
    db.sqlite.exec(`DROP TRIGGER IF EXISTS ${guardName}`);
    db.sqlite.exec(stale);
    db.sqlite.prepare('UPDATE society_payment_schema_version SET version=13 WHERE id=1').run();
    const financial = () => db.sqlite.prepare(`SELECT
      (SELECT COUNT(*) FROM society_payment_records) AS payment_count,
      (SELECT COALESCE(SUM(amount_minor),0) FROM society_payment_records) AS payment_total,
      (SELECT COUNT(*) FROM society_payment_allocations) AS allocation_count,
      (SELECT COALESCE(SUM(amount_minor),0) FROM society_payment_allocations) AS allocation_total`).get();
    const financialBefore = { ...financial() };
    const originalBatch = db.batch.bind(db);
    let injected = false;
    db.batch = async (statements) => {
      if (statements.some((statement) => statement.sql === `DROP TRIGGER IF EXISTS ${guardName}`)) {
        injected = true;
        throw new Error('injected full-orchestrator trigger-pair failure');
      }
      return originalBatch(statements);
    };
    delete globalThis.__codeRxSchemaReady;
    delete globalThis.__codeRxSchemaReadyPromise;
    try {
      await platformSchema.ensureSchema({ DB: db, JWT_SECRET: secret });
    } finally { db.batch = originalBatch; }
    assert.equal(injected, true, 'ensureSchema reached the failed required trigger replacement pair');
    assert.equal(Number(db.sqlite.prepare('SELECT version FROM society_payment_schema_version WHERE id=1').get().version), 13,
      'failed trigger replacement does not advance the Society Payments version marker');
    await assert.rejects(service.assertSocietyPaymentSchemaReady(db), service.PaymentSchemaNotReadyError,
      'application readiness remains closed after orchestration failure');
    assert.equal(paymentTriggers.normalizeSqliteTriggerDefinition(
      db.sqlite.prepare('SELECT sql FROM sqlite_master WHERE type=\'trigger\' AND name=?').get(guardName)?.sql),
    paymentTriggers.normalizeSqliteTriggerDefinition(stale), 'the SQLite fixture retains the old trigger after injected pair failure');
    assert.deepEqual({ ...financial() }, financialBefore, 'failed migration preserves payment and allocation rows and totals');

    delete globalThis.__codeRxSchemaReady;
    delete globalThis.__codeRxSchemaReadyPromise;
    await platformSchema.ensureSchema({ DB: db, JWT_SECRET: secret });
    assert.equal(Number(db.sqlite.prepare('SELECT version FROM society_payment_schema_version WHERE id=1').get().version),
      paymentSchema.SOCIETY_PAYMENT_SCHEMA_VERSION, 'successful retry stamps the required trigger version');
    await service.assertSocietyPaymentSchemaReady(db);
    assert.deepEqual({ ...financial() }, financialBefore, 'retry preserves payment and allocation rows and totals');
    delete globalThis.__codeRxSchemaReady;
    delete globalThis.__codeRxSchemaReadyPromise;
  });

  console.log(`\n${assertions} Society payment-domain assertions passed.`);
  db.close();
} finally {
  rmSync(outputDir, { recursive: true, force: true });
}
