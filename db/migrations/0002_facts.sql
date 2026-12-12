-- Derived, snapshot-scoped read model. Rebuilt on every publish from observations.

CREATE TABLE market_facts (
  snapshot_id   text NOT NULL REFERENCES published_snapshots(id) ON DELETE CASCADE,
  geo           text NOT NULL,
  nace          text NOT NULL,
  period        text NOT NULL,
  active        numeric,
  births        numeric,
  deaths        numeric,
  net           numeric,
  net_rate      numeric,
  birth_rate    numeric,
  death_rate    numeric,
  population    numeric,
  density       numeric,
  rel_density   numeric,
  sbs_enterprises numeric,
  turnover_eur  numeric,
  gos_eur       numeric,
  employed      numeric,
  employees     numeric,
  staff_cost_eur numeric,
  value_added_eur numeric,
  margin        numeric,
  avg_turn      numeric,
  turn_pc       numeric,
  labour_productivity numeric,
  personnel_cost_per_employee numeric,
  s1            numeric CHECK (s1 IS NULL OR (s1 >= 0 AND s1 <= 100)),
  s3            numeric CHECK (s3 IS NULL OR (s3 >= 0 AND s3 <= 100)),
  s5            numeric CHECK (s5 IS NULL OR (s5 >= 0 AND s5 <= 100)),
  real_growth   numeric,
  real_index    numeric,
  size_share_ge250 numeric CHECK (size_share_ge250 IS NULL OR (size_share_ge250 >= 0 AND size_share_ge250 <= 100)),
  digital_pct   numeric,
  business_barrier numeric,
  cr4_employment numeric,
  flags         jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasons       jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources       jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_id, geo, nace, period)
);
CREATE INDEX market_facts_nace_idx ON market_facts (snapshot_id, nace, period);

CREATE TABLE region_facts (
  snapshot_id   text NOT NULL REFERENCES published_snapshots(id) ON DELETE CASCADE,
  nuts          text NOT NULL,
  country       text NOT NULL,
  region_group  text NOT NULL,
  period        text NOT NULL,
  active        numeric,
  births        numeric,
  deaths        numeric,
  net_rate      numeric,
  birth_rate    numeric,
  death_rate    numeric,
  s3            numeric CHECK (s3 IS NULL OR (s3 >= 0 AND s3 <= 100)),
  population    numeric,
  density       numeric,
  flags         jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasons       jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_id, nuts, region_group, period)
);
CREATE INDEX region_facts_country_idx ON region_facts (snapshot_id, country, region_group, period);

CREATE TABLE series_points (
  snapshot_id  text NOT NULL REFERENCES published_snapshots(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  geo          text NOT NULL,
  code         text NOT NULL,
  period       text NOT NULL,
  value        numeric,
  flags        text NOT NULL DEFAULT '',
  dataset      text,
  unit         text,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_id, kind, geo, code, period)
);
