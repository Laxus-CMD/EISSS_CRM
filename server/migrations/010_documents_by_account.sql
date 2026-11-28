-- Customer 360 and Overview read posted documents of one account or a few. This keeps those reads
-- off a full scan. It is an index only, so the document guard triggers are not touched.
CREATE INDEX accounting_documents_by_account ON accounting_documents (account_id, kind, entry_on)
WHERE journal_id IS NOT NULL;
