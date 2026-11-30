-- Lead conversion records who converted and under which request, so a retry of the same request
-- can be answered with what the first one did. The thread gains system entries (conversion and
-- record links), which are written by the service in the transaction that makes the change.

ALTER TABLE leads
  ADD COLUMN converted_by uuid REFERENCES users (id),
  ADD COLUMN convert_request_id uuid;

-- A conversion made before this column existed has no converter on record; later ones always do.
CREATE UNIQUE INDEX leads_convert_request_key ON leads (convert_request_id) WHERE convert_request_id IS NOT NULL;

-- Replace the thread's kind checks (their generated names are not relied on) with named ones.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'pursuit_thread'::regclass AND contype = 'c' LOOP
    EXECUTE format('ALTER TABLE pursuit_thread DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$$;

ALTER TABLE pursuit_thread
  ADD CONSTRAINT pursuit_thread_kind CHECK (kind IN ('post', 'stage_change', 'system')),
  ADD CONSTRAINT pursuit_thread_body_len CHECK (char_length(body) <= 4000),
  ADD CONSTRAINT pursuit_thread_post_shape CHECK (kind <> 'post' OR (body IS NOT NULL AND char_length(btrim(body)) >= 1 AND from_stage_id IS NULL AND to_stage_id IS NULL)),
  ADD CONSTRAINT pursuit_thread_system_shape CHECK (kind <> 'system' OR (body IS NOT NULL AND char_length(btrim(body)) >= 1 AND from_stage_id IS NULL AND to_stage_id IS NULL)),
  ADD CONSTRAINT pursuit_thread_stage_shape CHECK (kind <> 'stage_change' OR (from_stage_id IS NOT NULL AND to_stage_id IS NOT NULL AND from_stage_id <> to_stage_id AND body IS NULL));

-- The stage-entry rule for PO is configuration, empty until the owner approves it.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'classification_config'::regclass AND contype = 'c' LOOP
    EXECUTE format('ALTER TABLE classification_config DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$$;
ALTER TABLE classification_config ADD CONSTRAINT classification_config_key CHECK (key IN ('profitability', 'customer_tier', 'label_product_project', 'po_requirements'));
