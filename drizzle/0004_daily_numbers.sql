-- Daily numbers: steps and food against personal targets. See docs/DAILY-NUMBERS.md.
-- Local SQLite holds one implicit profile, so these tables have no user_id;
-- the single-row tables are pinned to id = 1. Nutrition totals are never
-- stored: they are summed from food_entries when read.
CREATE TABLE daily_targets (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  steps INTEGER CHECK (steps BETWEEN 0 AND 200000),
  calories INTEGER CHECK (calories BETWEEN 0 AND 20000),
  protein_g INTEGER CHECK (protein_g BETWEEN 0 AND 2000),
  carbs_g INTEGER CHECK (carbs_g BETWEEN 0 AND 2000),
  fat_g INTEGER CHECK (fat_g BETWEEN 0 AND 2000),
  updated_at TEXT NOT NULL
);

CREATE TABLE daily_steps (
  date TEXT PRIMARY KEY NOT NULL,
  steps INTEGER NOT NULL CHECK (steps BETWEEN 0 AND 200000),
  source TEXT NOT NULL CHECK (source IN ('manual', 'assistant', 'automation')),
  updated_at TEXT NOT NULL
);

CREATE TABLE food_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  date TEXT NOT NULL,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 200),
  calories INTEGER NOT NULL CHECK (calories BETWEEN 0 AND 10000),
  protein_g REAL NOT NULL CHECK (protein_g BETWEEN 0 AND 1000),
  carbs_g REAL NOT NULL CHECK (carbs_g BETWEEN 0 AND 1000),
  fat_g REAL NOT NULL CHECK (fat_g BETWEEN 0 AND 1000),
  created_at TEXT NOT NULL
);
CREATE INDEX food_entries_date_idx ON food_entries (date);

CREATE TABLE ingest_tokens (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
