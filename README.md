# Fitness Tracker

A private, mobile-first training log that turns an approved training plan into a clear daily workout, makes actual performance fast to record, and produces structured weekly evidence for review.

It deliberately does not coach, prescribe progression, or generate plan changes.

## What it does

- Shows the next prescribed workout and its required, later, optional, and complete blocks
- Keeps the active weekly schedule available after its nominal duration until a newer program is published
- Runs either a weekly plan (workouts on fixed weekdays) or a queue plan (workouts with no fixed day: each training day gets the one not done for longest, and untrained days are not counted as missed); see [docs/PLAN-FORMAT.md](docs/PLAN-FORMAT.md)
- Records sets, reps, load, units, RIR, rest, duration, quality, substitutions, and notes
- Supports upper/lower sessions, running, sport, skill work, classes, and daily flexibility
- Displays prior performance alongside the current prescription
- Includes a guided two-round flexibility timer and post-set rest timer
- Provides history, a read-only program view, weekly review, and JSON export
- Keeps a few daily numbers against personal targets: steps (from an iPhone Shortcuts automation or entered by hand) and calorie and macro totals (logged by your AI assistant), shown as one line on Today and a compact table in the weekly review. It is not a food tracker.

## Run locally

Requires Node.js 20.9+ and pnpm 11.

```bash
pnpm install
pnpm db:demo
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

`db:demo` applies local SQLite migrations, publishes the current program locally,
and inserts six persistent example workouts. It is safe to run again: existing
demo rows are kept rather than duplicated or overwritten. Use `pnpm db:init`
instead when you deliberately want the program with no example workout history.
`pnpm dev` also reapplies local migrations before starting, so an older SQLite
file fails during startup rather than leaving the browser with an opaque error.

Useful checks:

```bash
pnpm typecheck
pnpm lint
pnpm test:backend
pnpm test:postgres
pnpm test:e2e
```

## Data and privacy

Local development uses SQLite and stores its database at `data/training-log.db`. That file is ignored by Git. Workout history, symptom notes, and performance data are private personal data and should not be committed.

## Vercel + Supabase

The project includes an [environment template](.env.example) and a [deployment guide](docs/DEPLOYMENT.md). Local development stays on SQLite with a single implicit profile and no sign-in. When `DATABASE_URL` is configured, hosted API requests persist to Supabase Postgres instead, and the app requires sign-in: it is invite-only, and each person sees only their own program and training evidence. See the deployment guide for inviting people.

A hosted deployment also serves a remote MCP server at `/api/mcp`, so each person can connect their own Claude or ChatGPT to read their training data, save training plans, and record food, steps and daily targets. See [docs/MCP.md](docs/MCP.md) and [docs/DAILY-NUMBERS.md](docs/DAILY-NUMBERS.md).

## Project documents

- [Product design](docs/PRODUCT-DESIGN.md)
- [Multi-user profiles design](docs/MULTI-USER-TDD.md)
- [Per-user plans design](docs/PER-USER-PLANS-TDD.md)
- [Training plan format](docs/PLAN-FORMAT.md)
- [MCP server: setup and use](docs/MCP.md)
- [MCP server design](docs/MCP-TDD.md)
- [Daily numbers: setup, iPhone Shortcut and privacy](docs/DAILY-NUMBERS.md)
- [Daily numbers design](docs/DAILY-NUMBERS-TDD.md)
- [UX specification](docs/UX-SPEC.md)
- [Block 1 program](docs/PROGRAM-BLOCK-1.md)
- [UX acceptance criteria](docs/UX-ACCEPTANCE.md)
