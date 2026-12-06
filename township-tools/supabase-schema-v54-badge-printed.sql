-- v54: which name badges have been printed. Whoever prints (Lydia, or the
-- admin) marks a batch as printed on the badge print page; the next time a
-- new attendee list is imported, "Not printed yet" picks out just the new
-- badges. NULL = not printed yet.
alter table cert_registrants add column if not exists badge_printed_at timestamptz;
alter table cert_registrants add column if not exists badge_printed_by text;
