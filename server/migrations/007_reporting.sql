ALTER TABLE accounting_accounts
  ADD COLUMN classification text CHECK (classification IN ('asset','liability','equity','income','expense')),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

CREATE TABLE accounting_tax_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities(id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  starts_on date NOT NULL,
  basis_points integer NOT NULL CHECK (basis_points BETWEEN 0 AND 10000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (entity_id,code,starts_on),
  UNIQUE (entity_id,id)
);
