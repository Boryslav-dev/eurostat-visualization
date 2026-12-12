import { timingSafeEqual } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import { CsvFormatError, parseKeywordPlannerCsv, parsePlacesListCsv, parseTrendsCsv } from '@atlas/connectors';
import { COUNTRY_CODES } from '@atlas/domain';
import { badRequest, Problem } from '../problem.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk } from '../schemas.ts';
import { paidStatus, PROVIDERS, type PaidProvider } from './integrations.ts';

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 5000;

const ImportBody = z
  .object({ kind: z.enum(['trends', 'keyword_planner', 'places_list']), csv: z.string().min(1).max(MAX_CSV_BYTES) })
  .openapi('ImportPreview');

const LookupBody = z
  .object({ provider: z.string().max(32), params: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional() })
  .openapi('ProviderLookup');

const RegistryBody = z
  .object({
    country: z.string().max(8),
    companyName: z.string().max(200).optional(),
    registrationNumber: z.string().max(64).optional(),
    url: z.string().max(500).optional(),
    verified: z.boolean(),
    note: z.string().max(500).optional(),
  })
  .openapi('RegistryCheck');

const BRIS_URL = PROVIDERS.find((p) => p.provider === 'bris')!.docsUrl;

function ownerMatches(expected: string | null, given: string | undefined): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

const clean = (s: string | undefined) => (s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

export function researchRoutes({ pool, env }: Deps) {
  const r = newRouter();

  r.openapi(
    createRoute({
      method: 'post',
      path: '/research/imports/preview',
      tags: ['Локальная проверка'],
      summary: 'Разбор пользовательского CSV-экспорта (Trends, Keyword Planner, список мест). Ничего не сохраняется.',
      request: { body: { content: { 'application/json': { schema: ImportBody } }, required: true } },
      responses: jsonOk(z.looseObject({ kind: z.string(), rows: z.array(z.unknown()) })),
    }),
    async (c) => {
      const { kind, csv } = c.req.valid('json');
      try {
        const parsed = kind === 'trends' ? parseTrendsCsv(csv) : kind === 'keyword_planner' ? parseKeywordPlannerCsv(csv) : parsePlacesListCsv(csv);
        const rows = parsed.rows as unknown[];
        c.header('cache-control', 'no-store');
        return c.json(
          {
            kind,
            rowCount: rows.length,
            truncated: rows.length > MAX_PREVIEW_ROWS,
            rows: rows.slice(0, MAX_PREVIEW_ROWS),
            meta: parsed.meta as Record<string, unknown>,
            warnings: parsed.warnings,
            stored: false,
          },
          200,
        );
      } catch (e) {
        if (e instanceof CsvFormatError) throw badRequest('csv_format', e.message, { field: 'csv' });
        throw e;
      }
    },
  );

  r.openapi(
    createRoute({
      method: 'post',
      path: '/research/provider-lookups',
      tags: ['Локальная проверка'],
      summary: 'Явный платный запрос владельца. По умолчанию выключен (403 provider_disabled).',
      request: { body: { content: { 'application/json': { schema: LookupBody } }, required: true } },
      responses: {
        ...jsonOk(z.looseObject({})),
        403: { description: 'Провайдер выключен или нет прав владельца' },
        429: { description: 'Дневной лимит исчерпан' },
        501: { description: 'Клиент провайдера не реализован' },
      },
    }),
    async (c) => {
      const { provider } = c.req.valid('json');
      if (!(provider in env.providers)) throw badRequest('unknown_provider', 'Платные запросы поддерживаются для: google_trends, google_ads, google_places, similarweb', { field: 'provider' });
      const status = await paidStatus(pool, env, provider as PaidProvider);
      if (status === 'disabled') throw new Problem(403, 'provider_disabled', 'Провайдер выключен', 'Внешние запросы выключены. Используйте ручной импорт.');
      if (!ownerMatches(env.ownerToken, c.req.header('x-atlas-owner-token'))) throw new Problem(403, 'owner_required', 'Нужны права владельца', 'Платные запросы доступны только владельцу.');
      if (status === 'access_required') throw new Problem(403, 'access_required', 'Нет доступа к API', 'Ключи провайдера не настроены.');
      if (status === 'quota_exhausted') throw new Problem(429, 'quota_exhausted', 'Лимит исчерпан', 'Дневной лимит владельца исчерпан.');
      // No provider client ships in this version: we do not call undocumented endpoints or work around provider limits.
      throw new Problem(501, 'provider_not_implemented', 'Не реализовано', 'Клиент этого провайдера не входит в текущую версию. Используйте ручной импорт.');
    },
  );

  r.openapi(
    createRoute({
      method: 'post',
      path: '/research/registry-checks/validate',
      tags: ['Локальная проверка'],
      summary: 'Нормализация ручной проверки компании в BRIS. Ничего не сохраняется — запись хранится в браузере.',
      request: { body: { content: { 'application/json': { schema: RegistryBody } }, required: true } },
      responses: jsonOk(z.looseObject({ status: z.enum(['user_verified', 'unverified']) })),
    }),
    async (c) => {
      const b = c.req.valid('json');
      const country = b.country.toUpperCase();
      if (!(COUNTRY_CODES as readonly string[]).includes(country)) throw badRequest('unknown_code', `Неизвестный код страны: ${country}`, { field: 'country' });
      let url: string | null = null;
      if (b.url) {
        let parsed: URL;
        try {
          parsed = new URL(b.url);
        } catch {
          throw badRequest('invalid_url', 'Ссылка должна быть полным URL', { field: 'url' });
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw badRequest('invalid_url', 'Допустимы только http(s) ссылки', { field: 'url' });
        url = parsed.toString();
      }
      const registrationNumber = clean(b.registrationNumber) || null;
      const companyName = clean(b.companyName) || null;
      if (!companyName && !registrationNumber) throw badRequest('validation_error', 'Укажите название или регистрационный номер', { field: 'companyName' });
      const status = b.verified && (registrationNumber || url) ? ('user_verified' as const) : ('unverified' as const);
      c.header('cache-control', 'no-store');
      return c.json(
        {
          status,
          country,
          companyName,
          registrationNumber,
          url,
          searchUrl: BRIS_URL,
          note: clean(b.note) || null,
          checkedAt: new Date().toISOString(),
          stored: false,
          disclaimer: 'Отметка «проверено пользователем» — ручная, атлас не подтверждает данные реестра.',
        },
        200,
      );
    },
  );

  return r;
}
