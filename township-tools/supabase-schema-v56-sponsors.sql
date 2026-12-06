-- v56: saved sponsors (name + logo) for the Certificate & Badge Generator, so
-- repeating sponsors don't need their logo uploaded for every event.
-- Used for sponsor table tents (picked per event, cert_courses.tent_sponsor_ids)
-- and as a quick pick for the Name Badge sponsor (v51).
--
-- RLS on with no policies: every read/write goes through superadmin API routes
-- using the service-role client. Logos live in the public `report-assets`
-- bucket under certificates/sponsors/.
--
-- SAFETY: new table + new nullable column only. Re-running is safe.

CREATE TABLE IF NOT EXISTS cert_sponsors (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  logo_url    TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cert_sponsors_name_idx ON cert_sponsors (lower(name));
ALTER TABLE cert_sponsors ENABLE ROW LEVEL SECURITY;

-- The sponsors ticked for this event's table tents (array of cert_sponsors ids).
ALTER TABLE cert_courses ADD COLUMN IF NOT EXISTS tent_sponsor_ids JSONB;
