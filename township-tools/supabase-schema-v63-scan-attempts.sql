-- v63: every result the scanner shows (check-in/out tries, refusals, payment
-- screens…), saved even when nothing was recorded, as a backlog to refer to.
create table if not exists cert_scan_attempts (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references cert_courses(id) on delete cascade,
  client_id text not null unique,
  registrant_id uuid references cert_registrants(id) on delete set null,
  person_name text,
  mode text,            -- in | out | raffle
  kind text,            -- ok | warn | error | info
  title text not null,
  detail text,
  recorded boolean not null default false, -- a check-in/out was saved by this try
  attempted_at timestamptz not null,
  received_at timestamptz not null default now(),
  device_label text,
  device text
);
create index if not exists cert_scan_attempts_course on cert_scan_attempts (course_id, attempted_at);
create index if not exists cert_scan_attempts_person on cert_scan_attempts (registrant_id);
alter table cert_scan_attempts enable row level security;
