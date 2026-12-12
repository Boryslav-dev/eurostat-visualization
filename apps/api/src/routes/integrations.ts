import { createRoute, z } from '@hono/zod-openapi';
import type pg from 'pg';
import type { Env } from '../env.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk } from '../schemas.ts';

export type ProviderStatus = 'disabled' | 'manual' | 'ready' | 'access_required' | 'quota_exhausted' | 'temporarily_unavailable';
export type PaidProvider = keyof Env['providers'];

interface ProviderInfo {
  provider: string;
  name: string;
  mode: 'open_api' | 'csv_import' | 'manual_link' | 'paid_api';
  manualImport: 'trends' | 'keyword_planner' | 'places_list' | null;
  docsUrl: string;
  use: string;
}

/** The seven sources named in the brief; how each enters the atlas. */
export const PROVIDERS: ProviderInfo[] = [
  { provider: 'eurostat_nuts3', name: 'Eurostat NUTS 3 (bd_hgnace_r, demo_r_pjanaggr3)', mode: 'open_api', manualImport: null, docsUrl: 'https://ec.europa.eu/eurostat/web/regions/database', use: 'Регионы: плотность, открытия/закрытия, выживаемость по NUTS 3' },
  { provider: 'eurostat_sts', name: 'Eurostat STS (краткосрочная статистика)', mode: 'open_api', manualImport: null, docsUrl: 'https://ec.europa.eu/eurostat/web/short-term-business-statistics/database', use: 'Спрос и динамика: индексы объёма и оборота, сезонность' },
  { provider: 'imf_weo', name: 'МВФ World Economic Outlook + OECD Economic Outlook', mode: 'open_api', manualImport: null, docsUrl: 'https://data.imf.org', use: 'Прогнозы: рост ВВП, инфляция, безработица на 2 года вперёд' },
  { provider: 'ecb_mir', name: 'ЕЦБ — ставки по кредитам (MIR)', mode: 'open_api', manualImport: null, docsUrl: 'https://data.ecb.europa.eu/data/datasets/MIR', use: 'Прогнозы: ставка по новым кредитам фирмам до 250 тыс. € (страны еврозоны)' },
  { provider: 'eurostat_bcs', name: 'Eurostat — опросы настроений (ei_bssi_m_r2)', mode: 'open_api', manualImport: null, docsUrl: 'https://ec.europa.eu/eurostat/web/euro-indicators/business-and-consumer-surveys', use: 'Прогнозы: индекс экономических настроений, уверенность потребителей и отраслей' },
  { provider: 'eurostat_income', name: 'Eurostat — доходы домохозяйств по регионам (nama_10r_2hhinc)', mode: 'open_api', manualImport: null, docsUrl: 'https://ec.europa.eu/eurostat/databrowser/view/nama_10r_2hhinc/default/table', use: 'Регионы и прогнозы: располагаемый доход на жителя, NUTS 2' },
  { provider: 'bfs_ch', name: 'BFS (Швейцария) — демография предприятий', mode: 'open_api', manualImport: null, docsUrl: 'https://www.bfs.admin.ch', use: 'Восполняет пробелы Eurostat по Швейцарии: активные фирмы, открытия, закрытия' },
  { provider: 'osm_overpass', name: 'OpenStreetMap (Overpass API)', mode: 'open_api', manualImport: null, docsUrl: 'https://wiki.openstreetmap.org/wiki/Overpass_API', use: 'Прогнозы: число точек отрасли в регионе NUTS 3 по явному запросу, кэш 7 дней' },
  { provider: 'google_trends', name: 'Google Trends', mode: 'csv_import', manualImport: 'trends', docsUrl: 'https://trends.google.com/trends/', use: 'Локальная проверка: интерес к запросам (относительная шкала 0–100 в пределах одного экспорта)' },
  { provider: 'google_ads', name: 'Google Ads Keyword Planner', mode: 'csv_import', manualImport: 'keyword_planner', docsUrl: 'https://ads.google.com/home/tools/keyword-planner/', use: 'Локальная проверка: диапазоны месячного объёма поиска и конкуренция' },
  { provider: 'google_places', name: 'Google Maps / Places', mode: 'csv_import', manualImport: 'places_list', docsUrl: 'https://developers.google.com/maps/documentation/places/web-service/overview', use: 'Локальная проверка: конкуренты рядом (ручной список или платный API владельца)' },
  { provider: 'similarweb', name: 'Similarweb', mode: 'paid_api', manualImport: null, docsUrl: 'https://developers.similarweb.com/', use: 'Локальная проверка: трафик сайтов конкурентов (ручной ввод или лицензия владельца)' },
  { provider: 'bris', name: 'BRIS — реестры компаний ЕС (e-Justice)', mode: 'manual_link', manualImport: null, docsUrl: 'https://e-justice.europa.eu/topics/registers-business-insolvency-land/business-registers-search-company-eu_en', use: 'Локальная проверка: ручная сверка регистрации компании, отметка «проверено пользователем»' },
];

