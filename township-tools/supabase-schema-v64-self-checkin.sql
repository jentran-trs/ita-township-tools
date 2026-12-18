-- v64: attendees check themselves in and out on the self check-in tablet.
-- Their check-ins/outs are saved with source 'self' (shown as "Self check-in tablet").
alter table cert_attendance_scans drop constraint if exists cert_attendance_scans_source_check;
alter table cert_attendance_scans
  add constraint cert_attendance_scans_source_check
  check (source in ('scan', 'name_search', 'manual', 'self'));
