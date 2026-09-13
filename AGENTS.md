<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI work: required design-system reading

Before creating, changing, or reviewing any user-facing interface, read
[`docs/DESIGN-SYSTEM-V2.md`](docs/DESIGN-SYSTEM-V2.md) in full. It is the
approved source of truth for visual direction, component behavior, and
accessibility. Do not introduce an alternate visual language, rounded
dashboard-card patterns, color-led status treatment, or new UI primitives that
conflict with it. If a proposed interface needs a new pattern, extend that
document as part of the change before implementing the pattern.

## Data-access invariants

Read [`docs/DATA-ACCESS-CONTRACTS.md`](docs/DATA-ACCESS-CONTRACTS.md) before
changing an API GET route or either persistence implementation.

- GET routes and repository read methods must not create, reconcile, seed, or
  otherwise mutate durable state. Put seeding in migrations and materialize
  records only from explicit mutations.
- PostgreSQL read query counts must remain bounded as the number of returned
  days, blocks, sets, or activities grows. Never call a database-backed helper
  per item from a collection loop, `map`, or mapped `Promise.all`; concurrency
  does not remove query fan-out. A fixed, small set of independent queries may
  run concurrently.
- Register every GET route in
  `tests/backend/read-route-inventory.test.ts` and give it a PostgreSQL query
  budget, cardinality check, and no-write assertion.
- SQLite behavior tests do not validate hosted PostgreSQL query behavior. Run
  `pnpm test:postgres` for server or persistence changes.
