-- Sales territories and the regions inside them. Sales Pursuits, phase A.
--
-- A territory is derived from a region by foreign key, so the two cannot disagree. The assignment
-- lives on the ACCOUNT (accounts.region_id): a deal inherits it by join, so nothing is typed twice.
-- Every existing account starts with no region. That is "Unassigned", shown as such and never as
-- zero; filling it in is a reviewed data step, not a guess made here.
--
-- The three territories and 17 regions follow the Philippine Statistics Authority island groups
-- and regions. That is NOT confirmed as EISSS's own sales boundary (see docs/territory-intelligence.md),
-- so every row is marked provisional until the company says otherwise.
CREATE TABLE territories (
  id          text PRIMARY KEY CHECK (id ~ '^TL[0-9]$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  position    integer NOT NULL CHECK (position >= 1),
  -- True until EISSS confirms its own boundaries.
  provisional boolean NOT NULL DEFAULT true
);

INSERT INTO territories (id, name, position) VALUES
  ('TL1', 'Luzon', 1),
  ('TL2', 'Visayas', 2),
  ('TL3', 'Mindanao', 3);

CREATE TABLE regions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id text NOT NULL REFERENCES territories (id),
  code         text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 20),
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  provisional  boolean NOT NULL DEFAULT true,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX regions_code_key ON regions (lower(code)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX regions_name_key ON regions (lower(name)) WHERE archived_at IS NULL;
CREATE INDEX regions_territory_idx ON regions (territory_id);

INSERT INTO regions (territory_id, code, name) VALUES
  ('TL1', 'NCR', 'National Capital Region'),
  ('TL1', 'CAR', 'Cordillera Administrative Region'),
  ('TL1', 'I', 'Ilocos Region'),
  ('TL1', 'II', 'Cagayan Valley'),
  ('TL1', 'III', 'Central Luzon'),
  ('TL1', 'IV-A', 'CALABARZON'),
  ('TL1', 'IV-B', 'MIMAROPA'),
  ('TL1', 'V', 'Bicol Region'),
  ('TL2', 'VI', 'Western Visayas'),
  ('TL2', 'VII', 'Central Visayas'),
  ('TL2', 'VIII', 'Eastern Visayas'),
  ('TL3', 'IX', 'Zamboanga Peninsula'),
  ('TL3', 'X', 'Northern Mindanao'),
  ('TL3', 'XI', 'Davao Region'),
  ('TL3', 'XII', 'SOCCSKSARGEN'),
  ('TL3', 'XIII', 'Caraga'),
  ('TL3', 'BARMM', 'Bangsamoro Autonomous Region in Muslim Mindanao');

-- Null means Unassigned. Existing accounts are not backfilled.
ALTER TABLE accounts ADD COLUMN region_id uuid REFERENCES regions (id);
CREATE INDEX accounts_region_idx ON accounts (region_id) WHERE region_id IS NOT NULL;
