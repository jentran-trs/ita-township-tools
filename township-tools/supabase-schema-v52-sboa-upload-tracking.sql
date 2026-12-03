-- v52: attendees track which certificates they've uploaded to the SBOA
-- Election Official Certification of Training Courses gateway.
-- Self-reported from the public lookup page (no accounts); ITA can't see the
-- SBOA gateway, so this is the attendee's own checklist.
alter table certificates add column if not exists sboa_uploaded_at timestamptz;
