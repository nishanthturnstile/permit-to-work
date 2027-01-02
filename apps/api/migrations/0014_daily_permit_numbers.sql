CREATE TABLE daily_permit_numbers (
  permit_id uuid PRIMARY KEY REFERENCES daily_drafts(id),
  number integer GENERATED ALWAYS AS IDENTITY NOT NULL UNIQUE
);
--> statement-breakpoint
INSERT INTO daily_permit_numbers (permit_id)
SELECT permit_id
FROM daily_permit_revisions
GROUP BY permit_id
ORDER BY min(submitted_at), permit_id;
