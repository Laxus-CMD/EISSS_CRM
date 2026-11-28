-- Operations: sales orders and their link to one invoice. Slice 4.2b.
-- An order is a snapshot of lines for a customer. It gets an internal number when it is first
-- confirmed, from operations_counters (kind sales_order), as the last write. After confirm only the
-- invoice link may be set, once. Operations holds foreign keys to accounting_documents and never
-- reads that table.
CREATE TABLE sales_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts (id),
  deal_id             uuid REFERENCES deals (id),
  -- The accepted quote this order was made from. A quote makes at most one order.
  quote_id            uuid UNIQUE REFERENCES quotes (id),
  request_id          uuid NOT NULL,
  request_hash        text NOT NULL CHECK (char_length(request_hash) = 64),
  -- Null while a draft, and for a draft that was cancelled. A cancelled order keeps the number it had.
  number              bigint CHECK (number > 0),
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  ordered_on          date NOT NULL,
  memo                text CHECK (char_length(memo) <= 2000),
  -- Set once, together, when finance turns the order into a draft invoice. Never cleared.
  invoice_entity_id   uuid REFERENCES legal_entities (id),
  invoice_document_id  uuid UNIQUE REFERENCES accounting_documents (id),
  is_sample           boolean NOT NULL DEFAULT false,
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by          uuid NOT NULL REFERENCES users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, request_id),
  UNIQUE (number),
  CHECK (status = 'cancelled' OR (status = 'draft') = (number IS NULL)),
  CHECK ((invoice_document_id IS NULL) = (invoice_entity_id IS NULL)),
  CHECK (invoice_document_id IS NULL OR status = 'confirmed')
);
CREATE INDEX sales_orders_account ON sales_orders (account_id);
CREATE INDEX sales_orders_created ON sales_orders (created_at DESC, id);

CREATE TABLE sales_order_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES sales_orders (id),
  line_no          integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  item_id          uuid REFERENCES items (id),
  description      text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  -- Thousandths of a unit.
  quantity_milli   bigint NOT NULL CHECK (quantity_milli > 0 AND quantity_milli <= 1000000000000),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor BETWEEN 0 AND 100000000000000),
  line_total_minor bigint NOT NULL CHECK (line_total_minor BETWEEN 0 AND 100000000000000),
  UNIQUE (order_id, line_no),
  -- No rounding: the total is exactly quantity times price.
  CHECK (line_total_minor::numeric * 1000 = quantity_milli::numeric * unit_price_minor)
);
CREATE INDEX sales_order_lines_item ON sales_order_lines (item_id) WHERE item_id IS NOT NULL;

-- An order always starts as a draft with no number, at version 1.
CREATE FUNCTION sales_order_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'draft' OR NEW.number IS NOT NULL OR NEW.version <> 1 THEN
    RAISE EXCEPTION 'A new sales order must be a draft with no number at version 1';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_order_insert BEFORE INSERT ON sales_orders
FOR EACH ROW EXECUTE FUNCTION sales_order_insert_guard();

-- The column lists below are the only columns a change may touch. A new column on sales_orders is
-- frozen by default: add it to draft_edit only if a draft may edit it, to moving only if a status
-- move may touch it, and to linking only if the invoice link may set it.
CREATE FUNCTION protect_sales_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counter bigint;
  draft_edit text[] := ARRAY['deal_id', 'ordered_on', 'memo', 'version', 'updated_at'];
  moving text[] := ARRAY['status', 'number', 'version', 'updated_at'];
  linking text[] := ARRAY['invoice_entity_id', 'invoice_document_id', 'version', 'updated_at'];
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Sales orders cannot be deleted';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A sales order change must raise the version by one';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF to_jsonb(NEW) - draft_edit <> to_jsonb(OLD) - draft_edit THEN
      RAISE EXCEPTION 'Only the deal, order date and memo of a draft sales order can change';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'confirmed' AND NEW.status = 'confirmed' THEN
    -- The one change a confirmed order allows: the invoice link, from null to a value, together.
    IF to_jsonb(NEW) - linking <> to_jsonb(OLD) - linking THEN
      RAISE EXCEPTION 'A confirmed sales order is frozen except for its invoice link';
    END IF;
    IF OLD.invoice_document_id IS NOT NULL OR OLD.invoice_entity_id IS NOT NULL THEN
      RAISE EXCEPTION 'A sales order has one invoice, and its link is set only once';
    END IF;
    IF NEW.invoice_document_id IS NULL OR NEW.invoice_entity_id IS NULL THEN
      RAISE EXCEPTION 'The invoice link needs a document and its entity together';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - moving <> to_jsonb(OLD) - moving THEN
    RAISE EXCEPTION 'After draft a sales order only changes status';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF NEW.number IS NULL THEN RAISE EXCEPTION 'A confirmed sales order needs a number'; END IF;
    IF NOT EXISTS (SELECT 1 FROM sales_order_lines WHERE order_id = OLD.id) THEN
      RAISE EXCEPTION 'A sales order needs at least one line before it is confirmed';
    END IF;
    IF (SELECT coalesce(sum(line_total_minor), 0) FROM sales_order_lines WHERE order_id = OLD.id) <= 0 THEN
      RAISE EXCEPTION 'A sales order needs a total above zero before it is confirmed';
    END IF;
    -- The number must be the one the counter just gave, so it is unique and gapless.
    SELECT last_number INTO counter FROM operations_counters WHERE kind = 'sales_order' FOR SHARE;
    IF counter IS DISTINCT FROM NEW.number THEN
      RAISE EXCEPTION 'A sales order takes the number the counter just gave';
    END IF;
  ELSIF OLD.status = 'draft' AND NEW.status = 'cancelled' THEN
    IF NEW.number IS NOT NULL THEN RAISE EXCEPTION 'A cancelled draft takes no number'; END IF;
  ELSIF OLD.status = 'confirmed' AND NEW.status = 'cancelled' THEN
    IF OLD.invoice_document_id IS NOT NULL THEN RAISE EXCEPTION 'An invoiced sales order cannot be cancelled'; END IF;
    IF NEW.number IS DISTINCT FROM OLD.number THEN RAISE EXCEPTION 'A sales order number never changes'; END IF;
  ELSE
    RAISE EXCEPTION 'A % sales order cannot become %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_order_guard BEFORE UPDATE OR DELETE ON sales_orders
FOR EACH ROW EXECUTE FUNCTION protect_sales_order();
CREATE TRIGGER sales_order_truncate BEFORE TRUNCATE ON sales_orders
FOR EACH STATEMENT EXECUTE FUNCTION protect_sales_order();

-- Lines change only while the parent is a draft. The parent is read FOR SHARE, so a confirm waits
-- for a line write in flight, and a line write waits for a confirm and then sees it.
CREATE FUNCTION protect_sales_order_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Sales order lines cannot be truncated';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO state FROM sales_orders WHERE id = OLD.order_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the sales order is a draft';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.order_id <> OLD.order_id) THEN
    SELECT status INTO state FROM sales_orders WHERE id = NEW.order_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the sales order is a draft';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_order_line_guard BEFORE INSERT OR UPDATE OR DELETE ON sales_order_lines
FOR EACH ROW EXECUTE FUNCTION protect_sales_order_line();
CREATE TRIGGER sales_order_line_truncate BEFORE TRUNCATE ON sales_order_lines
FOR EACH STATEMENT EXECUTE FUNCTION protect_sales_order_line();
