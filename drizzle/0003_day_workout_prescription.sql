ALTER TABLE days ADD COLUMN workout_prescription_json TEXT;
ALTER TABLE days ADD COLUMN workout_prescription_revision INTEGER NOT NULL DEFAULT 0
  CHECK (workout_prescription_revision >= 0);
