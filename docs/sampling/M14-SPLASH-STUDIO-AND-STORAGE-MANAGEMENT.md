# M14 — SAMPLING Splash Studio & PHANTOM Storage Management Centre

Status: **implemented on a branch, tested, not deployed.**
Start commit: `5f099e92c95fead3d2dcb4e2004ed3d0ec754565` (main, after M13 and the
student-portal entry point).
Branch: `arena/653eea25-code-rx`.

M13 (flexible team spinning) and the student-portal fix are untouched by this
milestone: no method, route, table, column or test belonging to them was
modified or removed.

---

## 1. What this milestone is

Two deliverables that share one idea — *state what is real and nothing else*:

1. **Splash Studio** — the presentation layer of a SAMPLING game: an intro and
   announcements, with four modes, six templates, a structured block editor, a
   desktop/mobile preview, a draft/publish split and immutable revisions.
2. **PHANTOM Storage Management Centre** — platform-wide storage control: what
   exists, who owns it, what it may grow to, what may safely be removed, and an
   honest statement about what the provider does not tell us.

Two boundaries are load-bearing and are enforced in code, not by convention:

* **Splash is presentation.** No Splash route can start, pause, end, draw, skip,
  claim, consign, invite or re-order anything. The editor has no control that
  could, and `scripts/m14-ui-tests.mjs` fails the build if one appears.
* **The registry is not the bucket.** Ownership and size live in D1; existence
  lives in R2. `reconcile()` exists because they can disagree.

---

## 2. The four Splash modes

| Mode | Introduction | Announcements | Notes |
| --- | --- | --- | --- |
| `INTRO_ONLY` | shown | hidden | A welcome, rules and highlights. |
| `ANNOUNCEMENTS_ONLY` | hidden | shown | For a game whose instructions live elsewhere. |
| `BOTH_SEPARATE` | shown | shown, as their own section | Two documents, two headings. |
| `MERGED` | shown | shown, continuous | One experience, intro flowing into announcements. |

**Content is stored independently.** The introduction lives in
`sampling_splash.draft_json` (and inside every published revision); announcements
live in `sampling_splash_announcements`, each with its own revision history.
Because they are separate rows, switching `INTRO_ONLY → ANNOUNCEMENTS_ONLY →
MERGED` destroys nothing and requires no copy step. This is proven in
`scripts/storage-tests.mjs` §D and §E.

---

## 3. Drafts, publications and revisions

```
sampling_splash            one row per game: mode, draft_json, published_revision_id
sampling_splash_revisions  immutable snapshots: (game_id, revision_no, mode, content_json,
                           published_by_user_id, published_by_label, published_at, note)
```

* **Save draft** (`PUT /api/sampling/games/:id/splash/draft`) writes `draft_json`
  and the mode. It cannot move `published_revision_id` — the statement does not
  mention the column, and a UI check asserts that it never does.
* **Publish** (`POST …/splash/publish`) appends a revision with
  `revision_no = COALESCE(MAX(revision_no), 0) + 1` computed *inside the insert*,
  so two organizers cannot both claim revision 4.
* Publishing is refused when it would leave a participant on an empty page: an
  intro-mode publication needs some introduction content, and any mode that
  shows announcements needs at least one published or scheduled announcement.
* **Restoring** a revision (`POST …/revisions/:id/restore`) copies it into the
  **draft**. It never republishes. Restoring is how you roll back, and rolling
  back is still a deliberate publish.
* There is no route that updates or deletes a revision. History is append-only.

The published projection is computed once on the server (`publishedView`) and
handed unchanged to every surface, so the studio preview, a team link, a share
link, a participant record and the public game page cannot drift apart.

---

## 4. Announcements: four states, decided by the server's clock

`draft → scheduled → published → archived`

* `draft` — invisible to everybody but the organizer.
* `scheduled` — becomes visible when **the server's** clock reaches `publish_at`.
  The client never decides this; a wrong browser clock changes nothing. A
  scheduled time in the past publishes immediately and says so.
* `published` — visible until archived.
* `archived` — invisible; can be returned to `draft`, never silently re-published.

Every save writes a row into `sampling_splash_announcement_revisions`, so editing
a published announcement is auditable rather than invisible.

---

## 5. The editor

Fields: title, subtitle, welcome, description, organiser name and contact, rules
list, instructions, highlights.

Blocks (structured only): `heading`, `paragraph`, `image`, `divider`, `rules`,
`highlight`, `countdown`. Blocks can be added, edited, re-ordered and removed.

