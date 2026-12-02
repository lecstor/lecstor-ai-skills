# Cloudflare D1 & Drizzle — Gotchas

## 1. D1's 100-bound-parameter cap (vs local SQLite's 32,766)

**Trap:** Production Cloudflare D1 caps every SQL statement at **100 bound
parameters** (`code: 7500, "too many SQL variables: SQLITE_ERROR"`), while local
SQLite / Miniflare's `better-sqlite3` allows **32,766**. Everything passes local
unit and E2E tests and crashes with 500s in production:
- Multi-row Drizzle `.insert(table).values(rows)` fails at `10` rows on an
  11-column table (`110 > 100`), or `5` rows on a 21-column table.
- Any unchunked `inArray(col, ids)` fails as soon as a list exceeds ~99 items.

**Pattern / fix (three complementary tools):**

1. **ID-list queries (`SELECT` / `DELETE`) → `json_each` (1 parameter for any length):**
   Verified on live Cloudflare D1 (`EXPLAIN QUERY PLAN` confirms PK index lookup
   + bloom filter; 5,000 IDs execute in ~2.3ms):

   ```ts
   import { sql, type AnyColumn, type SQL } from "drizzle-orm";

   export function inIdList(col: AnyColumn, ids: string[]): SQL {
     return sql`${col} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
   }
   ```

   Ban bare Drizzle `inArray` via ESLint `no-restricted-syntax` outside the
   helper module. (Alternatively, chunk IDs into slices of 50–90 if you cannot
   use `json_each`.) Note: `json_each` preserves TEXT/INTEGER affinity, returns
   0 rows for `'[]'`, and does not guarantee output order (re-order in JS if
   needed).
2. **Bulk inserts → chunk rows inside one `db.batch([...])`:**
   Split rows to `Math.floor(90 / columnsPerRow)` per statement (`chunkRowsForD1`)
   and send all chunks in a single `db.batch([...])` so the whole write stays
   atomic. Throw loudly if a single row exceeds 100 columns.
3. **Enforce the 100-param cap in your in-memory test D1 shim (`d1-memory.ts`):**
   Throw in `bind()` whenever bound args exceed 100 so over-ceiling queries fail
   in `vitest` instead of production. (Drizzle wraps driver errors in
   `DrizzleQueryError` with the original error on `.cause`.)

**Audit check & guard:**
- Grep for bare `inArray(` and dynamic `.values(rows)` across repositories.
- Derive `columnsPerRow` from `getTableColumns(table)` in tests (not a magic
  number, so adding a column trips the guard) and drive 200+ row batches through
  the capped D1 test shim.

---

## 2. Remote D1 table rebuilds (`PRAGMA foreign_keys=OFF` fails on `/query` & mid-script)

**Trap:** SQLite cannot alter constraints/nullability in place, so Drizzle emits
a table rebuild (`CREATE __new_x` → `INSERT...SELECT` → `DROP TABLE x` → `RENAME`)
wrapped in `PRAGMA foreign_keys=OFF; ... PRAGMA foreign_keys=ON;`. On a
**populated remote D1** where other tables hold inbound FKs to `x`, this fails
or **silently loses data**:

| Runner / endpoint | Does the PRAGMA guard hold? |
| --- | --- |
| `wrangler d1 execute --local --file` | ✅ Single batched local SQLite transaction |
| `wrangler d1 migrations apply --remote` / `--remote --file` (D1 `/query`) | ❌ Runs with FK enforcement effectively **on**; `foreign_keys=OFF` and `defer_foreign_keys` do not protect `DROP TABLE` (`FOREIGN KEY constraint failed`, or `ON DELETE SET NULL`/`CASCADE` silently wipes child rows) |
| **D1 Import API** (`/d1/database/<uuid>/import`) | ✅ **Only with the leading-PRAGMA trick below** |

Even on the D1 Import API, SQL is processed in chunks and mid-script PRAGMAs do
not survive across chunks — and explicit `BEGIN`/`COMMIT` statements are
rejected by the Import API.

**Pattern / fix:**
- **Keep remote migrations in CI or operator-approved runs, and take a recovery
  bookmark first:** before any remote table rebuild, capture a Cloudflare D1
  Time Travel bookmark (`wrangler d1 time-travel info <db>`) so the database can
  be restored (`wrangler d1 time-travel restore <db> --bookmark <bookmark>`) if
  a verification check fails. Never run remote D1 migrations unprompted.
- Route table-recreation migrations (any migration containing a `__new_` rebuild
  `DROP TABLE`) through the **D1 Import API** and prepend **both** PRAGMAs as
  the very first two statements of the uploaded SQL file:

  ```sql
  PRAGMA defer_foreign_keys = ON;
  PRAGMA foreign_keys = OFF;
  -- rest of migration (keep body PRAGMAs too for --local)
  ```

- If you must run on `/query` without an Import API runner, snapshot inbound FK
  columns into a temp table, `NULL` them before `DROP TABLE`, rebuild, then
  restore them under `defer_foreign_keys`.
- **Never trust an empty staging DB to prove a table rebuild:** seed
  representative rows including inbound FK child rows, run the migration, then
  run `PRAGMA foreign_key_check` and confirm every child reference survived.

---

## 3. Drizzle `ADD COLUMN` FK action drift (snapshot lies vs live D1)

**Trap:** `drizzle-kit` omits `ON DELETE` clauses when generating SQLite
`ALTER TABLE ... ADD COLUMN`. The `onDelete` action still lands in `schema.ts`
and every subsequent generated snapshot, while the live D1 constraint is
actually `NO ACTION`. Later parent deletes fail unexpectedly, and `db:generate`
diffs against a false snapshot.

**Pattern / fix:**
- Either drop the phantom `onDelete` from `schema.ts` (and fix snapshots) so the
  declaration matches live `NO ACTION`, or perform a real table rebuild to
  install the action.
- **Guard:** Write a unit test (`schema-fk-actions.test.ts`) that replays every
  migration in journal order into `node:sqlite`, reads
  `PRAGMA foreign_key_list(<table>)`, and asserts every declared FK action in
  the latest Drizzle snapshot matches the live SQLite constraint.

---

## 4. Parallel-branch migration collisions (`drizzle/meta/`)

**Trap:** Two branches cut from the same base both generate `0006_*.sql`,
`meta/0006_snapshot.json`, and `idx: 6` in `meta/_journal.json`. Hand-renumbering
one `.sql` to `0007` or text-merging `meta/` leaves a stale snapshot that causes
the *next* `db:generate` to re-emit already-applied `CREATE TABLE`s.

**Pattern / fix:**
> **Merge `schema.ts`. Discard the incoming migration (`*.sql`, `*_snapshot.json`,
> journal entry). Regenerate with `pnpm db:generate`. Never merge `drizzle/meta/`.**

---

## 5. Deploy-time migrations & Expand → Migrate → Contract

**Trap:** Workers never self-migrate at boot; CI runs `db:migrate` *before*
`wrangler deploy`. A single-PR `DROP COLUMN` or `DROP TABLE` therefore breaks
the still-running old Worker during the deploy window. Also, "stop writing a
column" means removing it from every `INSERT` — writing `null` still names the
column and breaks once dropped.

**Pattern / fix:**
- Run a pre-migrate `assertMigrationsSafe()` gate (`scripts/check-migrations.ts`)
  that queries `d1_migrations` for pending files and blocks `DROP TABLE`,
  `DROP COLUMN`, `RENAME COLUMN`, and `NOT NULL` without a default unless
  explicitly overridden (`--allow-destructive` / manual `workflow_dispatch`).
- Ship schema reshapes as two separate deploys:
  1. **Expand:** additive column/table (`NULL` or `DEFAULT`), migrate reads/writes
     to the new shape, remove all references to the old column. Deploy.
  2. **Contract:** migration-only drop of the unused column/table. Deploy.
- **Wrangler `--json` stdout noise:** When parsing `wrangler d1 execute --json`
  in scripts, slice from `stdout.indexOf("[")` before `JSON.parse` — Wrangler
  sometimes emits update banners to stdout ahead of the JSON array.

---

## 6. Concurrency writes, multi-tenancy, and external-content FTS5

- **Single conditional SQL writes (no TOCTOU):** Put every claim, state
  transition, token consumption, or counter guard in the SQL `UPDATE ... WHERE
  ... RETURNING ...` clause rather than reading first in JS. Use `db.batch([...])`
  for multi-statement atomic writes.
- **Repository boundary & tenant scoping:** All Drizzle access lives in
  `repositories/`; every `SELECT`/`UPDATE`/`DELETE`/subquery filters by
  `project_id` / `org_id` / `user_id`, pinned by two-tenant isolation tests.
- **External-content FTS5 (`content='base_table'`):**
  - Register hand-authored FTS5 migrations in `drizzle/meta/_journal.json` and
    carry forward `meta/NNNN_snapshot.json` (unregistered `.sql` files are
    silently skipped).
  - DELETE and UPDATE-old triggers **must** use the special `'delete'` command:
    `INSERT INTO t_fts(t_fts, rowid, ...) VALUES('delete', old.rowid, ...)`.
  - Pair `bm25(...)` with a deterministic tie-break (e.g., recency then `rowid`)
    so equal BM25 scores have a stable total order.
