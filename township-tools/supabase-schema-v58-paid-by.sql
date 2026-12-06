-- v58: "Someone else will pay for them". At check-in the desk can say that
-- another person at the same event (e.g. their trustee) is paying for this
-- registration. The scanner then asks to collect it when that person checks in
-- (or from their "Record payment"), and the Attendees tab shows who's paying.
--
-- paid_by_id    — the registration (same event) that will pay for this one.
-- paid_by_set_by — who set it (scanner name or admin), for the record.
--
-- SAFETY: new nullable columns only. Re-running is safe.

ALTER TABLE cert_registrants ADD COLUMN IF NOT EXISTS paid_by_id UUID REFERENCES cert_registrants(id) ON DELETE SET NULL;
ALTER TABLE cert_registrants ADD COLUMN IF NOT EXISTS paid_by_set_by TEXT;
CREATE INDEX IF NOT EXISTS cert_registrants_paid_by_idx ON cert_registrants (paid_by_id) WHERE paid_by_id IS NOT NULL;
