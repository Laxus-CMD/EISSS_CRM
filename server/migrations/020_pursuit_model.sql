-- The pursuit model on deals. Sales Pursuits, phase A.
--
-- A pursuit IS a deal: it keeps one record, one account link, one owner, one amount, one expected
-- close date and the quotes, sales orders and follow-ups that already point at it. This adds only
-- what a deal lacks. The stage sequence (Sales Lead, Budgetary, RFQ, PO) stays in deal_stages, which
-- admins already edit; renaming the live stages waits for the owner (is PO open, or the same as Won?).

-- High, medium or low, independent of stage. Null is "Unclassified", never "low".
ALTER TABLE deals ADD COLUMN winnability text CHECK (winnability IN ('high', 'medium', 'low'));

-- What a pursuit is made of. Not quote_lines: those belong to a frozen document and early pursuits
-- have no quote. One discipline per line, so a pursuit can span several. Quota category is a
-- separate idea and is not stored here.
CREATE TABLE pursuit_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id            uuid NOT NULL REFERENCES deals (id),
  line_no            integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  item_id            uuid REFERENCES items (id),
  description        text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  -- Null is "Unclassified": a missing discipline is not a default one.
  discipline         text CHECK (discipline IN ('automation', 'electrical', 'mechanical', 'asset_optimization')),
  -- Whole centavos. Null means no estimate, which is not zero.
  estimate_minor     bigint CHECK (estimate_minor BETWEEN 0 AND 100000000000000),
  -- Expected margin in basis points of the estimate. Null means not set, so the product's
  -- profitability is Unclassified, never Low.
  expected_margin_bp integer CHECK (expected_margin_bp BETWEEN -1000000 AND 10000),
  version            integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by         uuid REFERENCES users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deal_id, line_no)
);
CREATE INDEX pursuit_lines_deal_idx ON pursuit_lines (deal_id);
CREATE INDEX pursuit_lines_discipline_idx ON pursuit_lines (discipline) WHERE discipline IS NOT NULL;
CREATE INDEX pursuit_lines_item_idx ON pursuit_lines (item_id) WHERE item_id IS NOT NULL;

-- Rules that classify (profitability thresholds, customer amount tiers) and labels the company can
-- rename. Deliberately EMPTY: no thresholds are assumed, and until one is set the classification is
-- Unclassified. Values here are business configuration and are never committed to the repository.
CREATE TABLE classification_config (
  key        text PRIMARY KEY CHECK (key IN ('profitability', 'customer_tier', 'label_product_project')),
  value      jsonb NOT NULL,
  version    integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
