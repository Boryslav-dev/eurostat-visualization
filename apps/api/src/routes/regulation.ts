import { createRoute, z } from '@hono/zod-openapi';
import { ALL_BUSINESS_NACE, DEFAULT_SCOPE } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { badRequest } from '../problem.ts';
import { loadPoints, toPoint, type PointRec } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, ScopeQuery, SnapshotLoose } from '../schemas.ts';
import { comparisonGeos, parseCompare, parseGeo, parseNace } from '../scope.ts';

const TAX = { cit: 'tax.cit', citDividend: 'tax.cit_dividend', vat: 'tax.vat', oecdWedge: 'tax.oecd_wedge' } as const;
export const EIB_KEYS = ['demand', 'skills', 'energy', 'digital', 'labor', 'business', 'transport', 'finance', 'uncertainty'] as const;
const LABOUR_TOTAL = 'B-S_X_O';

const latest = (recs: PointRec[]) => recs.filter((p) => p.value !== null).sort((a, b) => b.period.localeCompare(a.period))[0] ?? null;

export function regulationRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/regulation',
      tags: ['Среда'],
      summary: 'Налоги, стоимость труда и барьеры EIBIS для страны и стран сравнения',
      request: { query: ScopeQuery.extend({ eibWave: z.string().optional().openapi({ param: { name: 'eibWave', in: 'query' }, example: '2026' }) }) },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const compare = parseCompare(q.compare, cat);
      const wave = q.eibWave ?? String(DEFAULT_SCOPE.eibWave);
      if (!/^\d{4}$/.test(wave)) throw badRequest('invalid_period', 'eibWave: год волны EIBIS', { field: 'eibWave' });
      const geos = comparisonGeos({ geo, compare });
      const section = nace === ALL_BUSINESS_NACE ? LABOUR_TOTAL : nace[0]!;
      const [tax, labour, eib, wedge] = await Promise.all([
        loadPoints(pool, cat.snapshotId, { kinds: Object.values(TAX), geos, codes: ['-'] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['lab.hourly_total', 'lab.hourly_nonwage'], geos, codes: [...new Set([section, LABOUR_TOTAL])] }),
        loadPoints(pool, cat.snapshotId, { kinds: EIB_KEYS.map((k) => `eib.${k}`), geos, codes: ['-'] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['tax.low_wage_wedge'], geos, codes: ['-'] }),
      ]);
      const waves = [...new Set(eib.map((p) => p.period))].sort();

      const labourRow = (g: string, code: string) => {
        const total = latest(labour.filter((p) => p.geo === g && p.code === code && p.kind === 'lab.hourly_total'));
        const nonwage = labour.find((p) => p.geo === g && p.code === code && p.kind === 'lab.hourly_nonwage' && p.period === total?.period) ?? null;
        return {
          geo: g,
          code,
          period: total?.period ?? null,
          hourlyTotal: total?.value ?? null,
          hourlyNonwage: nonwage?.value ?? null,
          nonwageSharePct: total?.value && nonwage?.value != null ? (100 * nonwage.value) / total.value : null,
          dataset: total?.dataset ?? null,
        };
      };

      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          nace,
          geos,
          tax: geos.map((g) => {
            const out: Record<string, unknown> = { geo: g };
            for (const [key, kind] of Object.entries(TAX)) {
              const p = latest(tax.filter((x) => x.geo === g && x.kind === kind));
              out[key] = p ? { value: p.value, asOf: p.period, dataset: p.dataset, flags: toPoint(p).flags } : null;
            }
            return out;
          }),
          labour: { section, sectionName: cat.nace.get(section)?.nameRu ?? null, rows: geos.flatMap((g) => [labourRow(g, section), ...(section !== LABOUR_TOTAL ? [labourRow(g, LABOUR_TOTAL)] : [])]) },
          eib: {
            wave,
            availableWaves: waves,
            rows: geos.map((g) => ({
              geo: g,
              barriers: Object.fromEntries(EIB_KEYS.map((k) => [k, eib.find((p) => p.geo === g && p.kind === `eib.${k}` && p.period === wave)?.value ?? null])),
            })),
            note: 'Доля компаний, называющих фактор препятствием для инвестиций (major + minor), %',
          },
          lowWageWedge: geos.map((g) => ({ geo: g, points: wedge.filter((p) => p.geo === g).map(toPoint) })),
        },
        200,
      );
    },
  );
  return r;
}
