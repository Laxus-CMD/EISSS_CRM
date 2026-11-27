-- Voiding: a voided document keeps its number and its row. A posted one also points at the journal
-- that reverses its posting. Nothing about a voided document can change afterwards.
ALTER TABLE accounting_documents
  ADD COLUMN voided_at timestamptz,
  ADD COLUMN voided_by uuid REFERENCES users,
  ADD COLUMN void_journal_id uuid UNIQUE,
  ADD COLUMN void_reason text CHECK (length(void_reason) BETWEEN 1 AND 500),
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT accounting_documents_void_journal_fk FOREIGN KEY (entity_id, void_journal_id) REFERENCES journal_entries(entity_id, id),
  ADD CONSTRAINT accounting_documents_void_actor CHECK ((voided_at IS NULL) = (voided_by IS NULL)),
  ADD CONSTRAINT accounting_documents_void_reason_set CHECK ((voided_at IS NULL) = (void_reason IS NULL)),
  ADD CONSTRAINT accounting_documents_void_needs_post CHECK (void_journal_id IS NULL OR journal_id IS NOT NULL),
  ADD CONSTRAINT accounting_documents_posted_void_journal CHECK (journal_id IS NULL OR voided_at IS NULL OR void_journal_id IS NOT NULL);

CREATE OR REPLACE FUNCTION protect_accounting_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.voided_at IS NULL AND NEW.version = OLD.version + 1 THEN
    -- Approve or post: only the approver, journal and number change, and the document is not voided.
    IF NEW.voided_at IS NULL AND OLD.journal_id IS NULL
       AND to_jsonb(NEW) - ARRAY['version','approver','journal_id','number'] =
           to_jsonb(OLD) - ARRAY['version','approver','journal_id','number']
       AND ((OLD.approver IS NULL AND NEW.approver IS NOT NULL AND NEW.journal_id IS NULL)
         OR (NEW.approver IS NOT DISTINCT FROM OLD.approver AND NEW.journal_id IS NOT NULL)) THEN
      RETURN NEW;
    END IF;
    -- Void: only the void columns change. A posted document needs the journal that reverses its own.
    IF NEW.voided_at IS NOT NULL
       AND to_jsonb(NEW) - ARRAY['version','voided_at','voided_by','void_journal_id','void_reason'] =
           to_jsonb(OLD) - ARRAY['version','voided_at','voided_by','void_journal_id','void_reason']
       AND ((OLD.journal_id IS NULL AND NEW.void_journal_id IS NULL)
         OR (OLD.journal_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM journal_entries j
                WHERE j.entity_id = NEW.entity_id AND j.id = NEW.void_journal_id AND j.reverses_id = OLD.journal_id))) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Document change is prohibited';
END;
$$;

CREATE INDEX accounting_documents_list_idx ON accounting_documents (entity_id, entry_on DESC, created_at DESC, id);