**There is no HTML, script or style field anywhere in the document.** The server
validates block types against a fixed list, clamps every string
(`SPLASH_LIMITS`), and rejects an image block whose `objectId` did not come
through the storage service. The renderer is a typed switch, not an injector.

Preview: desktop and mobile widths, and a Draft/Published toggle so an organizer
can see exactly what is live beside what they are typing.

---

## 6. Media and the central storage service

Splash images are uploaded to `POST /api/sampling/games/:id/splash/images` as a
base64 body. There is **no bucket name, key, credential or token in the browser**
— a UI test fails the build if one appears.

The server:

1. decodes the bytes and **sniffs the real type** (PNG/JPEG/GIF/WebP magic
   numbers, PDF only where a feature asks for documents);
2. refuses a declared MIME that disagrees with the bytes, and an extension that
   disagrees with the bytes;
3. enforces the per-file ceiling from `storage_settings.max_file_bytes`;
4. reserves a registry row **before** touching the bucket, in one statement that
   also checks the creator's quota and the platform allocation;
5. writes to R2, hashes with SHA-256, marks the row `active`;
6. releases the reservation (`status = 'failed'`) if the provider write fails.

Replacing an image never destroys the old one: the previous published revision
still points at it, and the cleanup rules protect it for exactly that reason.

Images are served from `GET /api/storage/media/:id` with `nosniff`, a
`default-src 'none'; sandbox` CSP and an immutable cache header. A `quarantined`
object is never served.

---

## 7. The PHANTOM Storage Management Centre

New PHANTOM Control navigation item: **Storage Management** — platform-wide, not
Splash-only. Ten sections, all behind `requireAuth` + `requirePhantom`:

| Section | What it does |
| --- | --- |
| **Overview** | Provider capacity (usually Unavailable), platform allocation, reserved, consumed, creators, games, largest files, open alerts, recent activity and the window it was measured over. |
| **Creators** | Every creator with usage, allowance, tier, upload state and unclassified-file count. Set/increase/decrease a quota, reset to the default, pause or resume uploads — each with a reason that is audited. |
| **Capacity & Allocations** | Platform allocation, reserved capacity, default creator quota and per-file ceiling, changeable without a deploy. Also states plainly that lowering an allocation never deletes a file. |
| **Files & Assets** | Searchable, filterable, sortable inventory with owner, game, size, state, reference status and quarantine/restore. |
| **Cleanup Centre** | Candidate list with per-file verdict and protection reason, preview → approval → execution, plus run history. |
| **Cleanup Policies** | The fifteen switches A–O, plus minimum age, quarantine retention, frequency, eligible size ceiling. |
| **Storage Alerts** | Raised alerts with occurrence counts, thresholds evaluated on demand, acknowledgement. |
| **Analytics** | Usage snapshots, the date trustworthy data begins, and the metrics the provider cannot supply. |
| **Provider Resources** | Capability table for the bound provider, the resources configured, and reconciliation. |
| **Audit History** | Append-only record of every administrative and automated action. |

### The capacity question, answered honestly

Cloudflare R2 exposes **object metadata and listing** to a Worker. It does **not**
expose a bucket size, free space or a quota. Therefore:

* `storage_resources.physical_bytes` stays `NULL` unless a figure is recorded
  from the provider console, with the date it was recorded;
* the Overview shows **Unavailable** and explains why;
* usage is **computed from the registry**, and is labelled as such;
* adding capacity is an **external action** (a `wrangler.toml` binding change and
  a deploy). The console says so and offers no switch that pretends otherwise;
* there is no archival storage class reachable from a Worker, so "archive" means
  **quarantine**: the bytes stay, the file is not served, and it can be restored.

### The fifteen cleanup switches (A–O)

| | Switch | Behaviour |
| --- | --- | --- |
| A | Automatic cleanup | Off by default; a run still needs a preview and an approval. |
| B | Old files | Age comes from the policy's minimum age. |
| C | Large files | Policy size ceiling. |
| D | Orphaned files | Off by default: an orphan is a question, not a verdict. |
| E | Temporary uploads | Unfinished uploads holding a reservation. |
| F | Duplicate review | Flags shared SHA-256 — a human decides. |
| G | Archive before deleting | Quarantine first. |
| H | Cleanup before upload | Offered to a creator at their quota. |
| I | Storage alerts | Threshold alerts with de-duplication. |
| J | Quota enforcement | Always on in the upload path (reported, not pretended). |
| K | Block uploads at quota | Refuse; never delete. |
| L | Scheduled reports | **Unavailable** — this deployment runs no scheduler. |
| M | Usage monitoring | Snapshots that give analytics real history. |
| N | Provider capacity monitoring | **Unavailable** — the provider reports no capacity. |
| O | Preview before deleting | **Enforced** — cannot be switched off. |

