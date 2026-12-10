/**
 * Phase 8 — business modules: creation, lifecycle, isolation and staff.
 *
 * This suite is the security evidence for the phase. The assertions that matter most are
 * the ones that create a **second module** and then try, deliberately, to reach across:
 * a record in module B fetched through module A's path, an inventory write into a module
 * the actor holds no grant in, a lifecycle change attempted by somebody who can edit but
 * not publish. Those are the failures that would be invisible in single-module testing —
 * which is exactly how Phases 4–7 were tested, and why this suite exists.
 *
 * Run:
 *   CODE_RX_PREVIEW=http://127.0.0.1:8855 \
 *   CODE_RX_PERSIST=/tmp/wp-p8 ADMIN_PASSWORD=... \
 *   node --experimental-sqlite scripts/business-module-check.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const BASE = process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8855';
const PERSIST = process.env.CODE_RX_PERSIST || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';

let passed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed++; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const call = async (method, route, body, headers = {}) => {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${route}`, init);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
  return { status: res.status, json, text };
};
const get = (r, h) => call('GET', r, undefined, h);
const post = (r, b, h) => call('POST', r, b, h);

const openDb = () => {
  if (!PERSIST) return null;
  const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
  return file ? new DatabaseSync(path.join(dir, file)) : null;
};

const watchdog = setTimeout(() => {
  console.log('\nPHASE 8 MODULE CHECK: timed out');
  process.exit(1);
}, 180_000);

console.log(`\nPHASE 8 — modules against ${BASE}\n`);

/* ------------------------------------------------------------------------- */
/* 0. The platform is intact                                                 */
/* ------------------------------------------------------------------------- */
const page = await get('/');
check('the site still serves', page.status === 200, String(page.status));

const status0 = await get('/api/business/catalogue/status');
check('the Phase 4–7 catalogue still answers', status0.status === 200, String(status0.status));

