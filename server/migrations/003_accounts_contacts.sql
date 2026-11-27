-- Accounts (customer and supplier companies) and their contacts, plus the reporting-tree helper
-- that every team rule uses.

-- Everyone below an employee in the reporting tree, at any depth, not including them.
-- UNION (not UNION ALL) stops at a repeat, so even a loop that slipped past the trigger ends.
CREATE FUNCTION employee_subtree(root uuid) RETURNS TABLE (id uuid) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE tree AS (
    SELECT e.id FROM employees e WHERE e.manager_id = root
    UNION
    SELECT e.id FROM employees e JOIN tree t ON e.manager_id = t.id
  )
  SELECT tree.id FROM tree
$$;

CREATE TABLE accounts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  is_customer boolean NOT NULL DEFAULT true,
  is_supplier boolean NOT NULL DEFAULT false,
  -- The user responsible for the account. Row rules for sales roles hang off this.
  owner_id    uuid NOT NULL REFERENCES users (id),
  phone       text CHECK (char_length(phone) <= 40),
  email       text CHECK (char_length(email) <= 254),
  website     text CHECK (char_length(website) <= 200),
  notes       text CHECK (char_length(notes) <= 4000),
  is_sample   boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  archived_by uuid REFERENCES users (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (is_customer OR is_supplier),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE INDEX accounts_owner_id_idx ON accounts (owner_id);
CREATE INDEX accounts_name_idx ON accounts (lower(name));

CREATE TABLE contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A contact always belongs to one account and is seen by whoever can see that account.
  account_id  uuid NOT NULL REFERENCES accounts (id),
  full_name   text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  job_title   text CHECK (char_length(job_title) <= 120),
  email       text CHECK (char_length(email) <= 254),
  phone       text CHECK (char_length(phone) <= 40),
  is_sample   boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  archived_by uuid REFERENCES users (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE INDEX contacts_account_id_idx ON contacts (account_id);
CREATE INDEX contacts_name_idx ON contacts (lower(full_name));