### Quotas

* `storage_settings` holds the platform allocation, the reserved capacity, the
  default creator quota and the per-file ceiling. There is **no hardcoded
  permanent capacity**: every limit is a row, versioned and audited.
* `storage_quotas` holds an individual allowance, a tier label, and an upload
  suspension flag per creator.
* Enforcement happens in **one statement**: the same `INSERT … SELECT` that
  reserves the object carries the creator-under-quota predicate and the
  platform-inside-allocation predicate. Two simultaneous uploads cannot both
  take the last megabyte, and a refusal costs no provider write.
* **Reducing a quota never deletes a file.** It stops new uploads until the
  creator is under the line. The API returns `deletedFiles: 0` and a sentence
  saying so, and the test suite asserts both.

---

## 8. Cleanup safety

A file is eligible only if **all** of these hold:

1. it is `active` (a quarantined file is already out of service);
2. it is at least the policy's minimum age old;
3. no owning feature references it (`ref_status = 'referenced'` blocks it);
4. its ownership is verified — `unclassified` means *review*, never *delete*;
5. no draft or published Splash revision contains its `objectId`;
6. it is not larger than the policy lets a run touch.

The 17-step cleanup-before-upload / cleanup workflow is implemented as:

```
candidates → preview run (writes run + items, touches nothing)
           → approval (repeat the run number)
           → execution: re-check references → quarantine (or delete if the
             policy and the confirmation allow it) → verify with BUCKET.head()
           → reconcile → audit
```

Specific guarantees, each covered by a test:

* no infinite retries: a run is executed once, and a second attempt returns 409;
* no cross-creator deletion: candidates are always scoped, and a run never
  widens its own filters (a real bug this suite caught — the preview route was
  ignoring the `refStatus` filter, which would have let an operator preview one
  population and approve another);
* no deleting referenced, active, published or held content: re-checked at
  execution time, not only at preview;
* permanent deletion needs the run number typed back, and is verified against
  the bucket afterwards;
* quarantined files can be restored, and restoring is audited.

---

## 9. Consistency, idempotency and reconciliation

| Risk | Handling |
| --- | --- |
| Provider write fails after the reservation | Row marked `failed`, reservation released, audit entry written. `failed` rows are reported in the Overview so they are visible, not silent. |
| Registry says a file exists; the bucket disagrees | Media read returns 404, reconciliation reports the key under `missingFromBucket`, a critical alert is raised (once, de-duplicated). |
| Bucket holds a file nobody registered | Reconciliation reports it under `inBucketNotRegistered`. It is **never adopted automatically** — adopting would invent an owner. |
| A revision is restored twice | Restoring only writes the draft; publishing computes the next number inside the insert. |
| The same alert condition repeats | An open alert with the same `dedupe_key` is counted (`count + 1`), never duplicated. |
| Cleanup is submitted twice | A completed run returns 409. |

---

## 10. Schema, migrations and rollback

Additive only. Two new const blocks, appended to the single bootstrapped
`SCHEMA`, plus their indexes:

* `functions/lib/sampling/splash-schema.ts` — `sampling_splash`,
  `sampling_splash_revisions`, `sampling_splash_announcements`,
  `sampling_splash_announcement_revisions` (+4 indexes);
* `functions/lib/storage/schema.ts` — `storage_resources`, `storage_objects`,
  `storage_quotas`, `storage_settings`, `storage_cleanup_runs`,
  `storage_cleanup_items`, `storage_alerts`, `storage_audit`, `storage_snapshots`
  (+10 indexes).

No `ALTER`, no `DROP`, no `UPDATE` of an existing row, and no physical deletion
anywhere in the migration. `VAULT_SCHEMA_VERSION` moves to
`2027-01-06-sampling-splash-and-storage-v1`; the pins in the CGM, client-portal
and sampling suites were updated in the same commit.

**Rollback limits, stated honestly:**

* reverting the *application* is always safe: the old code never reads the new
  tables, and every new table is empty or harmless.
* reverting the *schema* is a manual `DROP TABLE` performed by an operator, and
  is only lossless before any Splash or file is created. After that, dropping
  `storage_objects` loses the registry (the files would remain in the bucket and
  reconciliation would report them as unregistered — this is exactly why the
  registry is reconciled against the bucket rather than trusted blindly).
* nothing in this milestone deletes a file, so a schema rollback cannot delete
  user data.

---

## 11. What the provider actually supports

