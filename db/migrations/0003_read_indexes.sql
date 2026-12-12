-- Read-path indexes for the API.
CREATE INDEX IF NOT EXISTS series_geo_class_idx ON series (geo_id, class_member_id);
CREATE INDEX IF NOT EXISTS series_points_lookup_idx ON series_points (snapshot_id, geo, code);
CREATE INDEX IF NOT EXISTS region_facts_nuts_idx ON region_facts (snapshot_id, nuts, region_group);
