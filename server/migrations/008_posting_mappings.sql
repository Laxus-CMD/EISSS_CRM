-- Posting mappings: which accounts each document kind posts to, as dated rows per entity.
CREATE TABLE accounting_posting_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities(id),
  kind text NOT NULL CHECK (kind IN ('invoice','bill','expense','receipt','payment')),
  starts_on date NOT NULL,
  debit_account_id uuid NOT NULL,
  credit_account_id uuid NOT NULL,
  tax_account_id uuid,
  tax_side text CHECK (tax_side IN ('debit','credit')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (entity_id, debit_account_id) REFERENCES accounting_accounts(entity_id, id),
  FOREIGN KEY (entity_id, credit_account_id) REFERENCES accounting_accounts(entity_id, id),
  FOREIGN KEY (entity_id, tax_account_id) REFERENCES accounting_accounts(entity_id, id),
  UNIQUE (entity_id, kind, starts_on),
  UNIQUE (entity_id, id),
  -- Lets a document's foreign key also prove its kind matches the mapping's kind.
  UNIQUE (entity_id, kind, id),
  CHECK (debit_account_id <> credit_account_id),
  CHECK ((tax_account_id IS NULL) = (tax_side IS NULL))
);

-- How tax is rounded. NULL means not configured yet, and such a rate cannot be used. No default.
ALTER TABLE accounting_tax_rates
  ADD COLUMN rounding_scope text CHECK (rounding_scope IN ('line','document')),
  ADD COLUMN rounding_mode text CHECK (rounding_mode IN ('half_up','half_even')),
  ADD CONSTRAINT accounting_tax_rates_rounding_set CHECK ((rounding_scope IS NULL) = (rounding_mode IS NULL));

-- The documents API was never mounted, so no real document exists. Stop rather than guess what an
-- old row would pin to: whoever sees this recreates the test database, then migrates again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM accounting_documents) THEN
    RAISE EXCEPTION 'accounting_documents has rows made before posting mappings existed. They can only be test rows, and the document guard blocks deleting them. Recreate the test database, then run the migration again.';
  END IF;
END
$$;

-- A document pins the mapping and tax rate it was created with. Posting reads only these rows.
ALTER TABLE accounting_documents
  ADD COLUMN mapping_id uuid NOT NULL,
  ADD COLUMN tax_rate_id uuid,
  ADD COLUMN net_minor bigint NOT NULL CHECK (net_minor > 0),
  ADD COLUMN tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  ADD CONSTRAINT accounting_documents_mapping_fk FOREIGN KEY (entity_id, kind, mapping_id)
    REFERENCES accounting_posting_mappings(entity_id, kind, id),
  ADD CONSTRAINT accounting_documents_tax_rate_fk FOREIGN KEY (entity_id, tax_rate_id)
    REFERENCES accounting_tax_rates(entity_id, id),
  ADD CONSTRAINT accounting_documents_total_parts CHECK (total_minor = net_minor + tax_minor);

CREATE INDEX accounting_documents_mapping_idx ON accounting_documents (entity_id, mapping_id, entry_on);
CREATE INDEX accounting_documents_tax_rate_idx ON accounting_documents (entity_id, tax_rate_id, entry_on) WHERE tax_rate_id IS NOT NULL;
CREATE INDEX accounting_documents_kind_idx ON accounting_documents (entity_id, kind, entry_on);
