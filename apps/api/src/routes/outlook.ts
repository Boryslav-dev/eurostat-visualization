import { createHash } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import type pg from 'pg';
import { COUNTRY_CODES, EU_AGGREGATE } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { badRequest } from '../problem.ts';
import { loadPoints, type PointRec } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, SnapshotLoose } from '../schemas.ts';
import { parseGeo, parseNace } from '../scope.ts';
import { usedToday } from './integrations.ts';

const EA = 'EA20';
const COUNTRIES = COUNTRY_CODES.filter((g) => g !== 'GB');
const FC_KINDS = ['fc.gdp_growth', 'fc.inflation', 'fc.unemployment'] as const;
const eurostatPrefix = (g: string) => (g === 'GR' ? 'EL' : g === 'GB' ? 'UK' : g);
const qs = (name: string, description: string) => z.string().optional().openapi({ param: { name, in: 'query' }, description });

/** NACE (longest prefix wins) → OpenStreetMap tag filters. Only consumer-facing industries that OSM maps well. */
const OSM_TAGS: Record<string, { label: string; key: string; values?: string[] }[]> = {
  I55: [{ label: 'Гостиницы, хостелы, гостевые дома', key: 'tourism', values: ['hotel', 'hostel', 'guest_house', 'motel', 'apartment'] }],
  I56: [{ label: 'Рестораны, кафе, бары, фастфуд', key: 'amenity', values: ['restaurant', 'cafe', 'bar', 'fast_food', 'pub', 'ice_cream'] }],
  S96: [{ label: 'Парикмахерские, салоны красоты, массаж', key: 'shop', values: ['hairdresser', 'beauty', 'massage', 'tattoo', 'laundry', 'dry_cleaning'] }],
  Q86: [{ label: 'Клиники, стоматологии, врачи', key: 'amenity', values: ['clinic', 'dentist', 'doctors'] }],
  G45: [
    { label: 'Автосервисы, шиномонтаж, автосалоны', key: 'shop', values: ['car_repair', 'car', 'tyres', 'car_parts'] },
    { label: 'Автомойки', key: 'amenity', values: ['car_wash'] },
  ],
  G47: [{ label: 'Магазины (все виды)', key: 'shop' }],
  R93: [{ label: 'Фитнес-клубы и спортивные центры', key: 'leisure', values: ['fitness_centre', 'sports_centre'] }],
  M75: [{ label: 'Ветеринарные клиники', key: 'amenity', values: ['veterinary'] }],
  N79: [{ label: 'Турагентства', key: 'shop', values: ['travel_agency'] }],
  N77: [{ label: 'Прокат авто и велосипедов', key: 'amenity', values: ['car_rental', 'bicycle_rental'] }],
  P85: [{ label: 'Языковые, музыкальные, автошколы', key: 'amenity', values: ['language_school', 'music_school', 'driving_school'] }],
  K64: [{ label: 'Отделения банков', key: 'amenity', values: ['bank'] }],
  L68: [{ label: 'Агентства недвижимости', key: 'office', values: ['estate_agent'] }],
  M69: [{ label: 'Юристы и бухгалтеры', key: 'office', values: ['lawyer', 'accountant', 'tax_advisor'] }],
  C10: [{ label: 'Пекарни, кондитерские, мясные лавки', key: 'shop', values: ['bakery', 'pastry', 'butcher', 'confectionery'] }],
};
const osmTags = (nace: string) => Object.entries(OSM_TAGS).filter(([k]) => nace.startsWith(k)).sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? null;
const CACHE_DAYS = 7;

async function population(pool: pg.Pool, snap: string, nuts: string): Promise<number | null> {
  const { rows } = await pool.query<{ v: number }>(
    `SELECT population::float8 AS v FROM region_facts WHERE snapshot_id = $1 AND nuts = $2 AND population IS NOT NULL ORDER BY (period = 'avg'), period DESC LIMIT 1`,
    [snap, nuts],
  );
  return rows[0]?.v ?? null;
}

