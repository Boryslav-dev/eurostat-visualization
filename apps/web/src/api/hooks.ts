import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ScenarioParams } from '@atlas/domain';
import type { Scope } from '../state/scope.ts';
import { api, qs, type Params } from './client.ts';
import type {
  Outlook,
  CompetitorsList,
  Conclusions,
  RiskSectors,
  CostStructure,
  CountryStart,
  Risk,
  Costs,
  MarketSize,
  Pulse,
  Tourism,
  Boundaries,
  ComparePage,
  Demand,
  Integration,
  Meta,
  ModelResult,
  Opportunities,
  OpportunityQuery,
  Quality,
  RegionSummary,
  RegionTrend,
  Regions,
  Regulation,
  Summary,
} from './types.ts';

/** GET with a canonical key; previous data stays on screen (marked stale) while the next scope loads; aborted when superseded. */
function useGet<T>(path: string, params: Params, opts: { enabled?: boolean; staleTime?: number } = {}) {
  return useQuery({
    queryKey: [path, qs(params)],
    queryFn: ({ signal }) => api.get<T>(path, params, signal),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    staleTime: opts.staleTime ?? 5 * 60_000,
  });
}

function usePost<T>(path: string, body: unknown, enabled = true) {
  return useQuery({
    queryKey: [path, JSON.stringify(body)],
    queryFn: ({ signal }) => api.post<T>(path, body, signal),
    placeholderData: keepPreviousData,
    enabled,
    staleTime: 5 * 60_000,
  });
}

const scopeParams = (s: Scope) => ({ geo: s.geo, nace: s.nace, period: s.period, compare: s.compare.join(',') });

export const useOutlook = (geo: string) => useGet<Outlook>('/outlook', { geo });
export const useCompetitors = (geo: string, nace: string) => useGet<CompetitorsList>('/outlook/competitors', { geo, nace }, { staleTime: 0 });
export const usePulse = (s: Scope) => useGet<Pulse>('/pulse', { ...scopeParams(s), period: undefined });
export const useCosts = (s: Scope) => useGet<Costs>('/costs', { ...scopeParams(s), period: undefined });
export const useMarketSize = (s: Scope) => useGet<MarketSize>('/market-size', { nace: s.nace, period: s.period });
export const useCostStructure = (s: Scope) => useGet<CostStructure>('/cost-structure', { nace: s.nace, period: s.period });
export const useRisk = (s: Scope) => useGet<Risk>('/risk', { nace: s.nace, period: s.period });
export const useCountryStart = (s: Scope) => useGet<CountryStart>('/country-start', { geo: s.geo, period: s.period });
export const useConclusions = (s: Scope) => useGet<Conclusions>('/conclusions', { geo: s.geo, nace: s.nace, period: s.period });
export const useRiskSectors = (geo: string, period: string, enabled = true) => useGet<RiskSectors>('/risk/sectors', { geo, period }, { staleTime: 10 * 60_000, enabled });
export const useTourism = (s: Scope) => useGet<Tourism>('/tourism', { geo: s.geo, compare: s.compare.join(',') });
export const useMeta = () => useGet<Meta>('/meta', {}, { staleTime: 30 * 60_000 });
export const useSummary = (s: Scope) => useGet<Summary>('/markets/summary', scopeParams(s));
export const useCompare = (p: { mode: 'country' | 'sector'; geo: string; nace: string; period: string; sort: string; dir: 'asc' | 'desc'; limit?: number; cursor?: string | null }) =>
  useGet<ComparePage>('/markets/compare', { ...p, limit: p.limit ?? 100, cursor: p.cursor ?? undefined });
export const useOpportunities = (body: OpportunityQuery) => usePost<Opportunities>('/opportunities/search', body);
export const useRegions = (p: { country: string; nace?: string; group?: string; period: string; metric: string }) => useGet<Regions>('/regions', p);
export const useRegionTrend = (nuts: string | null, group: string | null) =>
  useGet<RegionTrend>(`/regions/${encodeURIComponent(nuts ?? '_')}/trend`, { group: group ?? undefined }, { enabled: !!nuts && !!group });
export const useRegionSummary = (nuts: string | null, period: string) =>
  useGet<RegionSummary>(`/regions/${encodeURIComponent(nuts ?? '_')}/summary`, { period }, { enabled: !!nuts });
export const useBoundaries = (scheme: 'nuts' | 'countries', country?: string) =>
  useGet<Boundaries>('/boundaries', { scheme, country }, { staleTime: 24 * 3600_000, enabled: scheme === 'countries' || !!country });
export const useDemand = (s: Scope, coicop: string) => useGet<Demand>('/demand', { ...scopeParams(s), coicop, period: undefined });
export const useRegulation = (s: Scope, eibWave: string) => useGet<Regulation>('/regulation', { ...scopeParams(s), eibWave, period: undefined });
export const useModel = (s: Scope, params: ScenarioParams, enabled: boolean) =>
  usePost<ModelResult>('/models/calculate', { scope: { geo: s.geo, nace: s.nace, period: s.period, compare: s.compare }, params }, enabled);
export const useQuality = (p: { reason?: string; geo?: string; page: number; period: string }) => useGet<Quality>('/quality', p);
export const useIntegrations = () => useGet<{ externalLookups: boolean; providers: Integration[] }>('/integrations', {}, { staleTime: 60_000 });
