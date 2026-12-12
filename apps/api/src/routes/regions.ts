import { createRoute, z } from '@hono/zod-openapi';
import { DEFAULT_SCOPE, EU_AGGREGATE, REGION_GROUPS, qualityFromFlags, splitFlags, type Unit } from '@atlas/domain';
import { toNum } from '@atlas/db';
import { getCatalog } from '../context.ts';
import { badRequest, notFound } from '../problem.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, problemResponses, SnapshotLoose } from '../schemas.ts';
import { parseGeo, parsePeriod, regionalGroupFor } from '../scope.ts';
import { regionSource } from '../repo/range.ts';

/** Regional (NUTS 3) metrics: bd_hgnace_r demography + demo_r_pjanaggr3 population. */
export const REGION_METRICS: Record<string, { col: string; unit: Unit; flagKey: string; dataset: string; code: string }> = {
  active: { col: 'active', unit: 'enterprises', flagKey: 'demography', dataset: 'bd_hgnace_r', code: 'V11910' },
  births: { col: 'births', unit: 'enterprises', flagKey: 'demography', dataset: 'bd_hgnace_r', code: 'V11920' },
  deaths: { col: 'deaths', unit: 'enterprises', flagKey: 'demography', dataset: 'bd_hgnace_r', code: 'V11930' },
  netRate: { col: 'net_rate', unit: 'percent', flagKey: 'demography', dataset: 'bd_hgnace_r', code: '100×(births−deaths)/active' },
  birthRate: { col: 'birth_rate', unit: 'percent', flagKey: 'demography', dataset: 'bd_hgnace_r', code: '100×births/active' },
  deathRate: { col: 'death_rate', unit: 'percent', flagKey: 'demography', dataset: 'bd_hgnace_r', code: '100×deaths/active' },
  s3: { col: 's3', unit: 'percent', flagKey: 's3', dataset: 'bd_hgnace_r', code: 'V97043' },
  population: { col: 'population', unit: 'persons', flagKey: 'population', dataset: 'demo_r_pjanaggr3', code: 'demo_r_pjanaggr3' },
  density: { col: 'density', unit: 'per_1000', flagKey: 'density', dataset: 'bd_hgnace_r + demo_r_pjanaggr3', code: '1000×active/population' },
};
const RKEYS = Object.keys(REGION_METRICS);
const SELECT = RKEYS.map((k) => `rf.${REGION_METRICS[k]!.col}::float8 AS "${k}"`).join(', ');

type RegionRow = Record<string, unknown> & { nuts: string; name: string | null; period: string; flags: Record<string, string>; reasons: Record<string, string> };

function regionMetrics(r: RegionRow) {
  return Object.fromEntries(
    RKEYS.map((k) => {
      const d = REGION_METRICS[k]!;
      const value = toNum(r[k]);
      const flags = splitFlags(r.flags?.[d.flagKey] ?? r.flags?.[d.col]);
      const reason = r.reasons?.[d.col] ?? r.reasons?.[k] ?? (value === null ? 'missing' : null);
      return [
        k,
        {
          value,
          unit: d.unit,
          quality: qualityFromFlags(flags, value !== null),
          flags,
          reason: value === null ? reason : null,
          period: r.period === 'avg' ? '2021–2024' : r.period.replace('-', '–'),
          provenance: { source: 'eurostat', dataset: d.dataset, metric: d.code },
        },
      ];
    }),
  );
}

const qs = (name: string, description: string) => z.string().optional().openapi({ param: { name, in: 'query' }, description });

function resolveGroup(group: string | undefined, nace: string | undefined) {
  if (group) {
    const g = group.toUpperCase();
    if (!(REGION_GROUPS as readonly string[]).includes(g)) throw badRequest('unknown_code', `Региональная группа должна быть одной из: ${REGION_GROUPS.join(', ')}`, { field: 'group' });
    return { group: g, mappedFrom: null as string | null };
  }
  return regionalGroupFor((nace ?? DEFAULT_SCOPE.regionGroup).toUpperCase());
}