| Capability | Status |
| --- | --- |
| List objects | Supported (`BUCKET.list`, bounded to 1,000 keys per call, reported as truncated) |
| Object metadata | Supported (`head`, `httpMetadata`) |
| Delete | Supported |
| Bucket size / free space | **Not supported** — no figure exists, none is shown |
| Bucket quota enforcement | **Not supported** |
| Archival storage class | **Not reachable from a Worker** — quarantine is used instead |
| Automatic expansion | **Not supported** — a binding change and a deploy are required |
| Multi-provider | Not implemented (`provider` is constrained to `r2`) |

Provider resources that are not writable by the current binding are listed as
`not writable`; only the binding in `wrangler.toml` is ever used.

---

## 12. Tests and evidence

| Suite | Command | Result on this branch |
| --- | --- | --- |
| Splash + storage behaviour (real worker, SQLite behind the D1 shim, in-memory R2) | `npm run test:storage` | **141 passed, 0 failed** |
| Splash + storage source/UI invariants | `npm run test:storage-ui` | **113 passed, 0 failed** |
| Browser journey (shipped bundle in jsdom against `wrangler pages dev`) | `npm run test:m14-browser` | **48 passed, 0 failed** |
| Sampling regression | `npm run test:sampling` | 454 passed, 0 failed |
| Sampling UI regression | `npm run test:sampling-ui` | 292 passed, 0 failed |
| CGM regression | `npm run test:cgm` | 1256 passed, 0 failed |
| CGM UI regression | `npm run test:cgm-ui` | 576 passed, 0 failed |
| Client portal regression | `npm run test:client-portal` | 1623 passed, 0 failed |
| Client portal UI regression | `npm run test:client-portal-ui` | 702 passed, 0 failed |
| Founders + UI | `npm run test:founders` / `-ui` | 97 / 115 passed, 0 failed |
| Schema resilience / sign-in repair | `npm run test:schema` / `test:login-schema` | 20 / 16 passed, 0 failed |
| Typecheck, functions typecheck, production build | `npm run typecheck`, `npm run build` | clean (functions config has pre-existing errors unchanged in count) |

The browser journey is in CI as its own step; the two suites run before the
production build.

The behaviour suite covers, among other things: the additive schema; PHANTOM
refusing ordinary members on every storage route; draft-independence; revision
appending and immutability; all four modes; scheduled visibility on the server
clock; archive/restore; server-derived ownership and stranger refusal;
base64 upload validation (including a file that lies about being a PNG); quota
refusal and its wording; suspension; cleanup protection for referenced,
unclassified, young and published-Splash files; the typed confirmation; the
single-execution rule; quarantine and restore; reconciliation with a stray
bucket object; alert de-duplication; settings validation and versioning; the
enforced preview guard; the analytics window; and the append-only audit trail.

---

## 13. Limitations and deferred work

* **Capacity is genuinely unknown.** Until a figure is recorded from the
  Cloudflare console (with its date), the platform cannot warn on real free
  space — only on its own allocation.
* **No scheduler.** `scheduledReports` and automatic cleanup runs are marked
  unavailable; a run happens when an operator starts one. Scheduled
  *announcements* do not need a scheduler because visibility is evaluated at read
  time.
* **Per-creator cleanup scoping in the UI** is limited to the filters exposed
  (age, reference state, category, size). The service supports creator and game
  scoping; the console does not yet surface every combination.
* **Reconciliation is bounded** to the first 1,000 keys and says so. A complete
  sweep would need pagination and is not implemented.
* **The storage registry only knows what it stored.** Files written by older
  code paths (client delivery, community media, founder media) are still written
  directly to `BUCKET` and therefore appear in reconciliation as
  *unregistered*. They are reported, never adopted and never deleted. Migrating
  those call sites onto the central service is the natural next milestone and is
  deliberately **not** attempted here: it would touch unrelated features.
* **Duplicate review** flags shared hashes; there is no automatic merge.
* **Splash images are not re-encoded**, so whatever dimensions the organizer
  uploads are what participants download (bounded by the per-file ceiling).
* Untouched from earlier milestones and still outstanding: scoring §8, game modes
  §3, templates §4.4, reports beyond the draws CSV §11, M4 claims workspace, M5,
  M6.

---

## 14. Production boundary

No production deployment, no production migration, no production file deletion
or cleanup, no destructive storage change, no physical capacity expansion and no
change to live user files, game records or payment operations was performed for
this milestone. Everything above was exercised against local SQLite behind the
D1 shim, an in-memory R2 mock, and a local `wrangler pages dev` preview.
