# Business Atlas Europe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Full-stack Business Atlas Europe (TS monorepo: Postgres + Hono REST API + React BI-style UI) built from the legacy snapshot and live Eurostat/GISCO, deployable to Vercel.

**Architecture:** pnpm workspace. `packages/domain` holds constants, formulas, index and quality rules shared by API and web. `packages/db` owns SQL migrations, ingest (legacy HTML, Eurostat JSON-stat, GISCO) and the publish step that materialises `market_facts`/`region_facts` per snapshot. `apps/api` is a Hono app (OpenAPI via `@hono/zod-openapi`) served as one Vercel Node function; `apps/web` is a Vite SPA. Vercel deploy via Build Output API produced by `scripts/build-vercel.mjs`.

**Tech Stack:** Node 22+ (local 26), pnpm 12, TypeScript, Hono 5 + @hono/zod-openapi 1.6 + zod 4, pg 8, React 19, Vite 8, TanStack Query 5, ECharts 6, Radix primitives, Vitest 5, esbuild, Postgres 17 (local Docker, Neon in prod).

**Spec:** `docs/spec/Business_Atlas_PROJECT.md` + design `docs/superpowers/specs/2026-12-12-business-atlas-design.md`.

## Global Constraints

- Constants file `packages/domain/src/constants.ts` = spec §4 block verbatim.
- Missing data is `null`, never `0`, never carried from a neighbour period.
- Formulas keep full precision; rounding only in UI (`Intl.NumberFormat('ru-RU')`).
- Survival must be in [0;100]; out-of-range goes to `quality_issues` (reason `outlier`) and is excluded from facts and index.
- GOR > 100 excluded from comparable margin (reason `outlier`); births or deaths > active → `quarantine`.
- Growth (nominal/real/CAGR) is `null` with reason `break` when any endpoint or intermediate year carries flag `b` or `d`.
- Legacy money fields (`*MEur`) stored in EUR (`× EUR_PER_MILLION`).
- Legacy HTML: only `script#dataset[type="application/json"]` is parsed; no script execution.
- No auth. No public write endpoints for statistics. Paid providers disabled unless `*_ENABLED=true` and `PROVIDER_DAILY_LIMIT_*>0`; never called automatically.
- API errors: `application/problem+json` with `requestId`; no secrets in responses/logs.
- CSV: UTF-8 with BOM, `;`-free RFC 4180 commas, `.` decimal, empty cell for null, cells starting with `= + - @ \t \r` prefixed with `'` for user strings.
- UI language: Russian. Units in every chart/table header.
- Pagination: `DEFAULT_PAGE_SIZE=35`, `MAX_PAGE_SIZE=100`, stable tie-break `geo,nace`.

## Review Focus

1. **Average period `avg`** (2021–24) — ratios must sum numerators/denominators, not average ratios; a missing year makes flow averages `null` (not average of remaining). Test in Task 6.
2. **Compare list edge cases** — duplicates, primary country inside compare, >6 codes, unknown codes, `EU27_2020` in list. API dedupes, caps at 6 (400 if more), rejects unknown (400). Test in Task 8.
3. **NACE with no regional group** (e.g. `S95`, `K64`) on Регионы — must show mapped parent group via `REGIONAL_PARENT_BY_SECTION` with explicit label, or "нет региональной группы". Test in Task 8 (`/regions` returns `regionGroup` + `mappedFrom`).
4. **Zero/negative unit contribution and zero fixed costs** in scenario — break-even `null` / `0` per spec, chart still renders. Test in Task 1.
5. **Rapid filter switching** — stale responses must not overwrite newer ones (query keys include full scope; `signal` passed to fetch). Verified in Task 10 by Playwright filter test.

---

