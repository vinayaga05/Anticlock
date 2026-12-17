-- Applied only on databases with PostGIS already enabled.
CREATE OR REPLACE FUNCTION discovery_point(profile jsonb)
RETURNS geography LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN ST_SetSRID(ST_MakePoint(discovery_coordinate(profile,'longitude'),
    discovery_coordinate(profile,'latitude')),4326)::geography;
CREATE INDEX IF NOT EXISTS discovery_provider_point_gist ON providers USING gist (discovery_point(public_profile));

-- Puducherry pilot is in UTM zone 44N. Keep cells intersecting the edge of each
-- reviewed survey circle. Cell keys are shared by overlapping research zones.
CREATE OR REPLACE VIEW discovery_grid AS
WITH zones AS (
  SELECT id, ST_Buffer(ST_Transform(ST_SetSRID(ST_MakePoint(longitude,latitude),4326),32644),radius_m) AS boundary
  FROM discovery_areas WHERE parent_id='py-pdy-city' AND radius_m IS NOT NULL
)
SELECT id AS area_id, i, j, ST_Transform(geom,4326) AS boundary
FROM zones CROSS JOIN LATERAL ST_SquareGrid(1000, zones.boundary) grid
WHERE ST_Intersects(geom,zones.boundary);
