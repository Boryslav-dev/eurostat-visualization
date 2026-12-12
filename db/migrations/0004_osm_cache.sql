-- On-demand OpenStreetMap (Overpass) counts per NUTS 3 region and industry; refreshed after 7 days.
CREATE TABLE IF NOT EXISTS osm_counts (
  nuts        text NOT NULL,
  nace        text NOT NULL,
  payload     jsonb NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (nuts, nace)
);
