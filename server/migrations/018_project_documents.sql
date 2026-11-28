-- Operations: tagging bills and expenses to projects. Slice 4.5b.
-- One tag per document, append-only. A tag can be written only for an unposted, unvoided bill or expense
-- and only to an active project. This trigger reads accounting_documents. That is the one place
-- operations reads an accounting table, and it is a database constraint, not application code (see
-- docs/decisions.md). The service locks the document FOR UPDATE and then the project FOR SHARE. The
-- trigger takes the document FOR SHARE and then the project FOR SHARE, so a post, a void or a project
-- close racing a tag waits for it, or the tag sees the result and is refused.
-- source says how the tag came about. A manual tag needs an active project. A bill made from a PO receipt
-- (po_receipt) is tagged to the PO's project whatever its status: the cost is already committed by an approved PO.
CREATE TABLE project_documents (
  document_id uuid PRIMARY KEY REFERENCES accounting_documents (id),
  project_id  uuid NOT NULL REFERENCES projects (id),
  entity_id   uuid NOT NULL REFERENCES legal_entities (id),
  source      text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'po_receipt')),
  tagged_by   uuid NOT NULL REFERENCES users (id),
  tagged_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_documents_project ON project_documents (project_id, tagged_at, document_id);

CREATE FUNCTION project_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  doc_kind text;
  doc_entity uuid;
  doc_journal uuid;
  doc_voided timestamptz;
  proj_status text;
  proj_archived timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'A project tag cannot be changed or removed';
  END IF;
  SELECT kind, entity_id, journal_id, voided_at INTO doc_kind, doc_entity, doc_journal, doc_voided
    FROM accounting_documents WHERE id = NEW.document_id FOR SHARE;
  IF doc_kind IS NULL THEN
    RAISE EXCEPTION 'That document does not exist';
  END IF;
  IF doc_kind NOT IN ('bill', 'expense') THEN
    RAISE EXCEPTION 'Only a bill or an expense can be tagged to a project';
  END IF;
  IF doc_entity <> NEW.entity_id THEN
    RAISE EXCEPTION 'The tag names another legal entity than the document';
  END IF;
  IF doc_journal IS NOT NULL THEN
    RAISE EXCEPTION 'A posted document cannot be tagged to a project';
  END IF;
  IF doc_voided IS NOT NULL THEN
    RAISE EXCEPTION 'A voided document cannot be tagged to a project';
  END IF;
  SELECT status, archived_at INTO proj_status, proj_archived FROM projects WHERE id = NEW.project_id FOR SHARE;
  IF proj_status IS NULL THEN
    RAISE EXCEPTION 'That project does not exist';
  END IF;
  IF NEW.source = 'manual' AND (proj_status <> 'active' OR proj_archived IS NOT NULL) THEN
    RAISE EXCEPTION 'Only an active project can take a tag';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER project_document_guard BEFORE INSERT OR UPDATE OR DELETE ON project_documents
FOR EACH ROW EXECUTE FUNCTION project_document_guard();
CREATE TRIGGER project_document_truncate BEFORE TRUNCATE ON project_documents
FOR EACH STATEMENT EXECUTE FUNCTION project_document_guard();
