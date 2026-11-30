-- v51: notes on each file to print (for whoever prints), and an optional
-- Name Badge sponsor whose logo prints on the badge front and back.
ALTER TABLE cert_print_files
  ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE cert_courses
  ADD COLUMN IF NOT EXISTS badge_sponsor_logo_url text,
  ADD COLUMN IF NOT EXISTS badge_sponsor_name text;
