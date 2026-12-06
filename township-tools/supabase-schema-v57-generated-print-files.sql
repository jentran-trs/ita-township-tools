-- v57: files to print made by the app instead of uploaded. The first is the
-- sponsor table tents PDF: ticking sponsors on the Setup tab builds it in the
-- browser and keeps one row per event up to date (rebuilt when the ticked
-- sponsors, their logos, or the event name/dates change).
--
-- generated  — what made the file ('sponsor_tents'); NULL = uploaded by hand.
-- source_key — fingerprint of what the file was built from, so the Setup tab
--              knows when it needs rebuilding.
--
-- SAFETY: new nullable columns + a partial unique index. Re-running is safe.

ALTER TABLE cert_print_files ADD COLUMN IF NOT EXISTS generated TEXT;
ALTER TABLE cert_print_files ADD COLUMN IF NOT EXISTS source_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS cert_print_files_generated_idx
  ON cert_print_files (course_id, generated) WHERE generated IS NOT NULL;
