import { z } from '@hono/zod-openapi';

/** Shared OpenAPI schemas. Response schemas are descriptive (loose) so docs stay readable. */

export const ProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    code: z.string(),
    requestId: z.string().optional(),
  })
  .openapi('Problem');

export const ProvenanceSchema = z.object({ source: z.string(), dataset: z.string(), metric: z.string() }).openapi('Provenance');

export const MetricValueSchema = z
  .object({
    value: z.number().nullable().openapi({ description: 'null = нет данных (не 0)' }),
    unit: z.string(),
    quality: z.string().openapi({ example: 'published' }),
    flags: z.array(z.string()),
    reason: z.string().nullable(),
    period: z.string(),
    provenance: ProvenanceSchema.nullable(),
    n: z.number().optional(),
  })
  .openapi('MetricValue');

export const MarketRowSchema = z
  .object({ geo: z.string(), nace: z.string(), period: z.string(), metrics: z.record(z.string(), MetricValueSchema) })
  .openapi('MarketRow');

export const SnapshotLoose = z.looseObject({ snapshotId: z.string() });

const q = (name: string, description: string, example?: string) =>
  z.string().optional().openapi({ param: { name, in: 'query' }, description, ...(example ? { example } : {}) });

export const ScopeQuery = z.object({
  geo: q('geo', 'Код страны (ISO, EU27_2020)', 'ES'),
  nace: q('nace', 'Код NACE Rev. 2', 'I56'),
  period: q('period', 'Год 2021…2025 или диапазон YYYY-YYYY', '2024'),
  compare: q('compare', 'Страны сравнения через запятую, не более 10', 'PT,NL'),
});

export const CompareQuery = z.object({
  mode: z.enum(['country', 'sector']).optional().openapi({ param: { name: 'mode', in: 'query' } }),
  geo: q('geo', 'Страна (режим sector)'),
  nace: q('nace', 'Отрасль (режим country)'),
  period: q('period', 'Период'),
  sort: q('sort', 'Ключ метрики, geo или nace'),
  dir: z.enum(['asc', 'desc']).optional().openapi({ param: { name: 'dir', in: 'query' } }),
  limit: q('limit', 'Размер страницы (≤ 100)'),
  cursor: q('cursor', 'Курсор следующей страницы'),
  metrics: q('metrics', 'Подмножество метрик через запятую'),
});

export const ScenarioParamsSchema = z
  .object({
    capital: z.number().finite().min(0).max(1e10),
    entry: z.number().finite().min(0).max(1e10),
    monthly: z.number().finite().min(0).max(1e9),
    price: z.number().finite().min(0).max(1e9),
    varcost: z.number().finite().min(0).max(1e9),
    volume: z.number().finite().min(0).max(1e8),
    buffer: z.number().finite().min(0).max(120),
  })
  .openapi('ScenarioParams');

export const problemResponses = {
  400: { description: 'Некорректный запрос', content: { 'application/problem+json': { schema: ProblemSchema } } },
  503: { description: 'Нет опубликованного снимка', content: { 'application/problem+json': { schema: ProblemSchema } } },
} as const;

export const jsonOk = <T extends z.ZodType>(schema: T, description = 'OK') => ({
  200: { description, content: { 'application/json': { schema } } },
  ...problemResponses,
});
