-- v55: blank badges (type bar only, for walk-ins' NIIMBOT labels) marked
-- printed on the badge print page. They aren't anyone's badge, so the mark
-- lives on the event: { "attendee": { "at", "by", "sheets" }, "sponsor": {…} }.
alter table cert_courses add column if not exists blank_badges_printed jsonb;
