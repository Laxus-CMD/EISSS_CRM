-- Operations: quotes and the shared counters for internal references. Slice 4.2a.
-- The counter table also serves sales orders, purchase orders and goods receipts, so later slices
-- add no counter table. A number is given when a quote first leaves draft, as the last write.
CREATE TABLE operations_counters (
  kind        text PRIMARY KEY CHECK (kind IN ('quote', 'sales_order', 'purchase_order', 'goods_receipt')),
  last_number bigint NOT NULL CHECK (last_number > 0)
);

-- The counter only goes up, and rows are never deleted. A quote takes the number the counter holds.
CREATE FUNCTION protect_operations_counter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operations counters cannot be deleted';
  END IF;
  IF NEW.kind <> OLD.kind OR NEW.last_number < OLD.last_number THEN
    RAISE EXCEPTION 'An operations counter only goes up';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER operations_counter_guard BEFORE UPDATE OR DELETE ON operations_counters
FOR EACH ROW EXECUTE FUNCTION protect_operations_counter();
CREATE TRIGGER operations_counter_truncate BEFORE TRUNCATE ON operations_counters
FOR EACH STATEMENT EXECUTE FUNCTION protect_operations_counter();

CREATE TABLE quotes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts (id),
  deal_id      uuid REFERENCES deals (id),
  request_id   uuid NOT NULL,
  request_hash text NOT NULL CHECK (char_length(request_hash) = 64),
  -- Null while a draft, and for a draft that was cancelled. A cancelled quote keeps the number it had.
  number       bigint CHECK (number > 0),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'cancelled')),
  -- Expired is computed from this date, never stored.
  valid_until  date,
  memo         text CHECK (char_length(memo) <= 2000),
  is_sample    boolean NOT NULL DEFAULT false,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by   uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, request_id),
  UNIQUE (number),
  CHECK (status = 'cancelled' OR (status = 'draft') = (number IS NULL))
);
CREATE INDEX quotes_account ON quotes (account_id);
CREATE INDEX quotes_created ON quotes (created_at DESC, id);

CREATE TABLE quote_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id         uuid NOT NULL REFERENCES quotes (id),
  line_no          integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  item_id          uuid REFERENCES items (id),
  description      text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  -- Thousandths of a unit.
  quantity_milli   bigint NOT NULL CHECK (quantity_milli > 0 AND quantity_milli <= 1000000000000),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor BETWEEN 0 AND 100000000000000),
  line_total_minor bigint NOT NULL CHECK (line_total_minor BETWEEN 0 AND 100000000000000),
  UNIQUE (quote_id, line_no),
  -- No rounding: the total is exactly quantity times price.
  CHECK (line_total_minor::numeric * 1000 = quantity_milli::numeric * unit_price_minor)
);
CREATE INDEX quote_lines_item ON quote_lines (item_id) WHERE item_id IS NOT NULL;

-- A quote always starts as a draft with no number, at version 1.
CREATE FUNCTION quote_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'draft' OR NEW.number IS NOT NULL OR NEW.version <> 1 THEN
    RAISE EXCEPTION 'A new quote must be a draft with no number at version 1';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER quote_insert BEFORE INSERT ON quotes
FOR EACH ROW EXECUTE FUNCTION quote_insert_guard();

-- Slice 4.2b note: the two column lists below (draft_edit, moving) are the only columns a change
-- may touch. A new column on quotes is frozen by default. Add it to draft_edit only if a draft may
-- edit it, and to moving only if a status move may touch it.
CREATE FUNCTION protect_quote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counter bigint;
  draft_edit text[] := ARRAY['deal_id', 'valid_until', 'memo', 'version', 'updated_at'];
  moving text[] := ARRAY['status', 'number', 'version', 'updated_at'];
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Quotes cannot be deleted';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A quote change must raise the version by one';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF to_jsonb(NEW) - draft_edit <> to_jsonb(OLD) - draft_edit THEN
      RAISE EXCEPTION 'Only the deal, valid until and memo of a draft quote can change';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - moving <> to_jsonb(OLD) - moving THEN
    RAISE EXCEPTION 'After draft a quote only changes status';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'sent' THEN
    IF NEW.number IS NULL THEN RAISE EXCEPTION 'A sent quote needs a number'; END IF;
    IF NOT EXISTS (SELECT 1 FROM quote_lines WHERE quote_id = OLD.id) THEN
      RAISE EXCEPTION 'A quote needs at least one line before it is sent';
    END IF;
    -- The number must be the one the counter just gave, so it is unique and gapless.
    SELECT last_number INTO counter FROM operations_counters WHERE kind = 'quote' FOR SHARE;
    IF counter IS DISTINCT FROM NEW.number THEN
      RAISE EXCEPTION 'A quote takes the number the counter just gave';
    END IF;
  ELSIF OLD.status = 'draft' AND NEW.status = 'cancelled' THEN
    IF NEW.number IS NOT NULL THEN RAISE EXCEPTION 'A cancelled draft takes no number'; END IF;
  ELSIF OLD.status = 'sent' AND NEW.status IN ('accepted', 'rejected', 'cancelled') THEN
    IF NEW.number IS DISTINCT FROM OLD.number THEN RAISE EXCEPTION 'A quote number never changes'; END IF;
  ELSE
    RAISE EXCEPTION 'A % quote cannot become %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER quote_guard BEFORE UPDATE OR DELETE ON quotes
FOR EACH ROW EXECUTE FUNCTION protect_quote();
CREATE TRIGGER quote_truncate BEFORE TRUNCATE ON quotes
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote();

-- Lines change only while the parent is a draft. The parent is read FOR SHARE, so a send waits for
-- a line write in flight, and a line write waits for a send and then sees it.
CREATE FUNCTION protect_quote_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Quote lines cannot be truncated';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO state FROM quotes WHERE id = OLD.quote_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the quote is a draft';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.quote_id <> OLD.quote_id) THEN
    SELECT status INTO state FROM quotes WHERE id = NEW.quote_id FOR SHARE;
    IF state IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Lines change only while the quote is a draft';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER quote_line_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_lines
FOR EACH ROW EXECUTE FUNCTION protect_quote_line();
CREATE TRIGGER quote_line_truncate BEFORE TRUNCATE ON quote_lines
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_line();
