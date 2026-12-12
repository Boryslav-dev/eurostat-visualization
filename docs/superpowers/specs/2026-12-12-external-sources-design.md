# External sources: forecasts, credit, sentiment, regional income, local competitors, national gap-fill

Status: draft for owner approval · 2026-12-12

## Why

The atlas answers "where and what business to open" from Eurostat history (2021–2024). Owner-identified gaps:
the future (macro forecasts), the cost of money, the freshest market mood, regional purchasing power,
competitors at city level, and three countries with almost no business demography (CH, GB, ME).

## Goals

1. Macro forecasts per country: GDP growth, inflation, unemployment for the current and next two years.
2. Interest rate on new small business loans per euro-area country.
3. Monthly sentiment: economic sentiment, consumer confidence, confidence in the industry's sector.
4. Disposable household income per inhabitant by NUTS 2 region.
5. Count of competitors of the chosen kind in a chosen region from OpenStreetMap, per 1000 residents.
6. Fill business-demography gaps for CH, GB, ME from national/OECD sources, only where Eurostat is empty.
7. One new page "Прогнозы" (group «Среда») showing 1–5; a new card group «Экономика страны» in «Выводы».

## Non-goals / anti-goals

- Market type and risk rating stay computed from the current factual data (owner chose option B).
- No forecasts in «Поиск рынка» or «Поиск ниш» scores.
- No imputed values: a country without a series shows «нет данных», never a neighbour's or EU value.
- No undocumented endpoints, no scraping, no paid APIs, no bypassing provider limits.
- National data never overrides Eurostat; it is not loaded for any country other than CH, GB, ME.

## Constraints (from the project spec)

- Official documented APIs only; provider usage policies respected.
- No server secrets in the client bundle or logs.
- Production deploys only via push to `main`; production data refresh via the existing «Refresh data» workflow.
- `null` is never 0.

## Approaches considered

1. **ETL into the snapshot pipeline (chosen).** New sources load like Eurostat families: observations → release → published snapshot → series_points / market_facts. Fast pages, quality and provenance tracked, works offline from providers. OpenStreetMap is the exception (see below).
2. Live API calls at page load. Always fresh, but slow, empty pages when a provider is down, no quality tracking. Rejected.

## Design

### Sources

| Data | Source (official API) | Coverage | Metric codes (series_points) |
|---|---|---|---|
| Forecasts | IMF DataMapper API (WEO): `NGDP_RPCH`, `PCPIPCH`, `LUR` | all 23 countries + EU | `fc.gdp_growth`, `fc.inflation`, `fc.unemployment` (dims `source=IMF`) |
| Forecasts, 2nd opinion | OECD SDMX API, Economic Outlook | OECD members among ours | same codes, dims `source=OECD` |
| Small business loan rate | ECB Data Portal API, dataset MIR: new loans to non-financial corporations up to €0.25 M, annualised agreed rate | euro-area countries + euro area | `fin.sme_loan_rate` (monthly) |
| Sentiment | Eurostat (EC Business & Consumer Surveys): ESI `ei_bssi_m_r2`, consumer confidence `ei_bsco_m`, sector confidence (industry / services / retail / construction) | EU + candidates covered by the survey | `sent.esi`, `sent.consumer`, `sent.sector` (dims `code=IND|SERV|RET|CONS`) |
| Regional income | Eurostat `nama_10r_2hhinc`, disposable income, PPS per inhabitant | NUTS 2 | `inc.disposable_pps` (NUTS 2 geos) |
| Local competitors | OpenStreetMap Overpass API (on demand, cached) | where OSM has the tags | cache table, not a snapshot metric |
| CH, GB gap-fill | OECD SDMX, Structural & Demographic Business Statistics — business demography | CH, GB | existing `bd.active`, `bd.births`, `bd.deaths`, `bd.s3` with dims `nationalSource=OECD` |
| ME gap-fill | Monstat PX-Web API (business register / demography tables) | ME | same `bd.*` metrics, `nationalSource=Monstat` |