export function regionRoutes({ pool }: Deps) {
  const r = newRouter();

  r.openapi(
    createRoute({
      method: 'get',
      path: '/regions',
      tags: ['Регионы'],
      summary: 'NUTS 3 регионы страны для региональной группы NACE (детальный код маппится на группу)',
      request: {
        query: z.object({
          country: qs('country', 'Страна'),
          nace: qs('nace', 'NACE; маппится на региональную группу'),
          group: qs('group', 'Региональная группа (приоритетнее nace)'),
          period: qs('period', 'Период'),
          metric: qs('metric', `Метрика для покрытия: ${RKEYS.join(', ')}`),
          q: qs('q', 'Поиск по названию/коду региона'),
        }),
      },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const country = parseGeo(q.country, cat, 'country');
      if (country === EU_AGGREGATE) throw badRequest('unsupported_geo', 'Выберите страну', { field: 'country' });
      const period = parsePeriod(q.period);
      const metric = q.metric ?? 'netRate';
      if (!REGION_METRICS[metric]) throw badRequest('unknown_metric', `Метрика регионов: ${RKEYS.join(', ')}`, { field: 'metric' });
      const { group, mappedFrom } = resolveGroup(q.group, q.nace);
      const needle = q.q?.trim().slice(0, 60) || null;
      const rows = group
        ? (
            await pool.query<RegionRow>(
              `SELECT rf.nuts, coalesce(g.name_ru, g.name_original) AS name, rf.period, ${SELECT}, rf.flags, rf.reasons
               FROM ${regionSource(period)}
               LEFT JOIN geographies g ON g.scheme = 'NUTS' AND g.version = 'atlas' AND g.code = rf.nuts
               WHERE rf.country = $2 AND rf.region_group = $3
                 AND ($4::text IS NULL OR rf.nuts ILIKE '%' || $4 || '%' OR coalesce(g.name_ru, g.name_original) ILIKE '%' || $4 || '%')
               ORDER BY rf.nuts`,
              [cat.snapshotId, country, group, needle],
            )
          ).rows
        : [];
      const withValue = rows.filter((x) => toNum(x[metric]) !== null).length;
      // Disposable income is published for NUTS 2 only: each NUTS 3 row shows its parent region's value.
      const inc = await pool.query<{ geo: string; period: string; value: number }>(
        `SELECT DISTINCT ON (geo) geo, period, value::float8 AS value FROM series_points
         WHERE snapshot_id = $1 AND kind = 'inc.disposable_pps' AND geo = ANY($2::text[]) AND value IS NOT NULL ORDER BY geo, period DESC`,
        [cat.snapshotId, [...new Set(rows.map((x) => x.nuts.slice(0, 4)))]],
      );
      const incomeOf = new Map(inc.rows.map((x) => [x.geo, { value: x.value, period: x.period, nuts2: x.geo }]));
      return c.json(
        {
          snapshotId: cat.snapshotId,
          country,
          period,
          metric,
          regionGroup: group,
          regionGroupName: group ? (cat.nace.get(group)?.nameRu ?? null) : null,
          mappedFrom,
          note: group ? null : 'Для этой секции NACE нет региональной группы в bd_hgnace_r',
          rows: rows.map((x) => ({ nuts: x.nuts, name: x.name ?? x.nuts, metrics: regionMetrics(x), income: incomeOf.get(x.nuts.slice(0, 4)) ?? null })),
          coverage: { regions: rows.length, withValue, pct: rows.length ? (100 * withValue) / rows.length : 0 },
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/regions/{nuts}/trend',
      tags: ['Регионы'],
      summary: 'Динамика региона по годам',
      request: {
        params: z.object({ nuts: z.string().regex(/^[A-Z]{2}[A-Z0-9]{1,6}$/).openapi({ param: { name: 'nuts', in: 'path' }, example: 'ES300' }) }),
        query: z.object({ group: qs('group', 'Региональная группа'), nace: qs('nace', 'NACE') }),
      },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const { nuts } = c.req.valid('param');
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const { group, mappedFrom } = resolveGroup(q.group, q.nace);
      if (!group) throw badRequest('unknown_code', 'Нет региональной группы для этого NACE', { field: 'nace' });
      const { rows } = await pool.query<RegionRow>(
        `SELECT rf.nuts, coalesce(g.name_ru, g.name_original) AS name, rf.period, ${SELECT}, rf.flags, rf.reasons
         FROM region_facts rf LEFT JOIN geographies g ON g.scheme = 'NUTS' AND g.version = 'atlas' AND g.code = rf.nuts
         WHERE rf.snapshot_id = $1 AND rf.nuts = $2 AND rf.region_group = $3 ORDER BY (rf.period = 'avg'), rf.period`,
        [cat.snapshotId, nuts, group],
      );
      if (!rows.length) throw notFound(`Нет данных по региону ${nuts}`);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          nuts,
          name: rows[0]!.name ?? nuts,
          regionGroup: group,
          mappedFrom,
          points: rows.map((x) => ({ period: x.period, metrics: regionMetrics(x) })),
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/boundaries',
      tags: ['Регионы'],
      summary: 'Границы GISCO (GeoJSON): страны или NUTS 3 одной страны',
      request: {
        query: z.object({
          scheme: z.enum(['nuts', 'countries']).optional().openapi({ param: { name: 'scheme', in: 'query' } }),
          level: qs('level', 'Только 3'),
          country: qs('country', 'Страна (обязательно для scheme=nuts)'),
        }),
      },
      responses: { 200: { description: 'GeoJSON FeatureCollection', content: { 'application/geo+json': { schema: SnapshotLoose } } }, ...problemResponses },
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const scheme = q.scheme ?? 'countries';
      if (q.level && q.level !== '3') throw badRequest('unsupported_level', 'Доступен только уровень NUTS 3', { field: 'level' });
      let rows: { code: string; name: string | null; geojson: unknown; version: string; attribution: string }[];
      if (scheme === 'nuts') {
        const country = parseGeo(q.country, cat, 'country');
        const nutsCountry = country === 'GB' ? 'UK' : country === 'GR' ? 'EL' : country;
        rows = (
          await pool.query(
            `SELECT DISTINCT ON (g.code) g.code, coalesce(g.name_ru, g.name_original) AS name, b.geojson, b.version, b.attribution
             FROM geographies g JOIN boundaries b ON b.geography_id = g.id
             WHERE g.scheme = 'NUTS' AND g.version = 'atlas' AND g.kind = 'nuts3' AND (g.country_code = $1 OR g.code LIKE $2 || '%')
             ORDER BY g.code, b.version DESC`,
            [country, nutsCountry],
          )
        ).rows;
      } else {
        rows = (
          await pool.query(
            `SELECT DISTINCT ON (g.code) g.code, coalesce(g.name_ru, g.name_original) AS name, b.geojson, b.version, b.attribution
             FROM geographies g JOIN boundaries b ON b.geography_id = g.id
             WHERE g.kind = 'country' ORDER BY g.code, b.version DESC`,
          )
        ).rows;
      }
      const versions = [...new Set(rows.map((x) => x.version))].sort();
      const body = {
        type: 'FeatureCollection' as const,
        snapshotId: cat.snapshotId,
        scheme,
        version: versions.join('+') || null,
        attribution: rows[0]?.attribution ?? null,
        inCatalogue: scheme === 'countries' ? [...cat.countries.keys()] : undefined,
        features: rows.map((x) => ({ type: 'Feature' as const, id: x.code, properties: { code: x.code, name: x.name ?? x.code, version: x.version }, geometry: x.geojson })),
      };
      c.header('cache-control', 'public, max-age=86400, s-maxage=86400');
      // GeoJSON media type is not one of the typed JSON responses; the body still matches the declared schema.
      return c.body(JSON.stringify(body), 200, { 'content-type': 'application/geo+json; charset=utf-8' }) as never;
    },
  );

  return r;
}
