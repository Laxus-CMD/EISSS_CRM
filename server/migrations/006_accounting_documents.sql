CREATE TABLE accounting_document_counters (
  entity_id uuid REFERENCES legal_entities NOT NULL,
  kind text NOT NULL,
  last_number bigint NOT NULL CHECK (last_number > 0),
  PRIMARY KEY (entity_id, kind)
);

CREATE TABLE accounting_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities,
  request_id uuid NOT NULL,
  creator uuid NOT NULL REFERENCES users,
  approver uuid REFERENCES users,
  kind text NOT NULL CHECK (kind IN ('invoice','bill','expense','receipt','payment')),
  account_id uuid NOT NULL REFERENCES accounts,
  deal_id uuid REFERENCES deals,
  entry_on date NOT NULL,
  due_on date,
  total_minor bigint NOT NULL CHECK (total_minor > 0),
  currency char(3) NOT NULL DEFAULT 'PHP' CHECK (currency='PHP'),
  payload jsonb NOT NULL,
  journal_id uuid UNIQUE,
  number bigint CHECK (number > 0),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (entity_id,creator,request_id),
  UNIQUE (entity_id,kind,number),
  FOREIGN KEY (entity_id,journal_id) REFERENCES journal_entries(entity_id,id),
  CHECK (creator <> approver),
  CHECK ((number IS NULL) = (journal_id IS NULL)),
  CHECK (journal_id IS NULL OR kind NOT IN ('bill','receipt','payment') OR approver IS NOT NULL)
);

CREATE FUNCTION protect_accounting_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.journal_id IS NULL AND NEW.version=OLD.version+1
     AND to_jsonb(NEW)-ARRAY['version','approver','journal_id','number'] =
         to_jsonb(OLD)-ARRAY['version','approver','journal_id','number']
     AND ((OLD.approver IS NULL AND NEW.approver IS NOT NULL AND NEW.journal_id IS NULL)
       OR (NEW.approver IS NOT DISTINCT FROM OLD.approver AND NEW.journal_id IS NOT NULL)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Document change is prohibited';
END;
$$;
CREATE TRIGGER accounting_document_guard BEFORE UPDATE OR DELETE ON accounting_documents
FOR EACH ROW EXECUTE FUNCTION protect_accounting_document();
CREATE TRIGGER accounting_document_truncate BEFORE TRUNCATE ON accounting_documents
FOR EACH STATEMENT EXECUTE FUNCTION protect_accounting_document();

CREATE INDEX accounting_document_allocations ON accounting_documents ((payload->>'appliesTo'))
WHERE journal_id IS NOT NULL;
