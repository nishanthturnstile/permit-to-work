UPDATE daily_drafts
SET content = content - 'asset' - 'risk'
WHERE content ?| ARRAY['asset', 'risk'];
--> statement-breakpoint
UPDATE daily_drafts
SET content = jsonb_set(content, '{workers}', jsonb_build_array(jsonb_build_object(
  'id', gen_random_uuid(), 'name', '', 'insurer', '', 'policy', '', 'expiry', ''
)))
WHERE content->'workers' = '[]'::jsonb;
--> statement-breakpoint
UPDATE daily_permit_revisions
SET snapshot = jsonb_set(snapshot, '{content}', (snapshot->'content') - 'asset' - 'risk')
WHERE (snapshot->'content') ?| ARRAY['asset', 'risk'];
