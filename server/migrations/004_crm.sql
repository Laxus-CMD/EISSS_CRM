-- Phase 2: CRM. Deal stages, leads, deals and activities (follow-ups are activities with a due date).

-- Editable stages. Exactly one Won and one Lost outcome stage, which can be renamed but not removed.
CREATE TABLE deal_stages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  kind        text NOT NULL CHECK (kind IN ('open', 'won', 'lost')),
  position    integer NOT NULL CHECK (position >= 0),
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'open' OR archived_at IS NULL)
);

CREATE UNIQUE INDEX deal_stages_name_key ON deal_stages (lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX deal_stages_one_won ON deal_stages (kind) WHERE kind IN ('won', 'lost');

INSERT INTO deal_stages (name, kind, position) VALUES
  ('Qualify', 'open', 1),
  ('Proposal', 'open', 2),
  ('Negotiation', 'open', 3),
  ('Won', 'won', 100),
  ('Lost', 'lost', 101);

CREATE TABLE leads (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name            text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  company_name         text CHECK (char_length(company_name) <= 160),
  job_title            text CHECK (char_length(job_title) <= 120),
  email                text CHECK (char_length(email) <= 254),
  phone                text CHECK (char_length(phone) <= 40),
  source               text CHECK (char_length(source) <= 80),
  notes                text CHECK (char_length(notes) <= 4000),
  status               text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'working', 'converted', 'disqualified')),
  disqualify_reason    text CHECK (char_length(disqualify_reason) <= 200),
  -- Same row rules as accounts hang off the owner.
  owner_id             uuid NOT NULL REFERENCES users (id),
  converted_at         timestamptz,
  converted_account_id uuid REFERENCES accounts (id),
  converted_contact_id uuid REFERENCES contacts (id),
  is_sample            boolean NOT NULL DEFAULT false,
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at          timestamptz,
  archived_by          uuid REFERENCES users (id),
  created_by           uuid REFERENCES users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'converted') = (converted_at IS NOT NULL AND converted_account_id IS NOT NULL)),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE INDEX leads_owner_id_idx ON leads (owner_id);
CREATE INDEX leads_name_idx ON leads (lower(full_name));

-- Deals sit on an account and follow its row rules. Money is whole centavos with a currency code.
-- A missing amount stays NULL: it is never treated as zero.
CREATE TABLE deals (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts (id),
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  -- Who works the deal. Informational: access follows the account.
  owner_id            uuid NOT NULL REFERENCES users (id),
  stage_id            uuid NOT NULL REFERENCES deal_stages (id),
  amount_minor        bigint CHECK (amount_minor >= 0 AND amount_minor <= 100000000000000),
  currency            char(3) NOT NULL DEFAULT 'PHP' CHECK (currency = 'PHP'),
  expected_close_on   date,
  closed_at           timestamptz,
  lost_reason         text CHECK (char_length(lost_reason) <= 200),
  source_lead_id      uuid REFERENCES leads (id),
  is_sample           boolean NOT NULL DEFAULT false,
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at         timestamptz,
  archived_by         uuid REFERENCES users (id),
  created_by          uuid REFERENCES users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE INDEX deals_account_id_idx ON deals (account_id);
CREATE INDEX deals_stage_id_idx ON deals (stage_id);

ALTER TABLE leads ADD COLUMN converted_deal_id uuid REFERENCES deals (id);

-- Calls, emails, meetings and notes. A follow-up is one with a due date; done_at closes it.
-- It belongs to a lead, or to an account (optionally a contact or deal on that account).
CREATE TABLE activities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('call', 'email', 'meeting', 'note', 'task')),
  subject     text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  notes       text CHECK (char_length(notes) <= 4000),
  lead_id     uuid REFERENCES leads (id),
  account_id  uuid REFERENCES accounts (id),
  contact_id  uuid REFERENCES contacts (id),
  deal_id     uuid REFERENCES deals (id),
  -- A bare date: due by the end of that day in the company time zone.
  due_on      date,
  assigned_to uuid NOT NULL REFERENCES users (id),
  done_at     timestamptz,
  done_by     uuid REFERENCES users (id),
  is_sample   boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  archived_by uuid REFERENCES users (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((lead_id IS NULL) <> (account_id IS NULL)),
  CHECK (lead_id IS NULL OR (contact_id IS NULL AND deal_id IS NULL)),
  CHECK ((done_at IS NULL) = (done_by IS NULL)),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE INDEX activities_lead_id_idx ON activities (lead_id);
CREATE INDEX activities_account_id_idx ON activities (account_id);
CREATE INDEX activities_deal_id_idx ON activities (deal_id);
CREATE INDEX activities_open_due_idx ON activities (assigned_to, due_on) WHERE done_at IS NULL AND archived_at IS NULL;
