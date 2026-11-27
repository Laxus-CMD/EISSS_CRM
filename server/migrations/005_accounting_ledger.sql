CREATE TABLE legal_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  currency char(3) NOT NULL DEFAULT 'PHP' CHECK (currency = 'PHP'),
  is_sample boolean NOT NULL DEFAULT true,
  period_revision bigint NOT NULL DEFAULT 0,
  UNIQUE (id, currency)
);

CREATE TABLE accounting_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities(id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  UNIQUE (entity_id, code),
  UNIQUE (entity_id, id)
);

CREATE TABLE accounting_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities(id),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (starts_on <= ends_on),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  UNIQUE (entity_id, id)
);

CREATE FUNCTION protect_accounting_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A concurrent change to the entity aborts a stale repeatable-read snapshot.
    UPDATE legal_entities SET period_revision = period_revision + 1 WHERE id = NEW.entity_id;
    IF NOT EXISTS (
      SELECT 1 FROM accounting_periods WHERE entity_id = NEW.entity_id
        AND starts_on <= NEW.ends_on AND ends_on >= NEW.starts_on
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Accounting periods cannot overlap' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL
     AND NEW.version = OLD.version + 1
     AND to_jsonb(OLD) - ARRAY['closed_at', 'closed_by', 'version'] = to_jsonb(NEW) - ARRAY['closed_at', 'closed_by', 'version'] THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'An accounting period can only be closed once' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER accounting_period_lifecycle BEFORE INSERT OR UPDATE OR DELETE ON accounting_periods
  FOR EACH ROW EXECUTE FUNCTION protect_accounting_period();

CREATE TABLE journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL,
  currency char(3) NOT NULL,
  period_id uuid NOT NULL,
  entry_on date NOT NULL,
  memo text NOT NULL CHECK (length(btrim(memo)) BETWEEN 1 AND 500),
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reverses_id uuid,
  sealed boolean NOT NULL DEFAULT false,
  FOREIGN KEY (entity_id, currency) REFERENCES legal_entities(id, currency),
  FOREIGN KEY (entity_id, period_id) REFERENCES accounting_periods(entity_id, id),
  FOREIGN KEY (entity_id, reverses_id) REFERENCES journal_entries(entity_id, id),
  UNIQUE (entity_id, created_by, request_id),
  UNIQUE (entity_id, reverses_id),
  CHECK (reverses_id IS NULL OR reverses_id <> id),
  UNIQUE (entity_id, id)
);

CREATE TABLE journal_lines (
  entity_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 100),
  account_id uuid NOT NULL,
  debit_minor bigint NOT NULL CHECK (debit_minor >= 0),
  credit_minor bigint NOT NULL CHECK (credit_minor >= 0),
  CHECK ((debit_minor > 0) <> (credit_minor > 0)),
  FOREIGN KEY (entity_id, entry_id) REFERENCES journal_entries(entity_id, id),
  FOREIGN KEY (entity_id, account_id) REFERENCES accounting_accounts(entity_id, id),
  PRIMARY KEY (entity_id, entry_id, line_no)
);

CREATE INDEX journal_entries_period_idx ON journal_entries (entity_id, period_id, entry_on, id);
CREATE INDEX journal_lines_account_idx ON journal_lines (entity_id, account_id);

CREATE FUNCTION check_journal_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sealed OR NOT EXISTS (
    SELECT 1 FROM accounting_periods
     WHERE entity_id = NEW.entity_id AND id = NEW.period_id
       AND NEW.entry_on BETWEEN starts_on AND ends_on AND closed_at IS NULL
     FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Journal entries must start unsealed in an open period covering the entry date' USING ERRCODE = '23514';
  END IF;
  IF NEW.reverses_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM journal_entries WHERE entity_id = NEW.entity_id AND id = NEW.reverses_id AND sealed
  ) THEN
    RAISE EXCEPTION 'A reversal must refer to an existing posted journal' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER journal_open_period BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION check_journal_period();

CREATE FUNCTION protect_journal_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT OLD.sealed AND NEW.sealed AND to_jsonb(OLD) - 'sealed' = to_jsonb(NEW) - 'sealed' THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Journal entries are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER journal_entry_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION protect_journal_entry();
CREATE TRIGGER journal_entry_no_truncate BEFORE TRUNCATE ON journal_entries
  FOR EACH STATEMENT EXECUTE FUNCTION protect_journal_entry();

CREATE FUNCTION protect_journal_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM journal_entries WHERE entity_id = NEW.entity_id AND id = NEW.entry_id AND NOT sealed FOR SHARE) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Journal lines can only be added before sealing' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER journal_line_immutable BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION protect_journal_line();
CREATE TRIGGER journal_line_no_truncate BEFORE TRUNCATE ON journal_lines
  FOR EACH STATEMENT EXECUTE FUNCTION protect_journal_line();

CREATE FUNCTION verify_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE entity_id = NEW.entity_id AND id = NEW.id AND sealed)
     OR NOT EXISTS (
       SELECT 1 FROM journal_lines WHERE entity_id = NEW.entity_id AND entry_id = NEW.id
       HAVING count(*) >= 2 AND sum(debit_minor) = sum(credit_minor) AND sum(debit_minor) > 0
     ) THEN
    RAISE EXCEPTION 'A journal must be sealed with equal, positive debit and credit totals' USING ERRCODE = '23514';
  END IF;
  IF NEW.reverses_id IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM journal_entries WHERE entity_id = NEW.entity_id AND id = NEW.reverses_id AND sealed)
    OR EXISTS (
      SELECT 1
        FROM (SELECT * FROM journal_lines WHERE entity_id = NEW.entity_id AND entry_id = NEW.reverses_id) original
        FULL JOIN (SELECT * FROM journal_lines WHERE entity_id = NEW.entity_id AND entry_id = NEW.id) reversal USING (line_no)
       WHERE original.account_id IS DISTINCT FROM reversal.account_id
          OR original.debit_minor IS DISTINCT FROM reversal.credit_minor
          OR original.credit_minor IS DISTINCT FROM reversal.debit_minor
    )
  ) THEN
    RAISE EXCEPTION 'A reversal must exactly offset the original journal' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER journal_balanced_at_commit AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_journal_balance();