### Task 1: Monorepo scaffold + domain constants and formulas

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.npmrc`, `.nvmrc`, `vitest.workspace.ts`
- Create: `packages/domain/{package.json,tsconfig.json}`, `packages/domain/src/{index.ts,constants.ts,types.ts,formulas.ts,format.ts}`
- Test: `packages/domain/test/formulas.test.ts`

**Interfaces — Produces:**
- `constants.ts`: spec §4 verbatim (+ `export type ScoreKey = typeof SCORE_COMPONENTS[number]['key']`).
- `types.ts`: `type Num = number | null`; `type Flags = string` (raw Eurostat flag letters, e.g. `"ep"`); `type ReasonCode = 'missing'|'suppressed'|'zero_denominator'|'incompatible_series'|'outlier'|'break'|'quarantine'|'not_applicable'`; `interface MetricValue { value: Num; unit: Unit; quality: 'published'|'estimated'|'provisional'|'excluded'|'missing'; flags: string[]; reason: ReasonCode|null; period: string; provenance: {source:string; dataset:string; metric:string} | null }`; `type Unit = 'enterprises'|'percent'|'per_1000'|'eur'|'eur_per_person'|'persons'|'index'|'orders'|'eur_per_month'`.
- `formulas.ts` (all return `Num`, `null` on null input or zero denominator):
  `ratePct(part, active)`, `netRate(births, deaths, active)`, `density(active, population)`, `relDensity(d, euD)`, `marginPct(gos, turnover)`, `growthPct(cur, prev)`, `cagrPct(first, last, intervals)`, `survivalPct(survivors, births)`, `sharePct(part, total)`, `perCapita(value, population)`, `avgMonthlyTurnover(turnoverEur, enterprises)`,
  `seasonality(monthly: Record<string, Num>, years: readonly number[]): { month: number; index: Num; n: number }[]` (12 rows; only years with 12 non-null months count),
  `scenario(p: ScenarioParams): ScenarioResult` where `ScenarioParams = {capital,entry,monthly,price,varcost,volume,buffer}` (numbers) and `ScenarioResult = { unitContribution: number; profit: number; breakEven: number|null; needed: number; free: number; revenue: number; profitAt(q:number): number }`,
  `benchmarkProfit(q: number, price: number, marginPct: Num): Num`.
- `format.ts`: `fmtNum(v: Num, digits?: number)`, `fmtPct(v: Num, digits=2)`, `fmtEur(v: Num, digits=0)` → `'—'` for null, ru-RU locale.

- [ ] **Step 1: Scaffold workspace** — root scripts: `build`, `typecheck` (`pnpm -r typecheck`), `test` (`vitest run`), `lint`; workspace globs `apps/*`, `packages/*`. Packages are `"type":"module"`, `exports` point at `src/index.ts` (consumed as TS source by Vite/esbuild/tsx).
- [ ] **Step 2: Write failing tests** in `formulas.test.ts`:
```ts
const s = scenario({ ...MODEL_DEFAULTS, price: 60, varcost: 30, monthly: 1000, volume: 100 });
expect(s.breakEven).toBe(34); expect(s.profit).toBe(2000);
expect(benchmarkProfit(100, 60, 10.26)).toBeCloseTo(615.6, 10);
expect(scenario({ ...MODEL_DEFAULTS, monthly: 0 }).breakEven).toBe(0);
expect(scenario({ ...MODEL_DEFAULTS, price: 30, varcost: 30, monthly: 1 }).breakEven).toBeNull();
expect(scenario(MODEL_DEFAULTS).needed).toBe(1500 + 3 * 2500);
expect(netRate(29264, 26155, 263975)).toBeCloseTo(1.17776, 4);
expect(netRate(1, 1, 0)).toBeNull(); expect(netRate(null, 1, 10)).toBeNull();
expect(cagrPct(100, 129.6, 3)).toBeCloseTo(9.0332, 3);
expect(marginPct(7798.25e6, 75973.11e6)).toBeCloseTo(10.2645, 3);
// seasonality: two full years of flat 100 except July 200 → July index ≈ 184.6, n = 2; a year with one null month is ignored
```
- [ ] **Step 3: Run** `pnpm vitest run packages/domain` → FAIL (module not found).
- [ ] **Step 4: Implement** constants, types, formulas, format.
- [ ] **Step 5: Run** → PASS. **Commit** `feat(domain): constants and formulas`.

### Task 2: Opportunity index (domain)

**Files:** Create `packages/domain/src/opportunity.ts`; Test `packages/domain/test/opportunity.test.ts`.

**Interfaces — Produces:**
- `percentileRank(v: number, peers: number[]): number` — spec formula `100 × (count(x<v) + (count(x=v)−1)/2) / (n−1)`, clamped 0–100; `peers` includes `v` itself.
- `interface IndexInput { components: Partial<Record<ScoreKey, Num>>; peers: Partial<Record<ScoreKey, number[]>>; weights: Record<ScoreKey, number>; minCoveragePct: number }`
- `interface IndexResult { score: Num; coverage: number; breakdown: { key: ScoreKey; value: Num; percentile: Num; weight: number; peers: number; used: boolean; reason: ReasonCode|null }[]; methodologyVersion: 'atlas-index-v1' }`
- `computeIndex(input: IndexInput): IndexResult` — component used only if value non-null and `peers.length ≥ MIN_INDEX_PEERS_PER_METRIC`; `direction:'lower'` → `100 − P`; all-zero weights → `score:null, coverage:0`.

- [ ] **Step 1: Failing tests:** `percentileRank(3,[1,2,3,4,5])===50`; ties `percentileRank(2,[2,2,2,2])===50`; a component with 3 peers is unused (`reason:'missing'`); coverage 70 < 75 → `score:null`; lower-direction density inverts; zero weights → null.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS. Commit** `feat(domain): opportunity index`.

### Task 3: Database schema, migration runner, local Postgres

**Files:**
- Create: `infra/compose.yaml` (postgres:17-alpine, port 54329, volume), `.env.example`
- Create: `db/migrations/0001_core.sql`, `db/migrations/0002_facts.sql`
- Create: `packages/db/{package.json,tsconfig.json}`, `packages/db/src/{index.ts,pool.ts,migrate.ts,cli.ts}`
- Test: `packages/db/test/migrate.test.ts`

**Schema (0001_core.sql)** — spec §6 tables: `sources`, `datasets`, `ingestion_runs`, `dataset_releases(id serial, dataset_id, checksum, provider_updated_at, run_id, status check in ('staged','published','rejected'), UNIQUE(dataset_id, checksum))`, `geographies(id serial, scheme, version, code, parent_id, kind check in ('country','eu_aggregate','nuts1','nuts2','nuts3'), name_ru, name_original, country_code, UNIQUE(scheme,version,code))`, `geography_crosswalks`, `boundaries(geography_id, release_id, resolution, version, geojson jsonb, bbox numeric[], attribution, UNIQUE(geography_id,version,resolution))`, `classifications`, `classification_members(id serial, classification_id, code, parent_code, name_ru, name_original, UNIQUE(classification_id, code))`, `metrics(code pk, unit, description, min_value, max_value, aggregation, formula_version)`, `series(id serial, dataset_id, metric_code, geo_id, class_member_id, freq check in ('A','Q','M','S'), source_unit, base_year, adjustment, dimensions_json jsonb, fingerprint text UNIQUE)`, `observations(series_id, period_start date, release_id, period_label, value numeric, raw_value text, source_flags text[], quality_status, reason_code, PRIMARY KEY(series_id, period_start, release_id))`, `published_snapshots(id text pk, created_at, status check in ('building','published','superseded','failed'), notes)`, `snapshot_releases(snapshot_id, release_id)`, `quality_issues(id serial, run_id, release_id, snapshot_id, series_id, period_label, raw_value, severity, reason_code, rule_version, message, geo, nace, metric, created_at)`, `provider_runs(id serial, provider, action, params_hash, status, units_used, created_at)`.
**0002_facts.sql** — `market_facts(snapshot_id, geo, nace, period, <numeric columns>, flags jsonb, reasons jsonb, sources jsonb, PRIMARY KEY(snapshot_id, geo, nace, period))`, `region_facts(snapshot_id, nuts, region_group, period, active, births, deaths, net_rate, s3, population, density, flags, reasons, PK(snapshot_id,nuts,region_group,period))`, `series_points(snapshot_id, kind, geo, code, period, value, flags, dataset, PK(...))` for STS/COICOP/projection/labour/tax/EIB time series served by `/series`, `/demand`, `/regulation`. Market fact columns: `active, births, deaths, net, net_rate, birth_rate, death_rate, population, density, rel_density, sbs_enterprises, turnover_eur, gos_eur, employed, employees, staff_cost_eur, value_added_eur, margin, avg_turn, turn_pc, labour_productivity, personnel_cost_per_employee, s1, s3, s5, real_growth, real_index, size_share_ge250, digital_pct, business_barrier, cr4_employment`.

**Interfaces — Produces:** `getPool(url?: string): pg.Pool`; `migrate(pool): Promise<{applied: string[]}>` (table `schema_migrations(name pk, applied_at)`, each file in its own transaction); CLI `pnpm atlas migrate`.

- [ ] **Step 1:** `docker compose -f infra/compose.yaml up -d`; failing test: `migrate()` twice → second returns `applied: []`; table `market_facts` exists.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS** (`DATABASE_URL=postgres://atlas:atlas@localhost:54329/atlas`). **Commit** `feat(db): schema and migrations`.

### Task 4: Connectors — JSON-stat decoder, Eurostat client, legacy extractor

**Files:** Create `packages/connectors/src/{index.ts,jsonstat.ts,eurostat.ts,legacy.ts,gisco.ts,csv.ts}`; fixtures `fixtures/jsonstat/{sparse.json,dense.json}`, `fixtures/legacy/mini.html`; tests `packages/connectors/test/*.test.ts`.

**Interfaces — Produces:**
- `decodeJsonStat(doc): { datasetUpdated: string|null; dims: string[]; rows: { coords: Record<string,string>; value: number|null; status: string|null }[] }` — supports `value`/`status` as object (sparse) or array (dense), uses `id`, `size`, `dimension[d].category.index` (object or array form); emits a row for every coordinate that has a value **or** a status.
- `fetchEurostat(dataset: string, params: Record<string, string|string[]>, opts?: {retries?: number; fetchImpl?: typeof fetch}): Promise<{doc: unknown; url: string}>` — base `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/`, `format=JSON&lang=en`, retry with exponential backoff, honours `Retry-After`, concurrency limited by `MAX_CONCURRENT_FETCHES` (default 4).
- `extractLegacyDataset(html: string): { json: LegacyDataset; sha256: string; bytes: number }` — regex/parse for `<script id="dataset" type="application/json">`, throws if missing/invalid or required keys `countries,data,labels,total,extended,atlas` absent; `LegacyDataset` typed per spec §8 table.
- `fetchGiscoNuts(opts:{year:'2024', level:3, scale:'20M'})`, `fetchGiscoCountries(...)` → GeoJSON FeatureCollection (EPSG:4326).
- `parseTrendsCsv(text)`, `parseKeywordPlannerCsv(text)`, `parsePlacesListCsv(text)` → `{ rows, meta, errors }` (Trends: detects header lines “Category/Week/Month”, geo, terms; Ads: Keyword, Avg. monthly searches, Competition, monthly columns; Places list: name, address, lat, lng, place_id?, website?).

- [ ] **Step 1: Failing tests:** sparse fixture with index `{"0":1.5,"3":null}` + status `{"3":":"}` → 2 rows, second `value:null,status:":"`; dense fixture decodes coords in row-major order for size `[1,2,3]`; legacy `mini.html` contains a decoy `<script>var dataset=1</script>` and the real JSON → extractor returns JSON and stable sha256; missing block → throws `LegacyFormatError`; `fetchEurostat` retries once on 429 with `Retry-After: 0` using fake fetch; Trends CSV sample parses 3 terms × N weeks; cell `<1` → `value:null, raw:'<1', flags:['lt1']` (no substitution).
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS. Commit** `feat(connectors): jsonstat, eurostat client, legacy extractor, csv parsers`.

### Task 5: Legacy import (staging, idempotent)

**Files:** Create `packages/db/src/ingest/{catalog.ts,legacy-import.ts,series.ts,run.ts}`; Test `packages/db/test/legacy-import.test.ts`.

**Interfaces:**
- Consumes: `extractLegacyDataset`, `getPool`, `migrate`.
- Produces: `importLegacy(pool, htmlPath): Promise<{ releaseId: number; created: boolean; observations: number }>` — one `ingestion_runs` row; dataset `legacy/atlas-3.0`; release keyed by sha256 (re-import → `created:false`, no new observations); upserts geographies (ISO countries + `EU27_2020` kind `eu_aggregate` + NUTS3 from `atlas.regionNames`), NACE members from `labels`/`regionLabels`, COICOP from `extended.consLabels`; `upsertSeries(...)` builds `fingerprint = sha1(dataset|metric|geo|class|freq|unit|adjustment|sorted dims)`; observations bulk-inserted with `ON CONFLICT DO NOTHING` via `unnest` arrays in 5k chunks.
- Metric codes written (one series per metric × geo × class × extra dims): `bd.active, bd.births, bd.deaths` (data), `pop.total` (population), `bd.s1, bd.s3, bd.s5` (extended.metrics 0–2), `sbs.enterprises, sbs.turnover, sbs.gos, sbs.employed, sbs.staff_cost, sbs.gor_pc, sbs.value_added, sbs.labour_productivity, sbs.employees` (atlas.finance preferred; extended.metrics fallback with dims `{coverage:'extended'}`), `sbs.size.enterprises|turnover|employed` with dim `size`, `sts.real_index` (atlas.real, dims `{dataset, base:'2021=100'?unknown}` → store `base_year:null, adjustment:'unknown'`), `sts.monthly_index` (freq M), `reg.active|births|deaths|s3` + `pop.region`, `dig.dii_pct` (dims `{version}`), `imp.imports|total_supply` (CPA product code), `proj.population` (dims `{age}`), `conc.cr4_employment` (EU only), `cons.real_growth_pct|spend_per_capita` (COICOP), `lab.hourly_total|hourly_nonwage`, `tax.cit|cit_dividend|vat|oecd_wedge` (period label = documented snapshot year from `atlas.sources` or `'snapshot'`), `eib.<9 keys>` (wave as period), `bd.s1_2020|s3_2020|s5_2020` historic (separate dataset `legacy/atlas-3.0-historic`), plus `extended.lowwedge` → `tax.low_wage_wedge`.
- Legacy flags string per value → `source_flags` array of letters; `quality_status` from flags (`e`→estimated, `p`→provisional, else published).
- Survival anomalies (`extended.survivalAnomalies`) and `atlas.audit.exceptions`, `atlas.regionAudit` → `quality_issues` with `rule_version:'legacy-audit'`.

- [ ] **Step 1: Failing test** (real file `legacy/Europe_Business_Demography_2021-2024.html`, runs against local DB): first import `created:true`, `observations > 500_000`; second import `created:false` and `count(*) from observations` unchanged; series `sbs.gor_pc` ES/I56 2024 value `10.26`, BE/C19 `2.87`, PT/I56 `11.84`; `sbs.turnover` ES/I56 2024 = `75973110000`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS. Commit** `feat(db): idempotent legacy import`.

### Task 6: Publish step — snapshot, market_facts, region_facts, series_points, quality

**Files:** Create `packages/db/src/publish/{publish.ts,facts.ts,regions.ts,points.ts,rules.ts}`; Test `packages/db/test/publish.test.ts`, `packages/db/test/facts.test.ts` (pure).

**Interfaces:**
- `buildFacts(obs: ObsIndex, periods: string[]): MarketFactRow[]` — pure, uses domain formulas; `period ∈ {'2021','2022','2023','2024','2025','avg'}`; `avg` sums flows/levels over 2021–24 then divides by 4 (all four years required, else null + reason `missing`), ratios from summed numerators/denominators; `real_growth`: year Y → `growthPct(idx[Y], idx[Y−1])`, `avg` → `cagrPct(idx2021, idx2024, 3)`; break flags `b|d` on any used point → null + `break`; survival > 100 or < 0 → null + `outlier` + quality issue; GOR > 100 → margin null + `outlier`; births/deaths > active → rates null + `quarantine`; `rel_density` vs `EU27_2020` same nace/period.
- `publishSnapshot(pool, opts?: {releaseIds?: number[]}): Promise<{ snapshotId: string; facts: number; regions: number; points: number; issues: number }>` — takes `pg_advisory_xact_lock(hashtext('publish'))`, includes latest published-or-staged release per dataset (live Eurostat releases override legacy for the same metric/geo/class/period — provenance recorded in `sources`), writes facts in the same transaction, marks previous snapshot `superseded`, new `published`; on error rolls back so the previous snapshot stays active. `snapshotId` format `snap-YYYYMMDD-HHmmss-<6 hex>`.
- `getActiveSnapshotId(pool): Promise<string|null>`.

- [ ] **Step 1: Failing pure tests** (`facts.test.ts`, synthetic ObsIndex): avg with one missing year → `net_rate:null, reasons.net_rate:'missing'`; avg margin = Σgos/Σturnover; survival 113.27 → `s3:null`, issue emitted; idx flags `['','b','','']` → `real_growth` for 2022 null `break`, 2024 YoY fine; `avg` CAGR null `break`.
- [ ] **Step 2: Failing DB test:** after legacy import, `publishSnapshot` → facts ES/I56/2024 `margin=10.26`, `net_rate≈1.1778`; `quality_issues` contains DK/K/2024 s3 raw `113.27`; NO/D/2024 s3 not in facts; failing publish (inject throw) leaves previous snapshot active.
- [ ] **Step 3: Run → FAIL. Step 4: Implement. Step 5: Run → PASS. Commit** `feat(db): snapshot publish with facts and quality rules`.

### Task 7: Live Eurostat + GISCO ingest CLI

**Files:** Create `packages/db/src/ingest/{eurostat-families.ts,eurostat-import.ts,gisco-import.ts}`, extend `cli.ts`; Test `packages/db/test/eurostat-import.test.ts` (fixture-fed fetch).

**Interfaces:**
- `FAMILIES: Record<string, FamilySpec>` with `FamilySpec = { dataset: string; params: (ctx) => Record<string,string|string[]>; map: (row) => { metric: string; geo: string; classCode: string|null; freq: 'A'|'M'|'Q'; period: string; dims: Record<string,string>; unit: string; adjustment?: string; baseYear?: number } | null }`. Families: `sbs` (`sbs_ovw_act`, indic_sbs `ENT_NR,NETTUR_MEUR,GOS_MEUR,EMP_NR,PERS_COST_MEUR,GOR_PC,VA_MEUR`), `bd` (`bd_size`, size `TOTAL`, indic_sbs `ENT_NR, BRTH_NR, DTH_NR` — verify codes against dataset dimension list at runtime and fail loudly if absent), `pop` (`demo_pjan`, age TOTAL, sex T), `sts` (`sts_sepr_m`, `sts_inpr_m`, `sts_trtu_m`, `sts_copr_m`: unit `I21`, s_adj `NSA` for seasonality and `SCA` for trend), `regions` (`bd_hgnace_r` + `demo_r_pjanaggr3`). Geo filter = `COUNTRY_CODES ∪ {EU27_2020}` (with `EL`/`UK` aliases noted), time ≥ 2021.
- `ingestEurostat(pool, families: string[], opts): Promise<{ dataset: string; releaseId: number; created: boolean; rows: number }[]>` — stores decoded rows as series/observations in a new release keyed by response checksum; family failure is logged in `ingestion_runs` and does not abort others.
- `ingestGisco(pool)` — NUTS 2024 level 3 (1:20M) + countries (1:20M) GeoJSON into `boundaries` with attribution “© EuroGeographics for the administrative boundaries”.
- CLI: `pnpm atlas ingest:eurostat --family sbs,sts`, `pnpm atlas ingest:gisco`, `pnpm atlas publish`, `pnpm atlas status`, `pnpm atlas import:legacy <path>`, `pnpm atlas bootstrap` (= migrate + import legacy + gisco + publish).

- [ ] **Step 1: Failing test:** fixture-fed `sbs` family writes `sbs.gor_pc` ES/I56/2024 = 10.26 with `provenance.dataset='sbs_ovw_act'`; re-run with same payload → `created:false`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS.**
- [ ] **Step 5: Live run** `pnpm atlas ingest:eurostat --family sbs && pnpm atlas ingest:gisco && pnpm atlas publish` → status shows releases; BE/C19 2.87 from live release. **Commit** `feat(db): eurostat and gisco ingest`.

### Task 8: REST API (Hono + OpenAPI)

**Files:** Create `apps/api/src/{app.ts,server.ts,vercel.ts,env.ts,problem.ts,scope.ts,csv.ts}`, `apps/api/src/routes/{health.ts,meta.ts,markets.ts,series.ts,opportunities.ts,regions.ts,demand.ts,regulation.ts,models.ts,quality.ts,exports.ts,integrations.ts,research.ts}`, `apps/api/src/repo/*.ts`; Tests `apps/api/test/{contract.test.ts,scope.test.ts,csv.test.ts}`.

**Interfaces — Produces (all under `/api/v1`, JSON with `snapshotId`; OpenAPI at `/api/v1/openapi.json`, UI at `/api/v1/docs`):**
- `GET /healthz` → `{status:'ok'}`; `GET /readyz` → 200 `{status:'ready', snapshotId}` or 503 problem.
- `GET /meta` → `{snapshotId, snapshotCreatedAt, countries:[{code,nameRu,kind}], nace:[{code,nameRu,parent,regionGroup}], coicop, regionGroups, periods:{demography,sbs,sts,eib,tax}, latestAvailablePeriod: Record<metric,string>, sources:[…], defaults: DEFAULT_SCOPE, constants:{MAX_COMPARE_COUNTRIES, SCORE_COMPONENTS, …}}`.
- `GET /markets/summary?geo&nace&period&compare&eibWave&coicop` → `{scope, snapshotId, primary: MarketRow, compare: MarketRow[], eu: MarketRow|null, sizes, realIndex: {geo, points}[]}`, `MarketRow = { geo, nace, period, metrics: Record<MetricKey, MetricValue> }`.
- `GET /markets/compare?mode=country|sector&geo&nace&period&sort&dir&limit&cursor&metrics` → `{rows: MarketRow[], nextCursor: string|null, total}`; sort allowlist = metric keys + `geo`,`nace`; cursor = base64url of `{v,geo,nace}` keyset.
- `GET /series?geo&nace&metric&from&to&freq&adjustment&snapshotId` → `{points:[{period, value, flags}], unit, base, dataset, gaps:[period]}`.
- `POST /opportunities/search` body `{geo, period, weights, minCoveragePct, strict, filters:{minMargin?,minS3?,minRealGrowth?,maxDensity?,minTurnPc?,positiveNet?,densityBelowEu?}, sort?, page, pageSize}` → `{rows:[{nace, nameRu, score, coverage, breakdown, metrics}], total, peersPool:{size, geos}, weights, methodologyVersion}` — peer pool = all catalogue countries (no EU) with facts for same nace+period, computed before filters.
- `GET /regions?country&group&period&metric&q` → `{regionGroup, mappedFrom, rows:[{nuts,name,metrics}], coverage}`; `GET /regions/:nuts/trend?group` → points; `GET /boundaries?scheme=nuts|countries&level=3&country=ES` → GeoJSON + `{version, attribution}` (ETag, `Cache-Control: public, max-age=86400`).
- `GET /demand?geo&nace&coicop&compare` → `{sts:{monthly, annual, seasonality}, coicop:{growth, perCapita, share}, projection}`; `GET /regulation?geo&compare&eibWave` → `{tax:[{geo, cit, citDividend, vat, oecdWedge, asOf, source}], labour, eib:{wave, rows}, lowWageWedge}`.
- `POST /models/calculate` body `{scope:{geo,nace,period,compare}, params: ScenarioParams}` → `{result: ScenarioResult-without-fn, curve:[{q, profit}], benchmarks:[{geo, margin: MetricValue, profitAtVolume: Num, avgMonthlyTurnover: Num, curve:[{q, profit}]}]}`.
- `GET /quality?snapshotId&reason&geo&page` → issues page + `runs` + `releases` + coverage summary.
- `GET /exports/markets.csv?<compare params>` → same rows/columns as `/markets/compare`, header comment row `# snapshot=<id>`.
- `GET /integrations` → `[{provider, status: 'disabled'|'manual'|'ready'|'access_required'|'quota_exhausted'|'temporarily_unavailable', mode, docsUrl, note}]`.
- Research (stateless, no persistence): `POST /research/imports/preview` (`{kind:'trends'|'keyword_planner'|'places_list', csv}` ≤ 2 MB → parsed rows + warnings); `POST /research/provider-lookups` (`{provider, params}` → 403 problem `provider_disabled` unless enabled; daily limit via `provider_runs`); `POST /research/registry-checks/validate` (normalises BRIS manual entry → `{status:'user_verified'|'unverified', checkedAt, url}`).
- `scope.ts`: `parseScope(q): Scope` — validates geo against meta catalogue, nace against members, period allowlist, compare: split, uppercase, dedupe (primary may be in the list); >6 → 400 `too_many_compare`; unknown → 400 `unknown_code`.

- [ ] **Step 1: Failing contract tests** (app.request against local DB after bootstrap): `/healthz` 200; `/readyz` 200 with snapshotId; `/markets/summary?geo=ES&nace=I56&period=2024&compare=PT` → `primary.metrics.margin.value=10.26`, `provenance.dataset` present, `unit:'percent'`; `models/calculate` with spec params → `breakEven 34`, `profit 2000`, ES benchmark `615.6`; same call with `geo=BE&nace=C19` → ES absent, BE margin `2.87`; compare `ES,PT,PT,XX` → 400 problem+json with `requestId`; 7 compare → 400; `/opportunities/search` default weights → every row `coverage≥75` or `score:null`, no row uses survival > 100; CSV export first data row matches compare JSON first row; `/regions?group=S95` → `regionGroup:'R_S_X_S94'`, `mappedFrom:'S'`; `/integrations` contains all 7 providers, Google/Similarweb `disabled`; response bodies never contain `DATABASE_URL`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement routes/repos. Step 4: Run → PASS. Commit** `feat(api): REST v1 with OpenAPI`.

### Task 9: Web shell — layout, context sidebar, URL state, data layer, shared components

**Files:** Create `apps/web/{index.html,vite.config.ts,package.json,tsconfig.json}`, `apps/web/src/{main.tsx,App.tsx}`, `src/app/{Shell.tsx,Header.tsx,Tabs.tsx,Sidebar.tsx,routes.ts}`, `src/state/{scope.ts,useScreenParams.ts,persist.ts}`, `src/api/{client.ts,hooks.ts,types.ts}`, `src/components/{Chart.tsx,DataTable.tsx,Kpi.tsx,States.tsx,CountrySelect.tsx,NaceCombobox.tsx,PeriodSelect.tsx,CompareChips.tsx,Slider.tsx,NumberField.tsx,Section.tsx,Badge.tsx,ChoroplethMap.tsx}`, `src/styles/{tokens.css,app.css}`.

**Interfaces — Produces:**
- Routes (react-router): `/overview /compare /screener /regions /demand /regulation /model /local /quality`, default → `/overview`. Tab groups: Рынки(overview, compare, screener, regions) · Среда(demand, regulation) · Проект(model, local) · Данные(quality).
- `useScope(): [Scope, (patch: Partial<Scope>) => void]` — URL search params `geo, nace, period, compare` (comma list), defaults from `DEFAULT_SCOPE`; `useScreenParams<T>(ns: string, defaults: T)` — screen filters in URL with prefix `ns.`.
- `usePersistentState<T>(key, defaults)` — localStorage (scenario params, research workspace).
- `api.get<T>(path, params, signal)`, `api.post<T>(path, body, signal)` — throws `ApiError{status, problem}`; hooks `useMeta, useSummary(scope), useCompare(...), useOpportunities(body), useRegions(...), useBoundaries(...), useDemand(...), useRegulation(...), useModel(scope, params), useQuality(...), useIntegrations()` — query key = `[endpoint, canonical params]`, `placeholderData: keepPreviousData` (renders "обновляется…" stale badge), `signal` forwarded.
- `<Chart option={EChartsOption} height ariaLabel />` (echarts/core tree-shaken: Line, Bar, Scatter, Map, Heatmap; Grid, Tooltip, Legend, VisualMap, DataZoom); `<DataTable columns rows sort onSort keyboard />` (headers are buttons with `aria-sort`); `<States query empty />` for loading/empty/error/stale; `<ChoroplethMap geojson values onSelect selected />` registers map in echarts, keyboard-selectable list fallback.
- Visual tokens from approved mockup: `--ink #0f1b2a`, `--acc #2f5bea`, `--up #0e9f8a`, `--down #d4493f`, context block `#f2f5ff`/`#d5defb`, tabular numerals, Inter/system font; dark header; sidebar 248px collapsible; mobile (<900px): tabs → ☰ drawer, sidebar → bottom sheet with «Показать».

- [ ] **Step 1:** Scaffold Vite app, proxy `/api` → `http://localhost:8787` in dev.
- [ ] **Step 2: Failing tests** (`apps/web/test/scope.test.ts`, vitest + jsdom): parse `?geo=BE&nace=C19&period=2024&compare=ES,PT` → scope; compare >6 truncated to 6 with console warn; unknown period → default.
- [ ] **Step 3: Implement shell + components.** **Step 4:** `pnpm --filter web test` PASS, `pnpm --filter web build` OK. **Commit** `feat(web): shell, context sidebar, data layer`.

### Task 10: Web screens (8 atlas screens + Локальная проверка)

**Files:** `apps/web/src/pages/{overview,compare,screener,regions,demand,regulation,model,local,quality}/{Page.tsx,Filters.tsx}` (+ `local/store.ts`, `local/importers.tsx`); E2E `e2e/atlas.spec.ts` (Playwright).

Per screen (filters go into the sidebar «Фильтры экрана» slot via `<Sidebar.ScreenFilters>` portal):
- **Обзор:** 5 KPI (active, netRate, margin, density/relDensity, realGrowth) with EU reference; bars for selected metric (primary + compare + EU); real index lines; countries choropleth (GISCO countries); density↔margin scatter (all catalogue countries, highlighted selection, EU line); size structure bars. Filters: rating metric, size class, strict.
- **Сравнение:** mode toggle (страны по NACE / отрасли в стране); grouped column table (Демография · Финансы · Выживаемость · Рост) with column picker; chart metric picker; selected countries + EU; CSV link to `/exports/markets.csv` with same params.
- **Поиск ниш:** filters (min margin, min s3, min real growth, max density, min turnover per capita, positive net, density below EU), 7 weight sliders (sum shown, preset “Сбалансированный v1” + save custom presets to localStorage with name+version), coverage threshold, strict; results table with score bar and coverage; row click → drawer with breakdown (percentile per component, peers count, weights) and «Открыть в Обзоре» (sets nace).
- **Регионы:** group select (11 `REGION_GROUPS`) auto-set from context NACE via `REGIONAL_PARENT_BY_SECTION` with banner «I56 → региональная группа I (Гостиницы и общепит)»; NUTS3 choropleth for primary country + table with search; selected region trend; CSV; version label «NUTS 2024 · GISCO».
- **Спрос и динамика:** STS monthly (NSA) & trend lines, real vs nominal as separate charts with dataset/unit/s_adj labels; seasonality bars (default years `SEASONALITY_DEFAULT_YEARS`, n shown); COICOP selector: real growth, spend per capita, share; population projection 2025–2050 with own period label.
- **Налоги и труд:** tax snapshot table (CIT, CIT+dividend, VAT, OECD wedge) with as-of dates; labour cost per hour (total vs non-wage) by NACE coverage; EIB barriers (wave selector 2024/2025/2026) bars primary vs compare; each block shows its own period.
- **Экономика проекта:** 7 inputs persisted (`usePersistentState('atlas.model', MODEL_DEFAULTS)`); KPIs (break-even, profit at volume, ES benchmark at same revenue, free capital); line chart: solid scenario `profitAt(q)`, dashed one line per country in `[geo, ...compare]` + EU = `q×price×margin/100`; benchmark table; missing margin → gap + reason text. Volume marker.
- **Локальная проверка:** research list (localStorage; create: segment, city/region, NUTS/country, language, window, terms); tabs inside: Ключевые слова (Trends CSV import with link-out to trends.google.com prefilled; Keyword Planner CSV import; scales never merged across batches, each batch labelled), Конкуренты (Places list CSV import / manual add; list + Leaflet-free echarts scatter on lon/lat with count, query context, limitations note; link-out to Google Maps search; Places API button disabled with status), Домены (list, Similarweb link-out, "оценка визитов" only if imported/permitted), Реестры (BRIS link + manual check form: country, reg. number, date, URL, result → `user_verified`), Заметки (dated). Integration status panel from `/integrations`. Export/import workspace JSON.
- **Качество и источники:** coverage summary, sources with update dates, quality issues table (reason filter, paginated), excluded outliers, import runs & releases, glossary of metrics/formulas, methodology version.

- [ ] **Step 1: Failing E2E** `e2e/atlas.spec.ts` (Playwright, against `pnpm dev:all` with bootstrapped DB): (a) `/model?geo=ES&nace=I56&period=2024&compare=PT` → benchmark table ES `10,26 %`, `615,60 €`; set price 60/varcost 30/monthly 1000/volume 100 → «34» and «2 000 €»; change context to `geo=BE`, `nace=C19` → row BE `2,87 %`, inputs still 60/30/1000/100; (b) change context NACE on Обзор → KPI title and margin change; (c) `/screener` renders ≥1 row with score.
- [ ] **Step 2: Run → FAIL. Step 3: Implement screens. Step 4: Run → PASS. Commit** per screen group: `feat(web): overview & compare`, `feat(web): screener & regions`, `feat(web): demand, regulation, model`, `feat(web): local research & quality`.

### Task 11: Vercel build, CI, docs, smoke

**Files:** Create `scripts/build-vercel.mjs`, `scripts/smoke.mjs`, `vercel.json`, `.github/workflows/{ci.yml,ingest.yml}`, `README.md`, `docs/DEPLOY.md`, `docs/DATA_SOURCES.md`, `docs/METHODOLOGY.md`.

**Interfaces:**
- `build-vercel.mjs`: `vite build` → copy `apps/web/dist` → `.vercel/output/static`; esbuild `apps/api/src/vercel.ts` (exports `default handle(app)` from `@hono/node-server/vercel`) → `.vercel/output/functions/api.func/index.mjs` (platform node, format esm, bundle, `pg-native` external) + `.vc-config.json` `{"runtime":"nodejs22.x","handler":"index.mjs","launcherType":"Nodejs","maxDuration":30}`; `.vercel/output/config.json` `{version:3, routes:[{src:'^/api/(.*)$', dest:'/api'}, {handle:'filesystem'}, {src:'/(.*)', dest:'/index.html'}]}`.
- `vercel.json`: `{"buildCommand":"pnpm build:vercel","installCommand":"pnpm install --frozen-lockfile","framework":null}`.
- `smoke.mjs <baseUrl>`: checks `/api/v1/healthz`, `/readyz`, `/openapi.json`, `/markets/summary` ES/I56 margin 10.26, `/models/calculate` 34/2000/615.6, `/opportunities/search` ≥1 row, `/exports/markets.csv` header, `/` returns HTML; exits non-zero on failure.
- CI: install (frozen), lint, typecheck, unit + integration (Postgres 17 service, `pnpm atlas bootstrap` with legacy file), build:vercel, Playwright (chromium) e2e. `ingest.yml`: `workflow_dispatch` + weekly cron, secret `DATABASE_URL`, runs `ingest:eurostat` all families + `publish`.

- [ ] **Step 1:** `pnpm build:vercel` produces `.vercel/output`; verify the bundle imports cleanly (`node -e "import('./.vercel/output/functions/api.func/index.mjs')"`) and run a local static+function smoke via `scripts/serve-output.mjs` (tiny http server routing per config) → `node scripts/smoke.mjs http://localhost:3000` PASS.
- [ ] **Step 2:** Docs written with exact commands, codes, periods, integration states. **Commit** `chore: vercel build output, CI, docs`.

### Task 12: Deploy (needs owner access)

- [ ] **Step 1:** Owner runs `vercel login` (or provides `VERCEL_TOKEN`) and creates/links Neon (`vercel integration add neon` or dashboard) so `DATABASE_URL` exists in project env.
- [ ] **Step 2:** `DATABASE_URL=<neon> pnpm atlas bootstrap && pnpm atlas ingest:eurostat --family sbs && pnpm atlas publish`.
- [ ] **Step 3:** `vercel deploy --prod` → `node scripts/smoke.mjs https://<prod-url>` PASS; record URL, commit SHA in report.