async function counted(pool: pg.Pool, country: string, nace: string) {
  try {
    const { rows } = await pool.query<{ nuts: string; name: string | null; payload: { total: number; per1000: number | null }; fetched_at: Date }>(
      `SELECT o.nuts, coalesce(g.name_ru, g.name_original) AS name, o.payload, o.fetched_at FROM osm_counts o
       LEFT JOIN geographies g ON g.scheme = 'NUTS' AND g.version = 'atlas' AND g.code = o.nuts
       WHERE o.nace = $1 AND o.nuts LIKE $2 || '%' AND o.fetched_at > now() - interval '${CACHE_DAYS} days' ORDER BY o.nuts`,
      [nace, eurostatPrefix(country)],
    );
    return rows.map((r) => ({ nuts: r.nuts, name: r.name ?? r.nuts, total: r.payload.total, per1000: r.payload.per1000, fetchedAt: r.fetched_at.toISOString() }));
  } catch {
    return []; // cache table not migrated yet
  }
}

export function outlookRoutes({ pool, env }: Deps) {
  const r = newRouter();

  r.openapi(
    createRoute({
      method: 'get',
      path: '/outlook',
      tags: ['Среда'],
      summary: 'Прогнозы МВФ/OECD, ставка ЕЦБ по кредитам малому бизнесу, настроения (Eurostat BCS), доходы по регионам NUTS 2',
      request: { query: z.object({ geo: qs('geo', 'Страна') }) },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const cat = await getCatalog(pool);
      const geo = parseGeo(c.req.valid('query').geo, cat);
      const y = new Date().getUTCFullYear();
      const years = [String(y - 1), String(y), String(y + 1)];
      const [fc, macro, income, sources] = await Promise.all([
        loadPoints(pool, cat.snapshotId, { kinds: [...FC_KINDS], geos: [...COUNTRIES, EA], codes: ['IMF', 'OECD'], from: years[0], to: years[2] }),
        loadPoints(pool, cat.snapshotId, {
          kinds: ['fin.sme_loan_rate', 'sent.esi', 'sent.consumer', 'sent.sector'],
          geos: [geo, EA, EU_AGGREGATE],
          codes: ['NFC_SMALL', '-', 'IND', 'SERV', 'RET', 'CONS'],
          from: `${y - 3}-01`,
        }),
        geo === EU_AGGREGATE
          ? Promise.resolve({ rows: [] as { nuts: string; name: string | null; period: string; value: number }[] })
          : pool.query<{ nuts: string; name: string | null; period: string; value: number }>(
              `SELECT DISTINCT ON (sp.geo) sp.geo AS nuts, coalesce(g.name_ru, g.name_original) AS name, sp.period, sp.value::float8 AS value
               FROM series_points sp LEFT JOIN geographies g ON g.scheme = 'NUTS' AND g.version = 'atlas' AND g.code = sp.geo
               WHERE sp.snapshot_id = $1 AND sp.kind = 'inc.disposable_pps' AND sp.geo LIKE $2 || '%' AND sp.value IS NOT NULL
               ORDER BY sp.geo, sp.period DESC`,
              [cat.snapshotId, eurostatPrefix(geo)],
            ),
        pool.query<{ source: string; dataset: string; label: string | null; fetched: Date }>(
          `SELECT d.source_code AS source, d.code AS dataset, d.label, max(r.fetched_at) AS fetched
           FROM snapshot_releases sr JOIN dataset_releases r ON r.id = sr.release_id JOIN datasets d ON d.id = r.dataset_id
           WHERE sr.snapshot_id = $1 AND d.code IN ('WEO', 'DF_EO', 'MIR', 'ei_bssi_m_r2', 'nama_10r_2hhinc', 'px-x-0602030000_202')
           GROUP BY d.source_code, d.code, d.label`,
          [cat.snapshotId],
        ),
      ]);
      const val = (recs: PointRec[], kind: string, g: string, code: string, period: string) => recs.find((p) => p.kind === kind && p.geo === g && p.code === code && p.period === period)?.value ?? null;
      const forecasts = [...COUNTRIES, EA].map((g) => ({
        geo: g,
        imf: Object.fromEntries(FC_KINDS.map((k) => [k.slice(3), Object.fromEntries(years.map((yy) => [yy, val(fc, k, g, 'IMF', yy)]))])),
        oecd: Object.fromEntries(FC_KINDS.map((k) => [k.slice(3), Object.fromEntries(years.map((yy) => [yy, val(fc, k, g, 'OECD', yy)]))])),
      }));
      const series = (kind: string, g: string, code: string) =>
        macro.filter((p) => p.kind === kind && p.geo === g && p.code === code).map((p) => ({ period: p.period, value: p.value }));
      const latest = (kind: string, g: string, code: string) => macro.filter((p) => p.kind === kind && p.geo === g && p.code === code && p.value !== null).at(-1) ?? null;
      const incomeVals = income.rows.map((x) => x.value).sort((a, b) => a - b);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          years,
          forecasts,
          credit: { geo: series('fin.sme_loan_rate', geo === EU_AGGREGATE ? EA : geo, 'NFC_SMALL'), ref: series('fin.sme_loan_rate', EA, 'NFC_SMALL') },
          sentiment: {
            esi: series('sent.esi', geo, '-'),
            esiRef: geo === EU_AGGREGATE ? [] : series('sent.esi', EU_AGGREGATE, '-'),
            consumer: series('sent.consumer', geo, '-'),
            sectors: ['IND', 'SERV', 'RET', 'CONS'].map((code) => {
              const p = latest('sent.sector', geo, code);
              const ref = p ? macro.find((x) => x.kind === 'sent.sector' && x.geo === EU_AGGREGATE && x.code === code && x.period === p.period) : null;
              return { code, value: p?.value ?? null, period: p?.period ?? null, ref: ref?.value ?? null };
            }),
          },
          income: {
            median: incomeVals.length ? incomeVals[Math.floor((incomeVals.length - 1) / 2)]! : null,
            rows: income.rows.map((x) => ({ nuts: x.nuts, name: x.name ?? x.nuts, period: x.period, value: x.value })).sort((a, b) => b.value - a.value),
          },
          sources: sources.rows.map((s) => ({ source: s.source, dataset: s.dataset, label: s.label, fetchedAt: s.fetched.toISOString() })),
          osm: { enabled: env.osm.enabled },
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/outlook/competitors',
      tags: ['Среда'],
      summary: 'Уже посчитанные регионы (кэш OpenStreetMap) для страны и отрасли',
      request: { query: z.object({ geo: qs('geo', 'Страна'), nace: qs('nace', 'NACE') }) },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const tags = osmTags(nace);
      c.header('cache-control', 'no-store');
      return c.json({ snapshotId: cat.snapshotId, geo, nace, mapped: !!tags, tags: tags?.map((t) => t.label) ?? [], enabled: env.osm.enabled, counted: tags ? await counted(pool, geo, nace) : [] }, 200);
    },
  );

  r.openapi(
    createRoute({
      method: 'post',
      path: '/outlook/competitors',
      tags: ['Среда'],
      summary: 'Посчитать точки отрасли в регионе NUTS 3 по OpenStreetMap (по явному запросу, кэш 7 дней, дневной лимит)',
      request: { query: z.object({ nuts: qs('nuts', 'Регион NUTS 3'), nace: qs('nace', 'NACE') }) },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const nace = parseNace(q.nace, cat);
      const nuts = (q.nuts ?? '').toUpperCase();
      if (!/^[A-Z]{2}[0-9A-Z]{3}$/.test(nuts)) throw badRequest('invalid_nuts', 'Укажите регион NUTS 3, например ES523', { field: 'nuts' });
      const g = await pool.query<{ name: string | null }>(`SELECT coalesce(name_ru, name_original) AS name FROM geographies WHERE scheme = 'NUTS' AND version = 'atlas' AND kind = 'nuts3' AND code = $1`, [nuts]);
      if (!g.rows.length) throw badRequest('unknown_nuts', `Регион ${nuts} не найден`, { field: 'nuts' });
      const name = g.rows[0]!.name ?? nuts;
      c.header('cache-control', 'no-store');
      const base = { snapshotId: cat.snapshotId, nuts, name, nace };
      const tags = osmTags(nace);
      if (!tags) return c.json({ ...base, status: 'unmapped' }, 200);
      if (!env.osm.enabled) return c.json({ ...base, status: 'disabled' }, 200);
      try {
        const hit = await pool.query<{ payload: object; fetched_at: Date }>(
          `SELECT payload, fetched_at FROM osm_counts WHERE nuts = $1 AND nace = $2 AND fetched_at > now() - interval '${CACHE_DAYS} days'`,
          [nuts, nace],
        );
        if (hit.rows[0]) return c.json({ ...base, status: 'cached', ...hit.rows[0].payload, fetchedAt: hit.rows[0].fetched_at.toISOString() }, 200);
      } catch {
        return c.json({ ...base, status: 'unavailable' }, 200);
      }
      if ((await usedToday(pool, 'osm_overpass')) >= env.osm.dailyLimit) return c.json({ ...base, status: 'quota_exhausted' }, 200);

      const filter = (t: (typeof tags)[number]) => (t.values ? `nwr["${t.key}"~"^(${t.values.join('|')})$"](area.a);out count;` : `nwr["${t.key}"](area.a);out count;`);
      const query = `[out:json][timeout:60];area["ref:nuts:3"="${nuts}"]->.a;.a out count;${tags.map(filter).join('')}`;
      const paramsHash = createHash('sha1').update(`${nuts}|${nace}`).digest('hex');
      let elements: { tags?: { total?: string } }[];
      try {
        const res = await fetch('https://overpass-api.de/api/interpreter', {
          method: 'POST',
          headers: { 'user-agent': 'BusinessAtlasEurope/1.0 (open-data research)', 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(75_000),
        });
        await pool.query(`INSERT INTO provider_runs (provider, action, params_hash, status, units_used) VALUES ('osm_overpass', 'count', $1, $2, 1)`, [paramsHash, res.ok ? 'ok' : `http_${res.status}`]);
        if (!res.ok) return c.json({ ...base, status: 'temporarily_unavailable' }, 200);
        elements = ((await res.json()) as { elements: { tags?: { total?: string } }[] }).elements;
      } catch {
        return c.json({ ...base, status: 'temporarily_unavailable' }, 200);
      }
      const n = (i: number) => Number(elements[i]?.tags?.total ?? NaN);
      if (!(n(0) > 0)) return c.json({ ...base, status: 'no_area' }, 200);
      const counts = tags.map((t, i) => ({ label: t.label, count: Number.isFinite(n(i + 1)) ? n(i + 1) : null }));
      if (counts.some((x) => x.count === null)) return c.json({ ...base, status: 'temporarily_unavailable' }, 200);
      const total = counts.reduce((a, x) => a + x.count!, 0);
      const pop = await population(pool, cat.snapshotId, nuts);
      const payload = { tags: counts, total, population: pop, per1000: pop ? (1000 * total) / pop : null };
      await pool.query(
        `INSERT INTO osm_counts (nuts, nace, payload) VALUES ($1, $2, $3) ON CONFLICT (nuts, nace) DO UPDATE SET payload = EXCLUDED.payload, fetched_at = now()`,
        [nuts, nace, JSON.stringify(payload)],
      );
      return c.json({ ...base, status: 'ok', ...payload, fetchedAt: new Date().toISOString() }, 200);
    },
  );
  return r;
}
