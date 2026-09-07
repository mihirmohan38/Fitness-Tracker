PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS week_adjustments (
  program_id TEXT NOT NULL REFERENCES programs(id),
  week_start TEXT NOT NULL,
  mapping_json TEXT NOT NULL DEFAULT '{}',
  previous_mapping_json TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (program_id, week_start)
);
