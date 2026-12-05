# Faster Cloud sync: plan

Goal: an unchanged `barndog sync` makes 2 requests (`/v1/context`, `/v1/environment/catalog`) instead of 16, and no catalog read waits on a lock or blocks anyone.

Measured on 2026-11-27 against `dev-api.barndog.dev`: sync 5.3s = context 0.25s + catalog 1.9s + 14 sequential detail GETs (~0.15s each). The 14 detail GETs repeat even when nothing changed.

## Order

| PR                                  | Repo                                 | Depends on                                | Time           |
| ----------------------------------- | ------------------------------------ | ----------------------------------------- | -------------- |
| A. Catalog off the global lock      | `barndog.ai` (backend, frontend)     | nothing                                   | 2–3h           |
| B. Catalog carries what sync needs  | `barndog.ai` (backend, api-contract) | nothing; release the contract after merge | 1–2h           |
| C. CLI syncs from the catalog alone | `barndog-cli`                        | B's contract release                      | 1–2h           |
| D. Measure and profile what's left  | both                                 | A, B, C deployed to dev                   | 30 min + fixes |

A and B touch different code and can be built in parallel. C waits for the `@barndog-ai/api-contract` release from B.

---

## PR A: catalog off the global lock

Why: `catalog()` (`backend/src/environment/service.ts:225`) takes the `access-provisioning` advisory lock. That lock is shared by every organization, and `database.lock()` opens a new `pg.Client` each call. Every catalog read waits on every publish, membership change and GitHub operation, and on other catalog reads.

The lock isn't needed:

- `finalize()` (`backend/src/skills/journal.ts:64`) inserts the version row, moves `currentVersionId` and marks the operation `completed` in one transaction.
- Downloads archive the commit stored on the version row, and old commits stay in Git.

So any read sees a whole published version, old or new.

Steps:

1. Delete the pending-publication check and `CATALOG_PUBLICATION_PENDING` in `catalog()` (service.ts:228–242). An asset whose publish is running or crashed is listed at its last published version.
2. Add a read-only snapshot to `Database` (`backend/src/db/database.ts`):
   - `snapshot(run)` runs `run` inside `db.transaction(…, { isolationLevel: "repeatable read", accessMode: "read only" })`.
   - It keeps the transaction in an `AsyncLocalStorage`, the same pattern `heldLocks` already uses.
   - It exposes a `reader` that returns that transaction when inside a snapshot and `db` otherwise.

   This avoids threading `tx` through every signature.

3. Switch the reads the catalog makes from `this.database.db` to `this.database.reader`:
   - `access.context`
   - `teams.scopes`
   - `skills` catalog `list` + `dtos`
   - hook publications `list` + `dto`
   - `mcps.list`

   Writes stay on `db`.

4. Replace `database.lock("access-provisioning", …)` in `catalog()` with `database.snapshot(…)`.
5. Delete the `CATALOG_PUBLICATION_PENDING` mapping in `frontend/src/shared/api/client.ts:169`, and the code from the error list if one exists.
6. Tests (backend integration):
   - A `prepared` publication left behind (simulated crash) → catalog returns 200 with the old version.
   - A publish held mid-flight (journal checkpoint) → a catalog read completes without waiting, and returns the old version.
   - A catalog read during a membership change sees either the before or the after state for all kinds, never a mix.
7. Docs: `backend/README.md:278`, saying reads don't take `access-provisioning`, and remove the catalog from the root README's lock todo if it's listed there.

Breaking: the catalog no longer returns `409 CATALOG_PUBLICATION_PENDING`. No CLI code handles it.

Not changed: crashed publications are still recovered at startup (`recoverAll`) and by `get()` (`ensureRecovered`). Today a crashed publication blocks sync for the whole organization; after this, only that asset stays at its old version.

---

## PR B: catalog carries what sync needs

Why: the catalog already loads full DTOs through the list services, then `ref()` (`service.ts:203`) keeps only 5 fields. The CLI then fetches each asset again for `version.commit`, `version.number` and the MCP `definition`.

Steps:

1. In `backend/src/environment/schemas.ts`, extend `environmentAssetSchema`:
   - `version: { id, number, commit }`. Skills and Hooks only; MCP versions have no commit, so check the MCP DTO and give MCP `{ id, number }`.
   - `definition`: MCP only, `mcpDefinitionSchema`.
   - Make both `.optional()` in the schema, with a comment that older servers omit them. The CLI parses the catalog with this same schema, so a required field would break a new CLI against an older or self-hosted server.
2. Fill them in `ref()` from the row it already has.
3. Keep `publishedVersion` (equal to `version.id`) so older CLIs keep working.
4. `npm run contract:generate --prefix backend`.
5. Tests: the catalog entry's `version` and `definition` equal what `GET /v1/{kind}/{id}` returns for the same asset.
6. Release `@barndog-ai/api-contract` (minor: new optional fields).

Payload: about 23KB today for 58 assets. MCP definitions add a few hundred bytes each.

Breaking: none.

---

## PR C: CLI syncs from the catalog alone

Steps:

1. Bump `@barndog-ai/api-contract` to B's release.
2. In `cloudSource` (`src/features/workspace/cloud-source.ts`), keep the catalog response from `catalog()` in a `Map` by asset ID. Then:
   - `packageFolder` calls `cachedPackage()` with the entry's `id`, `name` and `version`.
   - `mcpDefinition` returns the entry's `definition`.
   - When an entry lacks `version.commit` (Skill/Hook) or `definition` (MCP), fall back to today's `currentAsset()`. This covers older servers.

   The selection engine's `AssetReference` stays unchanged.

3. The "catalog changed while syncing" check stays only on the fallback path. With catalog data there's nothing to compare against.
4. Tests (`cloud(t)` from `src/tests/cloud.ts`):
   - Sync with a fresh catalog makes no `/v1/skills/{id}`, `/v1/hooks/{id}` or `/v1/mcps/{id}` requests (`server.requests`).
   - A catalog entry without `version` / `definition` (`server.respond()`) falls back to the detail GET and still installs.
   - An unchanged second sync downloads no packages.
5. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm knip`, `pnpm test`. Raise coverage thresholds if they move up.

Public surface: unchanged. No new command, option, `--json` field or file under `~/.barndog/`.

---

## PR D: measure and profile

1. Rerun the request trace against dev. Expected: 2 requests, and the catalog time no longer includes lock waits or a new connection.
2. If the catalog is still slow, time its parts first. Likely suspects:
   - `access.context` runs once in `catalog()` and again in every `list()`.
   - Hook `list` builds each DTO with its own `this.dto(v)` (`backend/src/hooks/service.ts:92`), which may be one query per Hook.
   - Paging the lists at 100 rows.
3. Optional, only if wanted after D:
   - Plain `barndog sync` checks `/v1/environment/catalog/revision` first and stops when it matches `~/.barndog/cloud-check.json`, as `sync --auto` does.
   - The catalog answers `304 Not Modified` for an `If-None-Match` equal to the revision.

## Dropped ideas

- A per-version detail cache in the CLI: unnecessary once B lands.
- One hand-written SQL statement for all kinds: it would copy each kind's visibility rule (`readable(actor)`) into a fourth place. The snapshot in A gives the same consistency.
- Server-side filtering to the developer's selection: the selection lives in `~/.barndog/config.yaml` and is resolved in the CLI. The full catalog is small.
