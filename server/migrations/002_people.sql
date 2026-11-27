-- Departments and basic employee records. They decide teams and, later, who approves what.
-- Deliberately no pay, government IDs, bank details, health data, home address or birth date.

CREATE TABLE departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  is_sample   boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  archived_by uuid REFERENCES users (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX departments_name_key ON departments (lower(name)) WHERE archived_at IS NULL;

CREATE TABLE employees (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The login that belongs to this person, if they have one.
  user_id       uuid UNIQUE REFERENCES users (id),
  full_name     text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  work_email    text NOT NULL CHECK (char_length(work_email) BETWEEN 3 AND 254),
  department_id uuid REFERENCES departments (id),
  job_title     text CHECK (char_length(job_title) <= 120),
  manager_id    uuid REFERENCES employees (id),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  is_sample     boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by    uuid REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (manager_id IS DISTINCT FROM id)
);

CREATE UNIQUE INDEX employees_work_email_key ON employees (lower(work_email));
CREATE INDEX employees_manager_id_idx ON employees (manager_id);
CREATE INDEX employees_department_id_idx ON employees (department_id);

-- A manager chain must never loop back on itself. The API checks first and says why;
-- this trigger makes sure nothing else can slip a loop in.
CREATE FUNCTION employees_no_manager_loop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE up AS (
      SELECT e.id, e.manager_id, 1 AS depth FROM employees e WHERE e.id = NEW.manager_id
      UNION ALL
      SELECT e.id, e.manager_id, up.depth + 1 FROM employees e JOIN up ON e.id = up.manager_id WHERE up.depth < 1000
    )
    SELECT 1 FROM up WHERE up.id = NEW.id
  ) THEN
    RAISE EXCEPTION 'manager loop' USING ERRCODE = 'check_violation', CONSTRAINT = 'employees_manager_loop';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER employees_manager_loop BEFORE INSERT OR UPDATE OF manager_id ON employees
  FOR EACH ROW EXECUTE FUNCTION employees_no_manager_loop();