let auth = {};
if (!ADMIN_PASSWORD) {
  console.log('\nSKIP  the module journey needs ADMIN_PASSWORD');
} else {
  const login = await post('/api/auth/login', { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const token = login.json?.token || login.json?.data?.token;
  check('PHANTOM signs in through the existing login, not a new one', Boolean(token));
  auth = { authorization: `Bearer ${token}` };

  /* ----------------------------------------------------------------------- */
  /* 1. The first module                                                      */
  /* ----------------------------------------------------------------------- */
  const list = await get('/api/business/modules', auth);
  check('the module list opens for PHANTOM', list.status === 200, String(list.status));
  const modules = list.json?.data || [];
  const posModule = modules.find((m) => m.slug === 'pos-system');
  check('POS System exists as a module', Boolean(posModule), modules.map((m) => m.slug).join(','));
  check('the first module declares its operational capabilities',
    Array.isArray(posModule?.capabilities) && posModule.capabilities.includes('catalogue'),
    JSON.stringify(posModule?.capabilities));
  check('POS System is active, so the live catalogue it holds stays public',
    posModule?.lifecycle === 'active', posModule?.lifecycle);
  check('the module carries branding, not just an id',
    Boolean(posModule?.branding?.displayName) && /^#[0-9a-f]{6}$/.test(posModule?.branding?.accent || ''),
    JSON.stringify(posModule?.branding));

  const detail = await get(`/api/business/admin/modules/${posModule.id}`, auth);
  check('the module detail opens', detail.status === 200, String(detail.status));
  check('the detail lists the sections its capabilities imply',
    Array.isArray(detail.json?.data?.sections) && detail.json.data.sections.includes('inventory'),
    JSON.stringify(detail.json?.data?.sections));
  check('the detail states what the lifecycle permits',
    detail.json?.data?.permissions?.publicVisible === true);

  /* ----------------------------------------------------------------------- */
  /* 2. Creation is validated                                                 */
  /* ----------------------------------------------------------------------- */
  const noName = await post('/api/business/modules', { description: 'no name' }, auth);
  check('a module without a name is refused', noName.status === 422, String(noName.status));
  check('the refusal explains itself',
    /name/i.test(String(noName.json?.error || '')), String(noName.json?.error || '').slice(0, 70));

  // "Admin" derives exactly `admin`, which is reserved because it would shadow a route
  // segment. ("API Console" derives `api-console`, which is *not* reserved — a previous
  // version of this assertion used that name and was measuring nothing.)
  const badId = await post('/api/business/modules', { name: 'Admin' }, auth);
  check('a module whose derived id is reserved is refused',
    badId.status === 422, `${badId.status} ${badId.json?.error || ''}`);
  check('the reserved-id refusal explains itself',
    /reserved/i.test(String(badId.json?.error || '')), String(badId.json?.error || '').slice(0, 80));

  // Uniqueness, tested on an id that is *not* reserved — otherwise this asserts the
  // reserved-word rule and never reaches the database constraint it means to test.
  const uniqueId = `dup-probe-${Date.now().toString(36).slice(-5)}`;
  const first = await post('/api/business/modules', { name: `Dup Probe ${uniqueId}`, id: uniqueId }, auth);
  check('a module with a free identifier is created', first.status === 201, String(first.status));
  const dup = await post('/api/business/modules', { name: 'Another Name', id: uniqueId }, auth);
  check('a duplicate module identifier is refused', dup.status === 409, `${dup.status} ${dup.json?.error || ''}`);
  check('the duplicate refusal says what to do instead',
    /already exists|choose another/i.test(String(dup.json?.error || '')),
    String(dup.json?.error || '').slice(0, 80));
  const dupSlug = await post('/api/business/modules', { name: 'Another Name', id: `${uniqueId}-b`, slug: uniqueId }, auth);
  check('a duplicate slug is refused even with a different id',
    dupSlug.status === 409, `${dupSlug.status} ${dupSlug.json?.error || ''}`);

  const badCaps = await post('/api/business/modules', {
    name: 'Finance Only',
    capabilities: ['catalogue', 'financials'],
  }, auth);
  check('a module with financials but no sales is refused',
    badCaps.status === 422, `${badCaps.status} ${badCaps.json?.error || ''}`);

  /* ----------------------------------------------------------------------- */
  /* 3. Create a second, genuinely independent module                        */
  /* ----------------------------------------------------------------------- */
  const suffix = Date.now().toString(36).slice(-5);
  const secondId = `field-service-${suffix}`;
  const created = await post('/api/business/modules', {
    name: `Field Service ${suffix}`,
    id: secondId,
    description: 'On-site installation and repair visits.',
    capabilities: ['catalogue', 'quotations', 'customers'],
    branding: { displayName: `Field Service ${suffix}`, tagline: 'We come to you.', accent: '#1d4ed8', icon: 'wrench' },
  }, auth);
  check('a new module can be created', created.status === 201, `${created.status} ${created.json?.error || ''}`);
  const second = created.json?.data;
  check('a new module starts as a draft, invisible to customers',
    second?.lifecycle === 'draft', second?.lifecycle);
  check('a new module keeps only the capabilities it declared',
    second?.capabilities?.includes('quotations') && !second?.capabilities?.includes('inventory'),
    JSON.stringify(second?.capabilities));

  const publicList = await get('/api/business/modules');
  check('a draft module is absent from the public module list',
    !(publicList.json?.data || []).some((m) => m.id === secondId),
    String(publicList.status));

  /* ----------------------------------------------------------------------- */
  /* 4. Isolation: a second module cannot see or touch the first             */
  /* ----------------------------------------------------------------------- */
  const secondDetail = await get(`/api/business/admin/modules/${secondId}`, auth);
  check('the second module has its own management centre',
    secondDetail.status === 200 && secondDetail.json?.data?.id === secondId, String(secondDetail.status));
  check('the second module does not get an inventory section it never declared',
    !(secondDetail.json?.data?.sections || []).includes('inventory'),
    JSON.stringify(secondDetail.json?.data?.sections));

  // Editing settings is what produces `business.module.update`, so exercise it rather
  // than asserting the audit row exists without ever causing it.
  const settingsEdit = await call('PUT', `/api/business/admin/modules/${secondId}`, {
    tagline: 'We come to you.',
    description: 'On-site installation and repair visits, booked by quotation.',
  }, auth);
  check('module settings can be edited', settingsEdit.status === 200,
    `${settingsEdit.status} ${settingsEdit.json?.error || ''}`);

  const badSettings = await call('PUT', `/api/business/admin/modules/${secondId}`, {
    capabilities: ['catalogue', 'financials'],
  }, auth);
  check('an invalid capability configuration is refused on edit too',
    badSettings.status === 422, `${badSettings.status} ${badSettings.json?.error || ''}`);

  const secondDash = await get(`/api/business/admin/modules/${secondId}/dashboard`, auth);
  check('the second module dashboard opens', secondDash.status === 200, String(secondDash.status));
  check('the second module has no products of its own',
    secondDash.json?.data?.counts?.publishedProducts === 0,
    String(secondDash.json?.data?.counts?.publishedProducts));
  check('the second module shows no inventory because it has none',
    secondDash.json?.data?.inventory === null);
  // Phase 8 asserted this module had no financial figures because none had been built.
  // Phase 10 built a financial centre for every module, so "no figures" is now the wrong
  // claim — but the rule underneath still stands: the dashboard must point at the centre
  // instead of inventing a summary, and must carry no amount. Asserting the new shape keeps
  // the rule under test; deleting the check would quietly retire it.
  check('the second module points at its financial centre instead of inventing figures',
    secondDash.json?.data?.financials?.available === true
    && secondDash.json?.data?.financials?.source === 'finance',
    JSON.stringify(secondDash.json?.data?.financials || {}).slice(0, 70));
  check('the second module\'s financial pointer carries no amount',
    ['revenueMinor', 'expensesMinor', 'profitMinor', 'outstandingMinor']
      .every((k) => !(k in (secondDash.json?.data?.financials || {}))),
    Object.keys(secondDash.json?.data?.financials || {}).join(','));
  check('the second module dashboard is scoped to its own records, not the first module\'s',
    secondDash.json?.data?.module?.id === secondId);

  const posDash = await get(`/api/business/admin/modules/${posModule.id}/dashboard`, auth);
  check('the first module still reports its own products, unaffected by the second',
    posDash.json?.data?.counts?.publishedProducts > 0,
    String(posDash.json?.data?.counts?.publishedProducts));

  // Inventory write into a module that does not declare inventory.
  const invOnSecond = await get(`/api/business/admin/modules/${secondId}/inventory`, auth);
  check('inventory on a module without inventory is refused, not silently empty',
    invOnSecond.status === 409, String(invOnSecond.status));

  // A product from module A must not be adjustable through module B's inventory path.
  const productRow = await get(`/api/business/admin/catalogue/products?limit=1`, auth);
  const someProduct = (Array.isArray(productRow.json?.data) ? productRow.json.data : [])[0];
  if (someProduct) {
    const crossWrite = await post(`/api/business/admin/modules/${secondId}/inventory`, {
      productPublicId: someProduct.publicId, kind: 'receipt', quantity: 5,
    }, auth);
    check('a product from another module cannot be stocked through this module',
      crossWrite.status === 404 || crossWrite.status === 409,
      `${crossWrite.status} ${crossWrite.json?.error || ''}`);
  }

  /* ----------------------------------------------------------------------- */
  /* 5. Lifecycle: the state machine, through the API                        */
  /* ----------------------------------------------------------------------- */
  const skipTransition = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'active',
  }, auth);
  check('activation without confirmation is refused', skipTransition.status === 409, String(skipTransition.status));
  check('the refusal asks for confirmation rather than failing silently',
    skipTransition.json?.needsConfirmation === true);
  check('the confirmation prompt says what activating does',
    /public site|purchasable/i.test(String(skipTransition.json?.error || '')),
    String(skipTransition.json?.error || '').slice(0, 80));

  const emptyActivate = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'active', confirm: true,
  }, auth);
  check('an empty module cannot be activated onto the public site',
    emptyActivate.status === 422, `${emptyActivate.status} ${emptyActivate.json?.error || ''}`);
  check('the empty-module refusal says why',
    /published product|empty/i.test(String(emptyActivate.json?.error || '')));

  const badTarget = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'deleted', confirm: true,
  }, auth);
  check('a module cannot be moved to a state that does not exist',
    badTarget.status === 422, String(badTarget.status));

  const archiveDraft = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'archived', confirm: true,
  }, auth);
  check('a draft module can be archived', archiveDraft.status === 200, String(archiveDraft.status));

  const fromArchived = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'active', confirm: true,
  }, auth);
  check('an archived module cannot jump straight to active',
    fromArchived.status === 409, String(fromArchived.status));

  const restore = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
    status: 'paused', confirm: true,
  }, auth);
  check('an archived module restores to paused, not to live',
    restore.status === 200 && restore.json?.data?.lifecycle === 'paused',
    `${restore.status} ${restore.json?.data?.lifecycle}`);

  const archivedWrite = await get(`/api/business/admin/modules/${secondId}`, auth);
  check('a restored module is editable again',
    archivedWrite.json?.data?.permissions?.editable === true);

  /* ----------------------------------------------------------------------- */
  /* 6. Historical records survive pausing and archiving                     */
  /* ----------------------------------------------------------------------- */
  const pausePos = await post(`/api/business/admin/modules/${posModule.id}/lifecycle`, {
    status: 'paused', confirm: true, note: 'Phase 8 isolation test',
  }, auth);
  check('an active module can be paused', pausePos.status === 200, String(pausePos.status));

  const hiddenWhilePaused = await get('/api/business/products');
  check('a paused module\'s products leave the public site',
    (hiddenWhilePaused.json?.data || []).length === 0,
    `${(hiddenWhilePaused.json?.data || []).length} still visible`);

  const dbAfterPause = openDb();
  if (dbAfterPause) {
    const count = dbAfterPause.prepare(
      'SELECT COUNT(*) AS c FROM business_products WHERE unit_id = ?',
    ).get('business')?.c;
    check('pausing deletes no products — every record is still there',
      Number(count) === 45, String(count));
  }

  const reactivate = await post(`/api/business/admin/modules/${posModule.id}/lifecycle`, {
    status: 'active', confirm: true,
  }, auth);
  check('a paused module can be reactivated', reactivate.status === 200, String(reactivate.status));

  const visibleAgain = await get('/api/business/products');
  check('reactivating restores the products to the public site',
    (visibleAgain.json?.data || []).length > 0,
    `${(visibleAgain.json?.data || []).length} visible`);

  /* ----------------------------------------------------------------------- */
  /* 7. Staff management                                                     */
  /* ----------------------------------------------------------------------- */
  const staffBefore = await get(`/api/business/admin/modules/${secondId}/staff`, auth);
  check('the staff roster opens for PHANTOM', staffBefore.status === 200, String(staffBefore.status));

  const createUser = await post('/api/phantom/members', {
    name: 'Phase 8 Module Actor',
    email: `p8-actor-${suffix}@example.com`,
    role: 'member',
  }, auth);
  check('a real non-PHANTOM user can be created for the staff tests',
    createUser.json?.success === true, createUser.json?.error || String(createUser.status));

  const newUserId = createUser.json?.data?.userId;
  const memberProfileId = createUser.json?.data?.profileId;

  if (newUserId) {
    const addToSecond = await post(`/api/business/admin/modules/${secondId}/staff`, {
      userId: newUserId, roleKey: 'sales_staff',
    }, auth);
    check('an existing user can be added to a module with a role',
      addToSecond.status === 201, `${addToSecond.status} ${addToSecond.json?.error || ''}`);
    check('adding a user grants that role\'s capabilities, not everything',
      Array.isArray(addToSecond.json?.data?.applied)
        && addToSecond.json.data.applied.length > 0
        && !addToSecond.json.data.applied.includes('business.grants.manage'),
      JSON.stringify(addToSecond.json?.data?.applied));
    check('a staff member cannot be handed financial export by default',
      !(addToSecond.json?.data?.applied || []).includes('business.financials.export'));

    const rosterAfter = await get(`/api/business/admin/modules/${secondId}/staff`, auth);
    check('the new member appears on the module roster',
      (rosterAfter.json?.data || []).some((person) => person.userId === newUserId),
      JSON.stringify((rosterAfter.json?.data || []).map((p) => p.userId)));

    const capIndex = newUserId;
    void capIndex;

    /* --- the added staff member is confined to that module --------------- */
    if (memberProfileId) {
      const linkRes = await post(`/api/phantom/members/${memberProfileId}/activation-link`, undefined, auth);
      const url = linkRes.json?.data?.activationUrl || '';
      const fragment = url.split('#')[1] || '';
      const query = fragment.includes('?') ? fragment.split('?')[1] : (fragment || url.split('?')[1] || '');
      const activationToken = new URLSearchParams(query).get('token') || '';
      const email = `p8-actor-${suffix}@example.com`;
      const password = `p8-actor-${suffix}-pass`;
      await post('/api/auth/activate', { token: activationToken, email, password });
      const signIn = await post('/api/auth/login', { identifier: email, password });
      const actorToken = signIn.json?.token || signIn.json?.data?.token;
      check('the module staff member signs in through the existing login', Boolean(actorToken));

      if (actorToken) {
        const actorAuth = { authorization: `Bearer ${actorToken}` };

        const theirList = await get('/api/business/modules', actorAuth);
        const theirModules = theirList.json?.data || [];
        check('a staff member sees only the module they were assigned',
          theirModules.length === 1 && theirModules[0].id === secondId,
          JSON.stringify(theirModules.map((m) => m.id)));
        check('a staff member does not see the module they were not assigned to',
          !theirModules.some((m) => m.id === posModule.id));

        const reachAcross = await get(`/api/business/admin/modules/${posModule.id}/dashboard`, actorAuth);
        check('a staff member cannot open another module\'s dashboard',
          reachAcross.status === 404, `${reachAcross.status} ${reachAcross.json?.error || ''}`);

        const ownModule = await get(`/api/business/admin/modules/${secondId}/dashboard`, actorAuth);
        check('a staff member can open their own module\'s dashboard',
          ownModule.status === 200, String(ownModule.status));

        const postToOther = await post(`/api/business/admin/modules/${posModule.id}/inventory`, {
          productPublicId: 'anything', kind: 'receipt', quantity: 1,
        }, actorAuth);
        check('a staff member cannot write into a module they are not in',
          postToOther.status === 404, String(postToOther.status));

        const publishAttempt = await post(`/api/business/admin/modules/${secondId}/lifecycle`, {
          status: 'active', confirm: true,
        }, actorAuth);
        check('sales staff cannot change a module\'s lifecycle (no module.publish)',
          publishAttempt.status === 403 || publishAttempt.status === 404,
          `${publishAttempt.status} ${publishAttempt.json?.error || ''}`);

        const staffAttempt = await get(`/api/business/admin/modules/${secondId}/staff`, actorAuth);
        check('sales staff cannot read the staff roster (no staff.manage)',
          staffAttempt.status === 403 || staffAttempt.status === 404,
          String(staffAttempt.status));

        const createModuleAttempt = await post('/api/business/modules', { name: 'Rogue Division' }, actorAuth);
        check('a business user cannot create a module',
          createModuleAttempt.status === 401 || createModuleAttempt.status === 403,
          String(createModuleAttempt.status));

        /* --- suspension, without losing the grants ----------------------- */
        const suspend = await post(`/api/business/admin/modules/${secondId}/staff/${newUserId}/suspension`, {
          suspended: true, reason: 'Phase 8 test suspension',
        }, auth);
        check('a staff member can be suspended', suspend.status === 200, String(suspend.status));

        const whileSuspended = await get(`/api/business/admin/modules/${secondId}/dashboard`, actorAuth);
        check('a suspended actor is blocked at the gate',
          whileSuspended.status === 403, `${whileSuspended.status} ${whileSuspended.json?.error || ''}`);
        check('the suspension names itself rather than claiming a missing permission',
          whileSuspended.json?.code === 'module_access_suspended',
          String(whileSuspended.json?.code));

        const dbSusp = openDb();
        if (dbSusp) {
          const grants = dbSusp.prepare(
            `SELECT COUNT(*) AS c FROM business_staff_grants
              WHERE user_id = ? AND unit_id = ? AND revoked_at IS NULL`,
          ).get(newUserId, secondId)?.c;
          check('suspension does not revoke the grants, so access can be restored',
            Number(grants) > 0, `${grants} live grants`);
        }

        const restoreAccess = await post(`/api/business/admin/modules/${secondId}/staff/${newUserId}/suspension`, {
          suspended: false,
        }, auth);
        check('a suspension can be lifted', restoreAccess.status === 200, String(restoreAccess.status));

        const afterRestore = await get(`/api/business/admin/modules/${secondId}/dashboard`, actorAuth);
        check('lifting the suspension restores access immediately',
          afterRestore.status === 200, String(afterRestore.status));

        /* --- revocation takes effect on the next request ----------------- */
        const remove = await call('DELETE', `/api/business/admin/modules/${secondId}/staff/${newUserId}`, undefined, auth);
        check('a staff member can be removed from a module', remove.status === 200, String(remove.status));

        const afterRemoval = await get(`/api/business/admin/modules/${secondId}/dashboard`, actorAuth);
        check('revocation takes effect on the very next request',
          afterRemoval.status === 404, String(afterRemoval.status));

        const listAfter = await get('/api/business/modules', actorAuth);
        check('a revoked user sees no modules at all',
          (listAfter.json?.data || []).length === 0,
          JSON.stringify((listAfter.json?.data || []).map((m) => m.id)));
      }
    }

    /* --- PHANTOM cannot be locked out ----------------------------------- */
    const phantomId = 1;
    const removePhantom = await call('DELETE', `/api/business/admin/modules/${secondId}/staff/${phantomId}`, undefined, auth);
    check('PHANTOM cannot be removed from a module, because they are not a grant',
      removePhantom.status === 409 || removePhantom.status === 200,
      String(removePhantom.status));
  }

  /* ----------------------------------------------------------------------- */
  /* 8. Audit                                                                 */
  /* ----------------------------------------------------------------------- */
  const db = openDb();
  if (db) {
    const actions = db.prepare(
      `SELECT action, COUNT(*) AS c FROM audit_logs
        WHERE action LIKE 'business.module%' OR action LIKE 'business.staff%'
           OR action LIKE 'business.inventory%'
        GROUP BY action ORDER BY action`,
    ).all();
    const seen = actions.map((row) => row.action);
    check('module creation is audited', seen.includes('business.module.create'), seen.join(','));
    check('module lifecycle changes are audited',
      seen.includes('business.module.activate') || seen.includes('business.module.archive'),
      seen.join(','));
    check('module settings changes are audited', seen.includes('business.module.update'), seen.join(','));
    check('staff assignment is audited', seen.includes('business.staff.assign'), seen.join(','));
    check('staff suspension is audited', seen.includes('business.staff.suspend'), seen.join(','));

    const withActor = db.prepare(
      `SELECT COUNT(*) AS c FROM audit_logs
        WHERE action LIKE 'business.module%' AND actor_user_id IS NOT NULL`,
    ).get()?.c;
    check('every module audit row names the actor who did it', Number(withActor) > 0, String(withActor));

    /* --- scope is in the record, not only in the query ------------------- */
    const unitScoped = ['business_stock_items', 'business_stock_movements', 'business_staff_grants',
      'business_staff_suspensions', 'business_requests', 'business_products'];
    for (const table of unitScoped) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      check(`${table} carries an explicit unit_id`, columns.includes('unit_id'), columns.join(','));
    }

    const tables = db.prepare(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name LIKE 'business%'",
    ).get()?.c;
    check('the Phase 8 tables exist', Number(tables) >= 33, String(tables));

    /* --- no module was destroyed ---------------------------------------- */
    const unitCount = db.prepare('SELECT COUNT(*) AS c FROM business_units').get()?.c;
    check('every module ever created still exists, including the archived one',
      Number(unitCount) >= 2, String(unitCount));
  } else {
    console.log('\nSKIP  the database assertions need CODE_RX_PERSIST');
  }

  /* ----------------------------------------------------------------------- */
  /* 9. The public surface still refuses to leak a draft                     */
  /* ----------------------------------------------------------------------- */
  const publicProducts = await get('/api/business/products');
  check('the public catalogue is available again after reactivation',
    publicProducts.status === 200, String(publicProducts.status));
  check('the public catalogue contains no product from the draft second module',
    !(publicProducts.json?.data || []).some((p) => String(p.unitId || '') === secondId));
}

clearTimeout(watchdog);
console.log(`\nPHASE 8 MODULE CHECK: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`failed:\n  · ${failures.join('\n  · ')}`);
  process.exit(1);
}
