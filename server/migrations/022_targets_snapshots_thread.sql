-- Targets, reporting snapshots and the pursuit thread. Sales Pursuits, phase A.
--
-- The tables below hold business figures, and are created EMPTY on purpose. The repository and the
-- demo are public: real targets and snapshots are loaded only into a deployed database, through an
-- approved import. A missing target is "no target", never zero.

-- Sales targets by year, period and scope. A company-wide category target and a per-territory
-- target are both rows here. Category attainment is shown only where a category row exists.
CREATE TABLE quota_targets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year         integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  period       text NOT NULL CHECK (period IN ('Q1', 'Q2', 'Q3', 'Q4', 'FY')),
  scope        text NOT NULL CHECK (scope IN ('company', 'territory')),
  territory_id text REFERENCES territories (id),
  category     text CHECK (category IN ('product_project', 'services', 'trading')),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 0 AND 100000000000000),
  source       text CHECK (char_length(source) <= 200),
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  set_by       uuid NOT NULL REFERENCES users (id),
  set_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'territory') = (territory_id IS NOT NULL))
);
-- One target for each year, period, scope and category.
CREATE UNIQUE INDEX quota_targets_key ON quota_targets (year, period, scope, coalesce(territory_id, ''), coalesce(category, ''));

-- A historical reporting snapshot: what was reported for a period. It is history, not live sales.
-- Reported attainment is stored as given and is never overwritten by a calculation. A snapshot never
-- changes after it is imported: a correction is a new snapshot.
CREATE TABLE reporting_snapshots (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_label       text NOT NULL CHECK (char_length(period_label) BETWEEN 1 AND 120),
  basis              text NOT NULL CHECK (char_length(basis) BETWEEN 1 AND 160),
  source             text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 200),
  as_of              date,
  -- The nationwide line as reported. It is not computed from the territory rows, so a mismatch shows.
  nationwide_target_m   numeric(14, 3) NOT NULL CHECK (nationwide_target_m >= 0),
  nationwide_actual_m   numeric(14, 3) NOT NULL CHECK (nationwide_actual_m >= 0),
  nationwide_reported_pct numeric(6, 2),
  imported_by        uuid NOT NULL REFERENCES users (id),
  imported_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reporting_snapshot_rows (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id  uuid NOT NULL REFERENCES reporting_snapshots (id),
  -- Null is the "unassigned" row: an amount the report places in no territory.
  territory_id text REFERENCES territories (id),
  target_m     numeric(14, 3) NOT NULL CHECK (target_m >= 0),
  actual_m     numeric(14, 3) NOT NULL CHECK (actual_m >= 0),
  reported_pct numeric(6, 2)
);
-- One row per territory in a snapshot, and one unassigned row at most.
CREATE UNIQUE INDEX reporting_snapshot_rows_key ON reporting_snapshot_rows (snapshot_id, coalesce(territory_id, ''));

CREATE FUNCTION protect_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A reporting snapshot never changes: import a new one to correct it';
END;
$$;
-- Rows may be added only in the transaction that imports the snapshot itself: now() is the start of
-- the transaction, and imported_at was set by it. Adding a row to an older snapshot is refused, so a
-- snapshot cannot be quietly changed by adding to it.
CREATE FUNCTION protect_snapshot_rows_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM reporting_snapshots WHERE id = NEW.snapshot_id AND imported_at = now()) THEN
    RAISE EXCEPTION 'A reporting snapshot never changes: rows are added only when it is imported';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER snapshot_rows_insert BEFORE INSERT ON reporting_snapshot_rows FOR EACH ROW EXECUTE FUNCTION protect_snapshot_rows_insert();

CREATE TRIGGER snapshot_guard BEFORE UPDATE OR DELETE ON reporting_snapshots FOR EACH ROW EXECUTE FUNCTION protect_snapshot();
CREATE TRIGGER snapshot_truncate BEFORE TRUNCATE ON reporting_snapshots FOR EACH STATEMENT EXECUTE FUNCTION protect_snapshot();
CREATE TRIGGER snapshot_rows_guard BEFORE UPDATE OR DELETE ON reporting_snapshot_rows FOR EACH ROW EXECUTE FUNCTION protect_snapshot();
CREATE TRIGGER snapshot_rows_truncate BEFORE TRUNCATE ON reporting_snapshot_rows FOR EACH STATEMENT EXECUTE FUNCTION protect_snapshot();

-- The conversation on a pursuit: posts by people, and every stage change. It hangs off the deal, so
-- it stays attached as the pursuit moves through stages. Append-only: a row is never edited or
-- removed. Stage-change rows are written by the trigger below, never by a client.
CREATE TABLE pursuit_thread (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id       uuid NOT NULL REFERENCES deals (id),
  kind          text NOT NULL CHECK (kind IN ('post', 'stage_change')),
  body          text CHECK (char_length(body) <= 4000),
  from_stage_id uuid REFERENCES deal_stages (id),
  to_stage_id   uuid REFERENCES deal_stages (id),
  actor_id      uuid NOT NULL REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'post' OR (body IS NOT NULL AND char_length(btrim(body)) >= 1 AND from_stage_id IS NULL AND to_stage_id IS NULL)),
  CHECK (kind <> 'stage_change' OR (from_stage_id IS NOT NULL AND to_stage_id IS NOT NULL AND from_stage_id <> to_stage_id AND body IS NULL))
);
CREATE INDEX pursuit_thread_deal_idx ON pursuit_thread (deal_id, created_at, id);

CREATE FUNCTION protect_pursuit_thread() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A pursuit thread is append-only: entries are never edited or removed';
END;
$$;
CREATE TRIGGER pursuit_thread_guard BEFORE UPDATE OR DELETE ON pursuit_thread FOR EACH ROW EXECUTE FUNCTION protect_pursuit_thread();
CREATE TRIGGER pursuit_thread_truncate BEFORE TRUNCATE ON pursuit_thread FOR EACH STATEMENT EXECUTE FUNCTION protect_pursuit_thread();

-- Every stage change is logged, in the same transaction, by the database itself, so no code path
-- can move a deal and skip the history. The actor comes from the session the service set for this
-- transaction (set_config('app.actor_id', ..., true)). A move with no actor is refused rather than
-- logged under a guess.
CREATE FUNCTION log_deal_stage_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who uuid;
BEGIN
  who := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  IF who IS NULL THEN
    RAISE EXCEPTION 'A stage change needs to know who made it';
  END IF;
  INSERT INTO pursuit_thread (deal_id, kind, from_stage_id, to_stage_id, actor_id)
  VALUES (NEW.id, 'stage_change', OLD.stage_id, NEW.stage_id, who);
  RETURN NEW;
END;
$$;
CREATE TRIGGER deal_stage_change AFTER UPDATE OF stage_id ON deals
FOR EACH ROW WHEN (OLD.stage_id IS DISTINCT FROM NEW.stage_id)
EXECUTE FUNCTION log_deal_stage_change();
