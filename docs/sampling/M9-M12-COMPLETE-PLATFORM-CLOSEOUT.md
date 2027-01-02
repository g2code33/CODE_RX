# SAMPLING M9–M12 — complete platform closeout

**Branch:** `arena/429f21f1-code-rx`, cut from `main` @ `8a20923` (M0–M3 merged).
**Production deployment:** none. Merging this code is not a deployment.

## 1. What now exists

| Capability | State |
| --- | --- |
| Any authenticated member creates and owns a game | **implemented** |
| Ownership derived server-side, immutable, never client-supplied | **implemented** |
| My Games with ownership classification and empty states | **implemented** |
| External guests join through links with per-game identity policies | **implemented** |
| Persistent, game-scoped guest records with hash-only credentials | **implemented** |
| Guest return access to their own draws, claims and status | **implemented** |
| Identity removal by pseudonymisation, preserving the game | **implemented** |
| Private / restricted / open invitations with expiry and revocation | **implemented** |
| Capacity with atomic enforcement, approval, windows, closure | **implemented** |
| Discovery and joining from the member portal | **implemented** |
| Standalone SAMPLING preserved | **implemented** |
| One engine: one draw, consignment, claim and lifecycle implementation | **preserved** |

## 2. Architecture (one engine, several doors)

```
                 ┌──────────────────────────────┐
  standalone  →  │  routes.ts (one API surface) │  ←  member portal (M12)
  share links →  │  join.ts   (one join path)   │  ←  participant links
                 │  service.ts (draws, consign- │
                 │  ments, claims, lifecycle)   │
                 │  participants.ts (rules)     │
                 └──────────────────────────────┘
                              │
        sampling_games · teams · draws · events · consignments ·
        number_consignments · claims · bulk_plans · participants · invitations
```

- **Ownership:** `owner_user_id` NULL = Society, otherwise the member. Assigned from the session,
  never from a body, and refused if absent.
- **Identity:** participants are people in a game; a team is a slot. `kind` separates members from
  guests; the identity policy is snapshotted at join.
- **Credentials:** invitation token ≠ participant token ≠ team token. All 32 random bytes, hash-only at
  rest, domain-separated, and each opens exactly one kind of endpoint.
- **Sharing:** registration policy on the game + hashed invitations; capacity decided inside the
  INSERT; revocation never erases participation.
- **Portal:** presentation over the same API; discovery filtered by a server query.

## 3. Database
New: `sampling_participants` (with a partial unique index for one participation per member per game),
`sampling_invitations`. New game columns: `guest_identity_policy`, `registration_mode`,
`registration_opens_at`, `registration_closes_at`, `max_participants`, `requires_approval`,
`registration_closed`, each with a SAFE_MIGRATIONS entry. Sampling tables 8 → 10, indexes 18 → 23,
`VAULT_SCHEMA_VERSION` → `2027-01-04-sampling-participants-invitations-v1`. Every change is additive;
no existing column, row or constraint was rewritten.

## 4. Test evidence (freshly executed for this branch)

| Command | Result |
| --- | --- |
| `npm run test:sampling` | **361 passed, 0 failed** (3 consecutive runs) |
| `npm run test:sampling-ui` | **236 passed, 0 failed** |
| `npm run test:sampling-browser` | **122 passed, 0 failed** (jsdom + wrangler + local D1) |
| `npm run test:cgm` | 1256 passed, 0 failed |
| `npm run test:cgm-ui` | 576 passed, 0 failed |
| `npm run test:client-portal` | 1622 passed, 0 failed |
| `npm run test:client-portal-ui` | 702 passed, 0 failed |
| `npm run test:founders` | 97 passed, 0 failed |
| `npm run test:founders-ui` | 115 passed, 0 failed |
| `npm run test:schema` | 20 passed, 0 failed |
| `npm run test:login-schema` | 16 passed, 0 failed |
| `npm run test:raw-delivery` | all passed |
| `npm run typecheck` | clean |
| `npm run build` | clean |

`npx tsc -p tsconfig.functions.json --noEmit` reports the repository's pre-existing errors only
(`functions/[[path]].ts`, `sampling/tokens.ts` buffer typings, `business-routes.ts`,
`founder-routes.ts`, `schema.ts` seed arity). No error originates in the code added here.

## 5. Security review

| Area | Finding |
| --- | --- |
| Owner assignment | server-derived; 18-operation cross-member matrix returns 403 on every managed route |
| Owner immutability | unchanged across publish/start/pause/resume/end/archive/consignment/claim |
| IDOR | unknown ids 404; another game's participant/invitation id 404; ownership checked before any read |
| Guest credentials | 32 random bytes, SHA-256 only, never returned in organiser listings, rotation invalidates the old link |
| Invitation tokens | hashed, one-time display, expirable, revocable; not usable as participant credentials and vice versa |
| Cross-participant | participant endpoints resolve by credential only; no id parameter exists |
| Organiser surfaces | guests and participants receive 401 on every organizer route |
| Hidden content | consignment projection unchanged; guests see what team projections already allowed |
| Capacity race | enforced in the INSERT; three simultaneous joins admit exactly one when one seat remains |
| Duplicates | partial unique index + replay semantics |
| Registration policy | window, closure, mode and identity fields re-validated per attempt |
| Rate limits | per-IP buckets on share reads, joins and participant reads |
| Erasure | pseudonymises and audits; deliberately irreversible |

No unresolved critical or high-severity ownership or identity issue was found in this review.

## 6. Journeys demonstrated

1. **Member creates and manages:** create → consignment → publish → start → pause → resume → end →
   archive, with ownership constant and another member refused at every step (§14, browser §11).
2. **Member discovers and joins:** `discover` lists a discovery game, `join` creates one participation,
   a second join replays instead of duplicating (§17).
3. **Organiser invites:** private/restricted/open invitations with audience, limit, expiry and approval;
   revocation audited (§16).
4. **Guest joins without an account:** share page → policy-driven form → credential issued once
   (§15, browser §11 in a real DOM).
5. **Guest returns:** participant link → own draws/claims/status, no organiser control (browser §11).
6. **Organiser monitors:** roster shows Guest/Member, team, status; approve/reject/remove/erase (§16).
7. **Portal access:** Sampling view with My games, discovery, participations and inline creation (§15 UI).

## 7. Boundaries honoured
- **M10** collects no guest data without an explicit per-game policy; display name is the minimum.
- **M11** does not implement class/group-scoped audiences — documented, not guessed.
- **M12** does not duplicate the engine; the portal composes the shared components and API.
- Society-owned games remain PHANTOM-administered: no society-admin policy was invented.
- No production deployment, no live guest collection, no payment or unrelated module changes.

## 8. Outstanding issues
| Item | Severity |
| --- | --- |
| Discovery audiences limited to "all members" (no class/group scoping) | medium — needs source-permission model |
| No self-service guest link recovery (organiser reissues) | medium — needs an out-of-band channel decision |
| Society-owned game administration limited to PHANTOM | medium — governance decision |
| Dedicated portal browser journey for an ordinary member | low — covered at API/source + guest browser journey |
| Guest retention period | policy — deliberately not invented |

## 9. Verdict
**M9 COMPLETE · M10 COMPLETE · M11 COMPLETE · M12 COMPLETE.**
