-- Operations: projects with a budget, and the project link on purchase orders. Slice 4.5a.
-- A project groups cost. Its budget is whole centavos, and NULL means no budget set (never zero).
-- The code is unique ignoring case and archived projects keep theirs. Only an active project can take
-- a new purchase order link. Slice 4.5b adds the document tags (migration 018).
CREATE TABLE projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 40 AND code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'),
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  -- The customer (or any account) the project is for. Checked by the CRM functions in the service.
  account_id   uuid REFERENCES accounts (id),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'closed')),
  starts_on    date,
  ends_on      date,
  -- Whole centavos. NULL means no budget set, which is not zero.
  budget_minor bigint CHECK (budget_minor BETWEEN 0 AND 100000000000000),
  currency     text NOT NULL DEFAULT 'PHP' CHECK (currency = 'PHP'),
  memo         text CHECK (char_length(memo) <= 2000),
  is_sample    boolean NOT NULL DEFAULT false,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at  timestamptz,
  archived_by  uuid REFERENCES users (id),
  created_by   uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);
CREATE UNIQUE INDEX projects_code_unique ON projects (lower(code));
CREATE INDEX projects_account ON projects (account_id) WHERE account_id IS NOT NULL;

-- A project is never deleted, a change raises the version by one, and a new project starts at version 1.
CREATE FUNCTION protect_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Projects cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN RAISE EXCEPTION 'A new project starts at version 1'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A project change must raise the version by one';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER project_guard BEFORE INSERT OR UPDATE OR DELETE ON projects
FOR EACH ROW EXECUTE FUNCTION protect_project();
CREATE TRIGGER project_truncate BEFORE TRUNCATE ON projects
FOR EACH STATEMENT EXECUTE FUNCTION protect_project();

ALTER TABLE purchase_orders ADD COLUMN project_id uuid REFERENCES projects (id);
CREATE INDEX purchase_orders_project ON purchase_orders (project_id) WHERE project_id IS NOT NULL;

-- A purchase order links to a project only when the project is active (read FOR SHARE, so a close waits
-- for the link in flight, or the link sees the close). An unchanged link is never rechecked, so a PO
-- keeps its project after the project closes.
CREATE FUNCTION purchase_order_project_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  gone timestamptz;
BEGIN
  IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN RETURN NEW; END IF;
  SELECT status, archived_at INTO state, gone FROM projects WHERE id = NEW.project_id FOR SHARE;
  IF state IS DISTINCT FROM 'active' OR gone IS NOT NULL THEN
    RAISE EXCEPTION 'A purchase order can link only to an active project';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_order_project BEFORE INSERT OR UPDATE ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION purchase_order_project_check();

-- Replaces the purchase order guard of migration 016 (014 and 016 stay as they were). Every branch is the
-- same. The one change: project_id joins the columns a draft may edit. After submit it is frozen, because
-- the other branches list the only columns they may touch and project_id is not among them.
CREATE OR REPLACE FUNCTION protect_purchase_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counter bigint;
  total numeric;
  draft_edit text[] := ARRAY['ordered_on', 'expected_on', 'memo', 'project_id', 'version', 'updated_at'];
  submitting text[] := ARRAY['status', 'number', 'submitted_by', 'submitted_at', 'version', 'updated_at'];
  deciding text[] := ARRAY['status', 'approved_by', 'approved_at', 'reject_reason', 'version', 'updated_at'];
  cancelling text[] := ARRAY['status', 'version', 'updated_at'];
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Purchase orders cannot be deleted';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A purchase order change must raise the version by one';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF to_jsonb(NEW) - draft_edit <> to_jsonb(OLD) - draft_edit THEN
      RAISE EXCEPTION 'Only the dates, memo and project of a draft purchase order can change';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    IF to_jsonb(NEW) - submitting <> to_jsonb(OLD) - submitting THEN
      RAISE EXCEPTION 'Submitting only sets the status, number and submitter';
    END IF;
    IF NEW.number IS NULL THEN RAISE EXCEPTION 'A submitted purchase order needs a number'; END IF;
    IF NOT EXISTS (SELECT 1 FROM purchase_order_lines WHERE purchase_order_id = OLD.id) THEN
      RAISE EXCEPTION 'A purchase order needs at least one line before it is submitted';
    END IF;
    SELECT coalesce(sum(line_total_minor), 0) INTO total FROM purchase_order_lines WHERE purchase_order_id = OLD.id;
    IF total <= 0 THEN RAISE EXCEPTION 'A purchase order needs a total above zero before it is submitted'; END IF;
    -- The number must be the one the counter just gave, so it is unique and gapless.
    SELECT last_number INTO counter FROM operations_counters WHERE kind = 'purchase_order' FOR SHARE;
    IF counter IS DISTINCT FROM NEW.number THEN
      RAISE EXCEPTION 'A purchase order takes the number the counter just gave';
    END IF;
  ELSIF OLD.status = 'draft' AND NEW.status = 'cancelled' THEN
    IF to_jsonb(NEW) - cancelling <> to_jsonb(OLD) - cancelling THEN
      RAISE EXCEPTION 'Cancelling only changes the status';
    END IF;
  ELSIF OLD.status = 'submitted' AND NEW.status IN ('approved', 'rejected') THEN
    IF to_jsonb(NEW) - deciding <> to_jsonb(OLD) - deciding THEN
      RAISE EXCEPTION 'A decision only sets the status and the decision columns';
    END IF;
  ELSIF OLD.status IN ('submitted', 'approved') AND NEW.status = 'cancelled' THEN
    IF to_jsonb(NEW) - cancelling <> to_jsonb(OLD) - cancelling THEN
      RAISE EXCEPTION 'Cancelling only changes the status';
    END IF;
    IF EXISTS (SELECT 1 FROM goods_receipts WHERE po_id = OLD.id) THEN
      RAISE EXCEPTION 'A purchase order with goods received cannot be cancelled' USING ERRCODE = 'P0409';
    END IF;
  ELSE
    RAISE EXCEPTION 'A % purchase order cannot become %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
