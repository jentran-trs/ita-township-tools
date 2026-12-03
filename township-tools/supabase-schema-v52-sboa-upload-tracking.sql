-- v52: attendees track which certificates they've uploaded to the SBOA
-- Election Official Certification of Training Courses gateway.
-- Self-reported from the public lookup page; ITA can't see the SBOA gateway,
-- so this is the attendee's own checklist.
alter table certificates add column if not exists sboa_uploaded_at timestamptz;

-- One-time codes emailed to the address on a certificate before the attendee
-- can tick "Uploaded to SBOA" (no accounts). Server-only (service role).
create table if not exists cert_email_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cert_email_codes_email_idx on cert_email_codes (email, created_at desc);
alter table cert_email_codes enable row level security;
