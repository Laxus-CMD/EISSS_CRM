-- Users, roles, sessions, rate limits and the audit log.
-- Never edit a migration that has run anywhere. Add a new one.

CREATE TABLE roles (
  id   smallint PRIMARY KEY,
  key  text NOT NULL UNIQUE CHECK (key ~ '^[a-z_]{2,40}$'),
  name text NOT NULL
);

-- Keep in step with shared/access.ts.
INSERT INTO roles (id, key, name) VALUES
  (1,  'employee',         'Employee'),
  (2,  'sales_rep',        'Sales rep'),
  (3,  'sales_manager',    'Sales manager'),
  (4,  'director',         'Director'),
  (5,  'finance_staff',    'Finance staff'),
  (6,  'finance_approver', 'Finance approver'),
  (7,  'operations',       'Operations'),
  (8,  'hr',               'HR'),
  (9,  'leadership',       'Leadership'),
  (10, 'admin',            'Admin');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Trimmed and lower-cased by the API. The unique index guards case variants anyway.
  email         text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- scrypt$N$r$p$salt$hash. Null once single sign-on is the only way in (later).
  password_hash text,
  is_active     boolean NOT NULL DEFAULT true,
  failed_logins integer NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until  timestamptz,
  last_login_at timestamptz,
  disabled_at   timestamptz,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (is_active = (disabled_at IS NULL))
);

CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE user_roles (
  user_id    uuid NOT NULL REFERENCES users (id),
  role_id    smallint NOT NULL REFERENCES roles (id),
  granted_by uuid REFERENCES users (id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE INDEX user_roles_role_id_idx ON user_roles (role_id);

CREATE TABLE sessions (
  -- SHA-256 of the cookie token. The token itself is never stored.
  id           text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  ip           text,
  user_agent   text
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE rate_limits (
  -- SHA-256 of the limiter name and key, so no emails or IP addresses are stored here.
  key_hash text PRIMARY KEY,
  hits     integer NOT NULL,
  reset_at timestamptz NOT NULL
);

CREATE INDEX rate_limits_reset_at_idx ON rate_limits (reset_at);

-- Append-only record of creates, changes, archives, sign-ins and role changes.
-- Written in the same transaction as the change it describes. Never holds passwords or tokens.
CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  -- No ON DELETE action: a user with history cannot be deleted, only disabled.
  actor_id    uuid REFERENCES users (id),
  action      text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_type text CHECK (target_type ~ '^[a-z_]+$'),
  target_id   text CHECK (char_length(target_id) <= 64),
  -- Field names with old and new values for fields that are safe to keep.
  changes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          text
);

CREATE INDEX audit_log_occurred_at_idx ON audit_log (occurred_at DESC, id DESC);
CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id);

CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
