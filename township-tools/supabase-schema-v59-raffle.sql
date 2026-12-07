-- v59: Raffle (prize drawing on the projector). One row per person per event
-- once they're entered in the raffle (e.g. turned in the sponsor passport; the
-- scanner's Raffle mode or a typed badge number) and/or have won.
--
-- entered_at / entered_by — put in the raffle, and by whom (scanner name or admin).
-- won_at / won_by         — drawn as a winner (cleared by "Clear winners").
--
-- Written only by server routes (service role). RLS on with no policies.
-- SAFETY: new table only. Re-running is safe.

CREATE TABLE IF NOT EXISTS cert_raffle_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES cert_courses(id) ON DELETE CASCADE,
  registrant_id UUID NOT NULL REFERENCES cert_registrants(id) ON DELETE CASCADE,
  entered_at TIMESTAMPTZ,
  entered_by TEXT,
  won_at TIMESTAMPTZ,
  won_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, registrant_id)
);
CREATE INDEX IF NOT EXISTS cert_raffle_entries_course_idx ON cert_raffle_entries (course_id);
ALTER TABLE cert_raffle_entries ENABLE ROW LEVEL SECURITY;