World Bank: its forecasts (Global Economic Prospects) do not cover most of our EU countries, so it is not loaded. If the owner wants it later, it slots in as another `fc.*` source.

### Gap-fill rule

`publish` currently orders releases legacy-first, live-after (later overrides earlier). New order: legacy → national/OECD → Eurostat, so Eurostat wins wherever it has a value and national data only fills empty cells. National loaders request only CH, GB, ME. Every filled fact carries its source; the UI marks it «источник: OECD / Monstat, методика может отличаться от Eurostat».

### OpenStreetMap (on demand)

- User picks a NUTS 3 region (the list and population already exist) and the industry from context.
- NACE → OSM tag map for consumer-facing industries only (e.g. I56 → `amenity=restaurant|cafe|bar|fast_food|pub`, I55 → `tourism=hotel|hostel|guest_house`, S9602 → `shop=hairdresser|beauty`, Q86 → `amenity=clinic|dentist|doctors|pharmacy`, G4520 → `shop=car_repair`, R9313 → `leisure=fitness_centre`). Unmapped industries show «OpenStreetMap это не покрывает».
- Area: OSM boundary with `ref:nuts:3` when present, else the GISCO region polygon.
- Result: count, count per 1000 residents (Eurostat region population), comparison with other regions already counted in the same country.
- Cached in a new table for 7 days per (region, industry); a global daily cap on Overpass calls recorded in `provider_runs`; descriptive User-Agent without personal data; disabled by an env flag.
- Shown as «данные сообщества OpenStreetMap: полнота разная, это нижняя оценка».

### Page «Прогнозы» (route `/outlook`, group «Среда»)

1. Forecast table: country + compare countries + EU, GDP / inflation / unemployment, years current..+2, IMF and OECD side by side.
2. Loan rate: monthly line, chosen countries vs euro area; non-euro countries listed as «нет данных ЕЦБ».
3. Sentiment: ESI and consumer confidence lines (last 24 months); sector confidence for the industry's sector.
4. Regional income: NUTS 2 table/map for the chosen country, PPS per inhabitant, EU = 100 reference.
5. Competitors nearby: region picker → OSM count, per 1000 residents, list of already-counted regions.

### «Выводы»: new group «Экономика страны»

- **Прогноз экономики**: GDP growth forecast for next year vs EU forecast — good ≥ +0.5 p.p., bad ≤ −0.5 p.p.; text adds inflation and unemployment.
- **Кредиты для бизнеса**: country rate vs euro area — good ≤ −0.5 p.p., bad ≥ +0.5 p.p.; non-euro → na.
- **Настроение рынка**: ESI (100 = long-term average) — good > 102, bad < 98; text adds 3-month change and sector confidence.
- Region income appears on the Regions page as a column (from the NUTS 2 parent of each NUTS 3 region).
- None of these feed the market type or the risk rating.

### Freshness and quality

- New families join `DEFAULT_FAMILIES`; the «Refresh data» workflow picks them up.
- «Источники» page lists each new source with its release date; forecasts show their vintage («прогноз МВФ, октябрь 2026»).

## Left to the builder

- Exact SDMX keys (ECB MIR series key, OECD EO and SDBS dataflows) and Monstat table ids — verify against the live APIs; a source that cannot be confirmed is dropped and reported, not approximated.
- NACE ↔ ISIC mapping for OECD demography at section/division level; finer NACE stays empty for CH/GB.
- Tab label fit at 1440 px.

## Owner decisions recorded

- Option B (separate page + cards in «Выводы», scores unchanged) — owner.
- National services only for countries without data — owner.
- Forecasts from IMF/OECD; World Bank skipped for coverage — builder's call, owner may override.
- OSM by NUTS 3 region rather than free-text city — builder's call: population for per-1000 density exists only per region; free-text city search would need a geocoder with its own usage limits.
