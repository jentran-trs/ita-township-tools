-- v62: lunch break taken out of hours attended, and a quick "attended" mark
-- for people who don't get certificates (sponsors, speakers, ITA staff…).
alter table cert_courses add column if not exists lunch_minutes integer
  check (lunch_minutes is null or (lunch_minutes >= 0 and lunch_minutes <= 240));
-- Optional: when lunch starts (Eastern). Unset = taken out for anyone there
-- at the middle of the event day.
alter table cert_courses add column if not exists lunch_start_time time;

alter table cert_registrants add column if not exists attended_marked_at timestamptz;
alter table cert_registrants add column if not exists attended_marked_by text;
