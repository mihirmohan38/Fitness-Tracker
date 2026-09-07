PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  starts_on TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS days (
  id TEXT PRIMARY KEY NOT NULL,
  date TEXT NOT NULL,
  program_id TEXT NOT NULL REFERENCES programs(id),
  note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS days_date_unique ON days(date);
CREATE INDEX IF NOT EXISTS days_date_idx ON days(date);

CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY NOT NULL,
  day_id TEXT NOT NULL REFERENCES days(id),
  block_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  replacement TEXT,
  started_at TEXT,
  completed_at TEXT,
  note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS blocks_day_key_unique ON blocks(day_id, block_key);
CREATE INDEX IF NOT EXISTS blocks_day_idx ON blocks(day_id);

CREATE TABLE IF NOT EXISTS sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  block_id TEXT NOT NULL REFERENCES blocks(id),
  exercise_key TEXT NOT NULL,
  set_number INTEGER NOT NULL,
  load_mode TEXT NOT NULL,
  load_value REAL,
  load_unit TEXT,
  band_label TEXT,
  reps INTEGER,
  left_reps INTEGER,
  right_reps INTEGER,
  rir REAL,
  rest_seconds INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}',
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS sets_block_exercise_number_unique ON sets(block_id, exercise_key, set_number);
CREATE INDEX IF NOT EXISTS sets_exercise_history_idx ON sets(exercise_key, completed_at);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  block_id TEXT NOT NULL REFERENCES blocks(id),
  activity_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  duration_seconds INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}',
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS activities_block_key_unique ON activities(block_id, activity_key);
