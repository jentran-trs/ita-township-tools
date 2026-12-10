-- v60: a question/warning for the check-in desk to ask a registrant at their
-- next check-in (e.g. "Ask if they still need a vegetarian lunch tomorrow").
-- Separate from desk_note (v53). Set in Attendees -> Edit or from the scanner;
-- shown in red on the scanner and the check-in turns into a warning until it
-- is cleared ("Asked, remove it"). Not touched by AMO imports.
alter table cert_registrants add column if not exists ask_note text;
alter table cert_registrants add column if not exists ask_note_by text;
alter table cert_registrants add column if not exists ask_note_at timestamptz;
-- Once asked, the desk can save the answer. The question then stops showing
-- as a warning on the scanner; the office sees both on the Attendees tab.
alter table cert_registrants add column if not exists ask_answer text;
alter table cert_registrants add column if not exists ask_answered_by text;
alter table cert_registrants add column if not exists ask_answered_at timestamptz;
