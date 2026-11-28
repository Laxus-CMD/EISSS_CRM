-- Operations: items (goods and services). Stock movements come with slice 4.4 and will freeze
-- tracks_stock and uom once a movement exists. No cost field: cost comes from bills.
CREATE TABLE items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                 text NOT NULL CHECK (char_length(sku) BETWEEN 1 AND 40 AND sku ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'),
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  description         text CHECK (char_length(description) <= 2000),
  kind                text NOT NULL CHECK (kind IN ('goods', 'service')),
  uom                 text NOT NULL DEFAULT 'pc' CHECK (char_length(uom) BETWEEN 1 AND 20),
  tracks_stock        boolean NOT NULL DEFAULT false,
  -- Whole centavos. NULL means no price set, which is not zero.
  sale_price_minor    bigint CHECK (sale_price_minor BETWEEN 0 AND 100000000000000),
  -- Thousandths of a unit. NULL means no reorder level.
  reorder_level_milli bigint CHECK (reorder_level_milli BETWEEN 0 AND 1000000000000),
  currency            text NOT NULL DEFAULT 'PHP' CHECK (currency = 'PHP'),
  is_sample           boolean NOT NULL DEFAULT false,
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at         timestamptz,
  archived_by         uuid REFERENCES users (id),
  created_by          uuid REFERENCES users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT tracks_stock OR kind = 'goods'),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

-- One SKU once, whatever its case, and archived items keep theirs.
CREATE UNIQUE INDEX items_sku_unique ON items (lower(sku));