export async function usedToday(pool: pg.Pool, provider: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT coalesce(sum(units_used), 0)::int AS n FROM provider_runs WHERE provider = $1 AND created_at >= date_trunc('day', now())`,
    [provider],
  );
  return rows[0]!.n;
}

/** Status of a paid provider's API path (manual import is always available where supported). */
export async function paidStatus(pool: pg.Pool, env: Env, provider: PaidProvider): Promise<ProviderStatus> {
  const p = env.providers[provider];
  if (!p.enabled) return 'disabled';
  if (!p.configured || !env.ownerToken) return 'access_required';
  if (p.dailyLimit <= 0 || (await usedToday(pool, provider)) >= p.dailyLimit) return 'quota_exhausted';
  return 'ready';
}

export function integrationRoutes({ pool, env }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/integrations',
      tags: ['Данные'],
      summary: 'Статус источников и внешних провайдеров (платные выключены по умолчанию)',
      responses: jsonOk(z.object({ externalLookups: z.boolean(), providers: z.array(z.looseObject({ provider: z.string(), status: z.string() })) })),
    }),
    async (c) => {
      const [regions, sts] = await Promise.all([
        pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (SELECT 1 FROM region_facts LIMIT 1) t`),
        pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (SELECT 1 FROM series_points WHERE kind LIKE 'sts.%' LIMIT 1) t`),
      ]);
      const OPEN_KIND: Record<string, string> = { imf_weo: 'fc.%', ecb_mir: 'fin.%', eurostat_bcs: 'sent.%', eurostat_income: 'inc.%' };
      const loaded = async (like: string) => (await pool.query(`SELECT 1 FROM series_points WHERE kind LIKE $1 LIMIT 1`, [like])).rows.length > 0;
      const providers = await Promise.all(
        PROVIDERS.map(async (p) => {
          let status: ProviderStatus;
          let note: string;
          if (OPEN_KIND[p.provider]) {
            status = (await loaded(OPEN_KIND[p.provider]!)) ? 'ready' : 'temporarily_unavailable';
            note = 'Открытый API, загрузка через CLI/GitHub Actions (pnpm atlas ingest:eurostat / ingest:external)';
          } else if (p.provider === 'bfs_ch') {
            status = (await pool.query(`SELECT 1 FROM datasets WHERE source_code = 'bfs' LIMIT 1`)).rows.length ? 'ready' : 'temporarily_unavailable';
            note = 'Открытый PxWeb API BFS; данные Eurostat имеют приоритет там, где они есть';
          } else if (p.provider === 'osm_overpass') {
            status = !env.osm.enabled ? 'disabled' : (await usedToday(pool, 'osm_overpass')) >= env.osm.dailyLimit ? 'quota_exhausted' : 'ready';
            note = `Бесплатный публичный API; общий лимит ${env.osm.dailyLimit} запросов в день, выключается OSM_LOOKUP_ENABLED=false`;
          } else if (p.provider === 'eurostat_nuts3') {
            status = regions.rows[0]!.n ? 'ready' : 'temporarily_unavailable';
            note = 'Открытый API Eurostat, загрузка через CLI/GitHub Actions';
          } else if (p.provider === 'eurostat_sts') {
            status = sts.rows[0]!.n ? 'ready' : 'temporarily_unavailable';
            note = 'Открытый API Eurostat, загрузка через CLI/GitHub Actions';
          } else if (p.provider === 'bris') {
            status = 'manual';
            note = 'Публичного API нет: ссылка на портал e-Justice и ручная отметка проверки';
          } else {
            status = await paidStatus(pool, env, p.provider as PaidProvider);
            note =
              status === 'disabled'
                ? p.manualImport
                  ? 'API выключен. Доступен ручной импорт CSV-экспорта.'
                  : 'API выключен. Доступен ручной ввод.'
                : status === 'access_required'
                  ? 'API включён, но не настроены ключи или токен владельца'
                  : status === 'quota_exhausted'
                    ? 'Дневной лимит владельца исчерпан'
                    : 'Готово к явному запросу владельца';
          }
          return { provider: p.provider, name: p.name, status, mode: p.mode, manualImport: p.manualImport, docsUrl: p.docsUrl, use: p.use, note };
        }),
      );
      c.header('cache-control', 'no-store');
      return c.json({ externalLookups: env.externalLookups, providers }, 200);
    },
  );
  return r;
}
