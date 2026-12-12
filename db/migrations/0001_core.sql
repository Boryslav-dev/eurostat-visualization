-- Core normalized model (spec §6)

CREATE TABLE sources (
  code         text PRIMARY KEY,
  name         text NOT NULL,
  website      text,
  access_mode  text NOT NULL CHECK (access_mode IN ('open', 'snapshot', 'manual', 'licensed')),
  license_note text
);

CREATE TABLE datasets (
  id               serial PRIMARY KEY,
  source_code      text NOT NULL REFERENCES sources(code),
  code             text NOT NULL,
  label            text,
  methodology_url  text,
  dimensions_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (source_code, code)
);

CREATE TABLE ingestion_runs (
  id           serial PRIMARY KEY,
  kind         text NOT NULL,
  source_code  text REFERENCES sources(code),
  request      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status       text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),
  counters     jsonb NOT NULL DEFAULT '{}'::jsonb,
  error        text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);

CREATE TABLE dataset_releases (
  id                   serial PRIMARY KEY,
  dataset_id           int NOT NULL REFERENCES datasets(id),
  checksum             text NOT NULL,
  provider_updated_at  timestamptz,
  fetched_at           timestamptz NOT NULL DEFAULT now(),
  run_id               int REFERENCES ingestion_runs(id),
  status               text NOT NULL CHECK (status IN ('staged', 'published', 'rejected')),
  row_count            int NOT NULL DEFAULT 0,
  meta                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (dataset_id, checksum)
);

CREATE TABLE geographies (
  id             serial PRIMARY KEY,
  scheme         text NOT NULL CHECK (scheme IN ('ISO3166', 'EU', 'NUTS')),
  version        text NOT NULL,
  code           text NOT NULL,
  parent_id      int REFERENCES geographies(id),
  kind           text NOT NULL CHECK (kind IN ('country', 'eu_aggregate', 'nuts1', 'nuts2', 'nuts3')),
  name_ru        text,
  name_original  text,
  country_code   text,
  UNIQUE (scheme, version, code)
);
CREATE INDEX geographies_code_idx ON geographies (code);

CREATE TABLE geography_crosswalks (
  id             serial PRIMARY KEY,
  provider       text NOT NULL,
  provider_id    text NOT NULL,
  provider_kind  text NOT NULL,
  geography_id   int NOT NULL REFERENCES geographies(id),
  mapping_version text NOT NULL,
  valid_from     date,
  valid_to       date,
  basis          text,
  UNIQUE (provider, provider_id, mapping_version)
);

CREATE TABLE boundaries (
  id            serial PRIMARY KEY,
  geography_id  int NOT NULL REFERENCES geographies(id),
  release_id    int REFERENCES dataset_releases(id),
  version       text NOT NULL,
  resolution    text NOT NULL,
  source_crs    text NOT NULL DEFAULT 'EPSG:4326',
  geojson       jsonb NOT NULL,
  bbox          numeric[] NOT NULL,
  attribution   text NOT NULL,
  UNIQUE (geography_id, version, resolution)
);

CREATE TABLE classifications (
  id       serial PRIMARY KEY,
  code     text NOT NULL,
  version  text NOT NULL,
  name     text NOT NULL,
  UNIQUE (code, version)
);

CREATE TABLE classification_members (
  id                 serial PRIMARY KEY,
  classification_id  int NOT NULL REFERENCES classifications(id),
  code               text NOT NULL,
  parent_code        text,
  name_ru            text,
  name_original      text,
  is_aggregate       boolean NOT NULL DEFAULT false,
  sort_order         int,
  UNIQUE (classification_id, code)
);

CREATE TABLE metrics (
  code             text PRIMARY KEY,
  unit             text NOT NULL,
  description      text,
  min_value        numeric,
  max_value        numeric,
  aggregation      text NOT NULL DEFAULT 'none' CHECK (aggregation IN ('sum', 'mean', 'ratio', 'none')),
  formula_version  text NOT NULL DEFAULT 'v1'
);

CREATE TABLE series (
  id               serial PRIMARY KEY,
  dataset_id       int NOT NULL REFERENCES datasets(id),
  metric_code      text NOT NULL REFERENCES metrics(code),
  geo_id           int NOT NULL REFERENCES geographies(id),
  class_member_id  int REFERENCES classification_members(id),
  freq             text NOT NULL CHECK (freq IN ('A', 'Q', 'M', 'S')),
  source_unit      text,
  base_year        int,
  adjustment       text,
  dimensions_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  fingerprint      text NOT NULL UNIQUE
);
CREATE INDEX series_lookup_idx ON series (dataset_id, geo_id, class_member_id, freq);
CREATE INDEX series_metric_idx ON series (metric_code);

CREATE TABLE observations (
  series_id       int NOT NULL REFERENCES series(id),
  period_start    date NOT NULL,
  release_id      int NOT NULL REFERENCES dataset_releases(id),
  period_label    text NOT NULL,
  value           numeric,
  raw_value       text,
  source_flags    text[] NOT NULL DEFAULT '{}',
  quality_status  text NOT NULL CHECK (quality_status IN ('published', 'estimated', 'provisional', 'excluded', 'missing')),
  reason_code     text,
  PRIMARY KEY (series_id, period_start, release_id)
);
CREATE INDEX observations_release_idx ON observations (release_id);

CREATE TABLE published_snapshots (
  id          text PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL CHECK (status IN ('building', 'published', 'superseded', 'failed')),
  notes       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX one_published_snapshot ON published_snapshots ((status)) WHERE status = 'published';

CREATE TABLE snapshot_releases (
  snapshot_id  text NOT NULL REFERENCES published_snapshots(id),
  release_id   int NOT NULL REFERENCES dataset_releases(id),
  PRIMARY KEY (snapshot_id, release_id)
);

CREATE TABLE quality_issues (
  id            serial PRIMARY KEY,
  run_id        int REFERENCES ingestion_runs(id),
  release_id    int REFERENCES dataset_releases(id),
  snapshot_id   text REFERENCES published_snapshots(id),
  series_id     int REFERENCES series(id),
  geo           text,
  nace          text,
  metric        text,
  period_label  text,
  raw_value     text,
  severity      text NOT NULL CHECK (severity IN ('info', 'warning', 'error')),
  reason_code   text NOT NULL,
  rule_version  text NOT NULL,
  message       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quality_issues_snapshot_idx ON quality_issues (snapshot_id, reason_code);

CREATE TABLE provider_runs (
  id           serial PRIMARY KEY,
  provider     text NOT NULL,
  action       text NOT NULL,
  params_hash  text NOT NULL,
  status       text NOT NULL,
  units_used   int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_runs_day_idx ON provider_runs (provider, created_at);

CREATE TABLE model_scenarios (
  id          serial PRIMARY KEY,
  owner_id    text,
  params      jsonb NOT NULL,
  currency    text NOT NULL DEFAULT 'EUR',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
