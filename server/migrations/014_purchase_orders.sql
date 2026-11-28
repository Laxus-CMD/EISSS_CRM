-- Operations: purchase orders with approval. Slice 4.3a.
-- A PO is an order to a supplier with lines at an agreed unit price (not a cost). It gets an internal
-- number from operations_counters (kind purchase_order) when it is first submitted, as the last
-- write. After submit the lines and header are frozen and only the status and decision columns move.
-- The approver (or rejecter) is never the creator and never the submitter: a CHECK enforces it.
-- Receiving status is not stored. Slice 4.3b derives it and adds the guard that blocks cancelling a
-- PO once something is received.
CREATE TABLE purchase_orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id   uuid NOT NULL REFERENCES accounts (id),
  request_id    uuid NOT NULL,
  request_hash  text NOT NULL CHECK (char_length(request_hash) = 64),
  -- Null while a draft, and for a draft that was cancelled. A cancelled PO keeps the number it had.
  number        bigint CHECK (number > 0),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'cancelled')),
  ordered_on    date NOT NULL,
  expected_on   date,
  memo          text CHECK (char_length(memo) <= 2000),
  submitted_by  uuid REFERENCES users (id),
  submitted_at  timestamptz,
  -- The decision maker for both outcomes: approved_by is who approved or who rejected. The status says which.
  approved_by   uuid REFERENCES users (id),
  approved_at   timestamptz,
  reject_reason text CHECK (char_length(reject_reason) BETWEEN 1 AND 500),
  is_sample     boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by    uuid NOT NULL REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, request_id),
  UNIQUE (number),
  CHECK (expected_on IS NULL OR expected_on >= ordered_on),
  CHECK (status = 'cancelled' OR (status = 'draft') = (number IS NULL)),
  CHECK ((submitted_by IS NULL) = (submitted_at IS NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (status <> 'draft' OR submitted_by IS NULL),
  CHECK (status NOT IN ('submitted', 'approved', 'rejected') OR submitted_by IS NOT NULL),
  CHECK (status NOT IN ('draft', 'submitted') OR (approved_by IS NULL AND reject_reason IS NULL)),
  CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND reject_reason IS NULL)),
  CHECK (status <> 'rejected' OR (approved_by IS NOT NULL AND reject_reason IS NOT NULL)),
  -- Maker and checker: whoever decides is neither the creator nor the submitter.
  CHECK (approved_by IS NULL OR (approved_by <> created_by AND approved_by IS DISTINCT FROM submitted_by))
);
CREATE INDEX purchase_orders_supplier ON purchase_orders (supplier_id);
CREATE INDEX purchase_orders_created ON purchase_orders (created_at DESC, id);

CREATE TABLE purchase_order_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders (id),
  line_no           integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  item_id           uuid REFERENCES items (id),
  description       text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  -- Thousandths of a unit.
  quantity_milli    bigint NOT NULL CHECK (quantity_milli > 0 AND quantity_milli <= 1000000000000),
  -- The price agreed with the supplier, in centavos. It is not a cost and items hold no cost.
  unit_price_minor  bigint NOT NULL CHECK (unit_price_minor BETWEEN 0 AND 100000000000000),
  line_total_minor  bigint NOT NULL CHECK (line_total_minor BETWEEN 0 AND 100000000000000),
  UNIQUE (purchase_order_id, line_no),
  -- No rounding: the total is exactly quantity times price.
  CHECK (line_total_minor::numeric * 1000 = quantity_milli::numeric * unit_price_minor)
);
CREATE INDEX purchase_order_lines_item ON purchase_order_lines (item_id) WHERE item_id IS NOT NULL;

-- A PO always starts as a draft with no number at version 1.
CREATE FUNCTION purchase_order_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'draft' OR NEW.number IS NOT NULL OR NEW.version <> 1 THEN
    RAISE EXCEPTION 'A new purchase order must be a draft with no number at version 1';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_order_insert BEFORE INSERT ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION purchase_order_insert_guard();

-- The column lists below are the only columns a change may touch. A new column on purchase_orders
-- is frozen by default. Slice 4.5 adds project_id here on purpose.
CREATE FUNCTION protect_purchase_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counter bigint;
  total numeric;
  draft_edit text[] := ARRAY['ordered_on', 'expected_on', 'memo', 'version', 'updated_at'];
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
      RAISE EXCEPTION 'Only the dates and memo of a draft purchase order can change';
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
    -- Slice 4.3b adds the guard here: an approved PO with anything received cannot be cancelled.
    IF to_jsonb(NEW) - cancelling <> to_jsonb(OLD) - cancelling THEN
      RAISE EXCEPTION 'Cancelling only changes the status';
    END IF;
  ELSE
    RAISE EXCEPTION 'A % purchase order cannot become %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_order_guard BEFORE UPDATE OR DELETE ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION protect_purchase_order();
CREATE TRIGGER purchase_order_truncate BEFORE TRUNCATE ON purchase_orders
FOR EACH STATEMENT EXECUTE FUNCTION protect_purchase_order();

-- Lines change only while the parent is a draft. The parent is read FOR SHARE, so a submit waits for
-- a line write in flight, and a line write waits for a submit and then sees it.
CREATE FUNCTION protect_purchase_order_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Purchase order lines cannot be truncated';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO state FROM purchase_orders WHERE id = OLD.purchase_order_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the purchase order is a draft';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.purchase_order_id <> OLD.purchase_order_id) THEN
    SELECT status INTO state FROM purchase_orders WHERE id = NEW.purchase_order_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the purchase order is a draft';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_order_line_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
FOR EACH ROW EXECUTE FUNCTION protect_purchase_order_line();
CREATE TRIGGER purchase_order_line_truncate BEFORE TRUNCATE ON purchase_order_lines
FOR EACH STATEMENT EXECUTE FUNCTION protect_purchase_order_line();
