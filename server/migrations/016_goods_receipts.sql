-- Operations: goods receipts and the bill link. Slice 4.3b.
-- A receipt is posted when it is made, so it takes its internal number (operations_counters kind
-- goods_receipt) at insert, and a trigger checks the number is the one the counter just gave. A receipt is
-- immutable except for the bill link, which goes from null to a value once. Received quantity per PO line
-- never passes the ordered quantity: the line insert trigger locks the PO line and checks the sum. Lines
-- are immutable. Stock-in movements point at receipt lines through the foreign key added at the end.
CREATE TABLE goods_receipts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id                uuid NOT NULL REFERENCES purchase_orders (id),
  number               bigint NOT NULL CHECK (number > 0),
  received_on          date NOT NULL,
  received_by          uuid NOT NULL REFERENCES users (id),
  memo                 text CHECK (char_length(memo) <= 2000),
  -- The supplier's own invoice reference. It goes to the memo of the bill.
  supplier_invoice_ref text CHECK (char_length(supplier_invoice_ref) BETWEEN 1 AND 100),
  request_id           uuid NOT NULL,
  request_hash         text NOT NULL CHECK (char_length(request_hash) = 64),
  bill_entity_id       uuid REFERENCES legal_entities (id),
  bill_document_id     uuid UNIQUE REFERENCES accounting_documents (id),
  is_sample            boolean NOT NULL DEFAULT false,
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (received_by, request_id),
  UNIQUE (number),
  CHECK ((bill_entity_id IS NULL) = (bill_document_id IS NULL))
);
CREATE INDEX goods_receipts_po ON goods_receipts (po_id, created_at);

CREATE TABLE goods_receipt_lines (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id     uuid NOT NULL REFERENCES goods_receipts (id),
  line_no        integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  po_line_id     uuid NOT NULL REFERENCES purchase_order_lines (id),
  -- Thousandths of a unit.
  quantity_milli bigint NOT NULL CHECK (quantity_milli > 0 AND quantity_milli <= 1000000000000),
  UNIQUE (receipt_id, line_no),
  UNIQUE (receipt_id, po_line_id)
);
CREATE INDEX goods_receipt_lines_po_line ON goods_receipt_lines (po_line_id);

-- A new receipt: the PO is approved, the date is sane, and the number is the one the counter just gave.
CREATE FUNCTION goods_receipt_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  ordered date;
  counter bigint;
BEGIN
  IF NEW.bill_document_id IS NOT NULL OR NEW.bill_entity_id IS NOT NULL OR NEW.version <> 1 THEN
    RAISE EXCEPTION 'A new goods receipt has no bill and starts at version 1';
  END IF;
  SELECT status, ordered_on INTO state, ordered FROM purchase_orders WHERE id = NEW.po_id FOR SHARE;
  IF state IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Goods can be received only against an approved purchase order';
  END IF;
  IF NEW.received_on < ordered THEN
    RAISE EXCEPTION 'Goods cannot be received before the purchase order date';
  END IF;
  IF NEW.received_on > ((now() AT TIME ZONE 'UTC')::date + 1) THEN
    RAISE EXCEPTION 'A goods receipt cannot be dated in the future';
  END IF;
  SELECT last_number INTO counter FROM operations_counters WHERE kind = 'goods_receipt' FOR SHARE;
  IF counter IS DISTINCT FROM NEW.number THEN
    RAISE EXCEPTION 'A goods receipt takes the number the counter just gave';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER goods_receipt_insert BEFORE INSERT ON goods_receipts
FOR EACH ROW EXECUTE FUNCTION goods_receipt_insert_guard();

-- Immutable, except the bill link: bill_entity_id and bill_document_id go from null to a value together,
-- once, with a version bump.
CREATE FUNCTION protect_goods_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  linking text[] := ARRAY['bill_entity_id', 'bill_document_id', 'version', 'updated_at'];
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Goods receipts cannot be deleted';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A goods receipt change must raise the version by one';
  END IF;
  IF to_jsonb(NEW) - linking <> to_jsonb(OLD) - linking THEN
    RAISE EXCEPTION 'A goods receipt cannot change. Only its bill link is set, once';
  END IF;
  IF OLD.bill_document_id IS NOT NULL OR OLD.bill_entity_id IS NOT NULL
     OR NEW.bill_document_id IS NULL OR NEW.bill_entity_id IS NULL THEN
    RAISE EXCEPTION 'The bill link of a goods receipt is set once, from empty to a bill';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER goods_receipt_guard BEFORE UPDATE OR DELETE ON goods_receipts
FOR EACH ROW EXECUTE FUNCTION protect_goods_receipt();
CREATE TRIGGER goods_receipt_truncate BEFORE TRUNCATE ON goods_receipts
FOR EACH STATEMENT EXECUTE FUNCTION protect_goods_receipt();

-- A line insert locks the PO line FOR UPDATE, so two receipts of the same PO line queue up, then checks
-- that the total received (this line included) is at most the ordered quantity. There is no tolerance.
-- The PO must be approved and own the PO line. Lines are immutable.
CREATE FUNCTION protect_goods_receipt_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_po uuid;
  receipt_po uuid;
  state text;
  ordered bigint;
  received bigint;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Goods receipt lines cannot be changed';
  END IF;
  SELECT po_id INTO receipt_po FROM goods_receipts WHERE id = NEW.receipt_id;
  SELECT purchase_order_id, quantity_milli INTO line_po, ordered FROM purchase_order_lines WHERE id = NEW.po_line_id FOR UPDATE;
  IF line_po IS DISTINCT FROM receipt_po THEN
    RAISE EXCEPTION 'A receipt line must be for a line of the same purchase order';
  END IF;
  SELECT status INTO state FROM purchase_orders WHERE id = receipt_po FOR SHARE;
  IF state IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Goods can be received only against an approved purchase order';
  END IF;
  SELECT coalesce(sum(quantity_milli), 0) INTO received FROM goods_receipt_lines WHERE po_line_id = NEW.po_line_id;
  IF received + NEW.quantity_milli > ordered THEN
    RAISE EXCEPTION 'Received quantity cannot pass the ordered quantity';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER goods_receipt_line_guard BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_lines
FOR EACH ROW EXECUTE FUNCTION protect_goods_receipt_line();
CREATE TRIGGER goods_receipt_line_truncate BEFORE TRUNCATE ON goods_receipt_lines
FOR EACH STATEMENT EXECUTE FUNCTION protect_goods_receipt_line();

-- Stock movements of kind receipt now point at a receipt line.
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_receipt_line_fk
  FOREIGN KEY (receipt_line_id) REFERENCES goods_receipt_lines (id);

-- Replaces the purchase order guard of migration 014 (014 stays as it was). The one change: a purchase
-- order with any receipt cannot be cancelled. Cancelling locks the PO row first, and a receipt insert
-- reads the PO FOR SHARE, so the two cannot both win.
CREATE OR REPLACE FUNCTION protect_purchase_order() RETURNS trigger LANGUAGE plpgsql AS $$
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
