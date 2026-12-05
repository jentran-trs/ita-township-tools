-- v53: a short note for the check-in desk on a registrant (e.g. "Payment
-- arranged with the trustee, don't collect"). Set in the admin Registrants tab
-- (Edit), shown on the scanner. Not touched by AMO imports.
alter table cert_registrants add column if not exists desk_note text;
