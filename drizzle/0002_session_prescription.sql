ALTER TABLE blocks ADD COLUMN session_prescription_json TEXT;
ALTER TABLE blocks ADD COLUMN prescription_revision INTEGER NOT NULL DEFAULT 0 CHECK (prescription_revision >= 0);
