# Fitness Tracker

A private, mobile-first training log that turns an approved training plan into a clear daily workout, makes actual performance fast to record, and produces structured weekly evidence for review.

It deliberately does not coach, prescribe progression, or generate plan changes.

## What it does

- Shows the next prescribed workout and its required, later, optional, and complete blocks
- Records sets, reps, load, units, RIR, rest, duration, quality, substitutions, and notes
- Supports upper/lower sessions, running, sport, skill work, classes, and daily flexibility
- Displays prior performance alongside the current prescription
- Includes a guided two-round flexibility timer and post-set rest timer
- Provides history, a read-only program view, weekly review, and JSON export

## Run locally

Requires Node.js 20.9+ and pnpm 11.

```bash
pnpm install
pnpm db:init
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

Useful checks:

```bash
pnpm typecheck
pnpm lint
pnpm test:backend
pnpm test:e2e
```

## Data and privacy

Local development uses SQLite and stores its database at `data/training-log.db`. That file is ignored by Git. Workout history, symptom notes, and performance data are private personal data and should not be committed.

## Vercel + Supabase

The project includes an [environment template](.env.example) and a [deployment guide](docs/DEPLOYMENT.md). Local development stays on SQLite. When `DATABASE_URL` is configured, hosted API requests persist to Supabase Postgres instead. Add authentication and row-level security before exposing real workout data on a public URL.

## Project documents

- [Product design](docs/PRODUCT-DESIGN.md)
- [UX specification](docs/UX-SPEC.md)
- [Block 1 program](docs/PROGRAM-BLOCK-1.md)
- [UX acceptance criteria](docs/UX-ACCEPTANCE.md)
