-- v61: which phone recorded each check-in/out and door payment, e.g.
-- "iPhone · Safari · #A3F2" (the #code is made once per phone and kept in its
-- browser). The name typed on the scanner (device_label / recorded_by) says
-- who; this says which phone, so a phone handed to someone else still shows.
alter table cert_attendance_scans add column if not exists device text;
alter table cert_payments add column if not exists device text;
