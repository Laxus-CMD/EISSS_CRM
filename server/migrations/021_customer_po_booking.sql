-- Customer POs and the single definition of booked sales. Sales Pursuits, phase A.
--
-- ONE booking source: a confirmed sales order. A pursuit never books itself and the estimate on a
-- deal is never read as a sale, so a pursuit and its order cannot both earn credit.
--
-- The customer's purchase order is kept apart from internal procurement (purchase_orders, 014). Its
-- number and date live in their own table, so the freeze trigger that guards confirmed sales orders
-- is left exactly as it is. They can be set while the order is a draft and are frozen once it is
-- confirmed, like its lines.
CREATE TABLE sales_order_customer_pos (
  order_id        uuid PRIMARY KEY REFERENCES sales_orders (id),
  customer_po_no  text NOT NULL CHECK (char_length(btrim(customer_po_no)) BETWEEN 1 AND 60),
  -- A calendar date in the company's own time. The quarter it falls in is the quarter it books to.
  customer_po_date date NOT NULL,
  created_by      uuid REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Changes only while the order is a draft. The parent is read FOR SHARE, so a confirm waits for a
-- write in flight, and a write waits for a confirm and then sees it.
CREATE FUNCTION protect_customer_po() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Customer PO details cannot be truncated';
  END IF;
  SELECT status INTO state FROM sales_orders WHERE id = (CASE WHEN TG_OP = 'INSERT' THEN NEW.order_id ELSE OLD.order_id END) FOR SHARE;
  IF state IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Customer PO details change only while the sales order is a draft';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.order_id <> OLD.order_id THEN
    RAISE EXCEPTION 'Customer PO details cannot move to another sales order';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_po_guard BEFORE INSERT OR UPDATE OR DELETE ON sales_order_customer_pos
FOR EACH ROW EXECUTE FUNCTION protect_customer_po();
CREATE TRIGGER customer_po_truncate BEFORE TRUNCATE ON sales_order_customer_pos
FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_po();

-- The quota category of a sale: Product / Project, Services or Trading. It starts on the item, is
-- copied onto the order line when the line is made, and so freezes with the order. Null is
-- "Unclassified": counted in the total, never inside a category.
ALTER TABLE items ADD COLUMN quota_category text CHECK (quota_category IN ('product_project', 'services', 'trading'));
ALTER TABLE sales_order_lines ADD COLUMN quota_category text CHECK (quota_category IN ('product_project', 'services', 'trading'));

-- Booked sales: the one definition. Only confirmed orders count, an order counts once, at its
-- confirmed amount (the sum of its lines), in the year and quarter of its customer PO date. A
-- confirmed order with no customer PO date is NOT booked here: it is not given a date it never had.
-- A cancelled order is out. An invoice link adds nothing.
--
-- It returns one row per order AND category. To count orders use count(DISTINCT order_id); to sum
-- money use sum(amount_minor). Counting rows would count a split order once per category.
CREATE VIEW sales_booked AS
SELECT o.id                                             AS order_id,
       o.account_id,
       o.deal_id,
       c.customer_po_no,
       c.customer_po_date,
       EXTRACT(YEAR FROM c.customer_po_date)::integer    AS po_year,
       EXTRACT(QUARTER FROM c.customer_po_date)::integer AS po_quarter,
       l.quota_category,
       SUM(l.line_total_minor)::bigint                  AS amount_minor
  FROM sales_orders o
  JOIN sales_order_customer_pos c ON c.order_id = o.id
  JOIN sales_order_lines l ON l.order_id = o.id
 WHERE o.status = 'confirmed'
 GROUP BY o.id, o.account_id, o.deal_id, c.customer_po_no, c.customer_po_date, l.quota_category;

-- Confirmed orders that are NOT booked because they carry no customer PO date. The customer PO of a
-- confirmed order is frozen, so these cannot be fixed by editing: the owner decides how to treat
-- them (decision D7). Listed here so the gap is a visible exception, never a silent under-report.
CREATE VIEW sales_confirmed_without_po AS
SELECT o.id AS order_id,
       o.number,
       o.account_id,
       o.deal_id,
       o.ordered_on,
       SUM(l.line_total_minor)::bigint AS amount_minor
  FROM sales_orders o
  JOIN sales_order_lines l ON l.order_id = o.id
  LEFT JOIN sales_order_customer_pos c ON c.order_id = o.id
 WHERE o.status = 'confirmed' AND c.order_id IS NULL
 GROUP BY o.id, o.number, o.account_id, o.deal_id, o.ordered_on;
