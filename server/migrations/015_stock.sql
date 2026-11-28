-- Operations: stock movements, quantities only. Slice 4.4.
-- The movement log is append-only. On hand is a computed sum, never stored. There is no value, price or
-- cost column anywhere: stock costing waits for the owner's decision.
-- receipt_line_id has no foreign key yet. Slice 4.3b adds it with the goods receipt tables.
CREATE TABLE stock_movements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         uuid NOT NULL REFERENCES items (id),
  kind            text NOT NULL CHECK (kind IN ('receipt', 'issue', 'adjustment')),
  -- Thousandths of a unit. Receipts add, issues take away, adjustments go either way.
  qty_delta_milli bigint NOT NULL CHECK (qty_delta_milli <> 0 AND abs(qty_delta_milli) <= 1000000000000),
  occurred_on     date NOT NULL,
  reason          text CHECK (char_length(reason) BETWEEN 1 AND 200),
  receipt_line_id uuid UNIQUE,
  request_id      uuid NOT NULL,
  request_hash    text NOT NULL CHECK (char_length(request_hash) = 64),
  created_by      uuid NOT NULL REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, request_id),
  CHECK (kind <> 'receipt' OR qty_delta_milli > 0),
  CHECK (kind <> 'issue' OR qty_delta_milli < 0),
  CHECK (kind = 'receipt' OR reason IS NOT NULL),
  CHECK ((kind = 'receipt') = (receipt_line_id IS NOT NULL))
);
CREATE INDEX stock_movements_item_date ON stock_movements (item_id, occurred_on);

-- Append-only, like audit_log. A mistake is corrected by an opposite movement.
CREATE FUNCTION stock_movements_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only. Record an opposite movement to correct a mistake.' USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER stock_movements_no_change BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movements_append_only();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION stock_movements_append_only();

-- What the database enforces on every movement, even one written by direct SQL:
-- 0. The per-item advisory lock comes first, the same order as the service (stock lock, then item row),
--    so a direct insert and an item edit that takes the stock lock cannot deadlock.
-- 1. The item tracks stock. It is read FOR SHARE, so a change of tracks_stock (which takes the item row
--    FOR UPDATE) waits for this insert, and this insert waits for that change and then sees it.
-- 2. The date is not in the future. CURRENT_DATE cannot sit in a CHECK, and the company time zone is
--    not known here, so the date may be at most one day past the UTC date. The service enforces the
--    exact company date.
-- 3. On hand never goes below zero. The per-item advisory lock is the one the service takes (namespace
--    30203, key hashtext of the item id as text), so the sum and the insert are serialized. Taking it
--    again in the same transaction is free.
CREATE FUNCTION stock_movement_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tracked boolean;
  current_total numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(30203, hashtext(NEW.item_id::text));
  SELECT tracks_stock INTO tracked FROM items WHERE id = NEW.item_id FOR SHARE;
  IF tracked IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Stock movements need an item that tracks stock';
  END IF;
  IF NEW.occurred_on > ((now() AT TIME ZONE 'UTC')::date + 1) THEN
    RAISE EXCEPTION 'A stock movement cannot be dated in the future';
  END IF;
  IF NEW.reason IS NOT NULL AND char_length(btrim(NEW.reason)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'A stock movement reason needs 1 to 200 characters after trimming';
  END IF;
  SELECT coalesce(sum(qty_delta_milli), 0) INTO current_total FROM stock_movements WHERE item_id = NEW.item_id;
  IF current_total + NEW.qty_delta_milli < 0 THEN
    RAISE EXCEPTION 'Not enough stock';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_movement_insert BEFORE INSERT ON stock_movements
FOR EACH ROW EXECUTE FUNCTION stock_movement_insert_guard();

-- Once an item has a movement, tracks_stock and uom are frozen. The UPDATE has locked the item row
-- before this trigger runs, so a movement insert that holds the row FOR SHARE is waited for, and the
-- check below then sees it.
CREATE FUNCTION items_stock_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tracks_stock IS DISTINCT FROM OLD.tracks_stock OR NEW.uom IS DISTINCT FROM OLD.uom)
     AND EXISTS (SELECT 1 FROM stock_movements WHERE item_id = OLD.id) THEN
    RAISE EXCEPTION 'The unit and stock tracking cannot change once the item has stock movements';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER items_stock_freeze BEFORE UPDATE ON items
FOR EACH ROW EXECUTE FUNCTION items_stock_freeze();
