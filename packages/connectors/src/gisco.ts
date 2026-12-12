export const GISCO_BASE = 'https://gisco-services.ec.europa.eu/distribution/v2/';
export const GISCO_ATTRIBUTION = '© EuroGeographics for the administrative boundaries · GISCO, European Commission';

export interface GeoFeature {
  type: 'Feature';
  id?: string | number;
  properties: Record<string, unknown>;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
}
export interface FeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export function giscoNutsUrl(year: '2021' | '2024', level: 0 | 1 | 2 | 3, scale: '01M' | '03M' | '10M' | '20M' | '60M' = '20M'): string {
  return `${GISCO_BASE}nuts/geojson/NUTS_RG_${scale}_${year}_4326_LEVL_${level}.geojson`;
}
export function giscoCountriesUrl(year: '2020' | '2024' = '2024', scale: '01M' | '03M' | '10M' | '20M' | '60M' = '20M'): string {
  return `${GISCO_BASE}countries/geojson/CNTR_RG_${scale}_${year}_4326.geojson`;
}

export async function fetchGeoJson(url: string, fetchImpl: typeof fetch = fetch): Promise<FeatureCollection> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`GISCO HTTP ${res.status} for ${url}`);
  const fc = (await res.json()) as FeatureCollection;
  if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error(`GISCO: ${url} is not a FeatureCollection`);
  return fc;
}

/** [minLng, minLat, maxLng, maxLat] of a Polygon/MultiPolygon geometry. */
export function bbox(geometry: GeoFeature['geometry']): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as [number, number];
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(geometry.coordinates);
  return b;
}

/** Round coordinates to `digits` decimals to shrink payloads (20M scale doesn't need more than 4). */
export function roundGeometry<T extends GeoFeature['geometry']>(g: T, digits = 4): T {
  const f = 10 ** digits;
  const walk = (c: unknown): unknown =>
    Array.isArray(c) ? (typeof c[0] === 'number' ? (c as number[]).map((v) => Math.round(v * f) / f) : c.map(walk)) : c;
  return { ...g, coordinates: walk(g.coordinates) };
}
