# Business Atlas Europe — дизайн реализации

Дата: 2026-12-12. Источник требований: `docs/spec/Business_Atlas_PROJECT.md` (спецификация владельца) и legacy-снимок `legacy/Europe_Business_Demography_2021-2024.html`.

## Зачем

Инструмент для первичного отбора рыночных гипотез в Европе: сравнить страны, отрасли (NACE Rev. 2) и регионы NUTS 3 по официальной статистике, отобрать ниши индексом и проверить идею на спросе, конкурентах и финансовом сценарии. Сейчас есть монолитный HTML-атлас; нужен нормальный full-stack продукт с базой, API, повторяемым импортом и новым интерфейсом.

## Решения владельца (12.12.2026)

| Вопрос | Решение |
|---|---|
| Деплой | **Vercel** (не Docker/VPS) |
| Язык | **TypeScript** везде (Rust не нужен) |
| Авторизация | **Не нужна** |
| UI | Полностью новый, legacy-HTML не референс — только источник данных. Каркас **«BI»**: вкладки сверху (4 группы), фильтры слева |
| Git | Коммитить и пушить сразу в `main` |

## Подходы (рассмотрены)

1. **Всё на Vercel (выбран).** Статический React-фронт + одна Node-функция API + Neon Postgres из Vercel Marketplace; ingest — CLI, запускаемый из GitHub Actions/локально. Одна платформа, бесплатно, preview на каждый пуш. Минус: холодный старт, нет долгоживущего worker'а — ingest вынесен в CI.
2. Фронт на Vercel + Docker-бэкенд отдельно (Fly/Railway/VPS) — дословно по спецификации, но две платформы и платный хостинг.
3. Rust API на Vercel — бета-рантайм, формулы на двух языках, выигрыша нет (узкое место — БД).

## Архитектура

```
apps/web/            React 19 + Vite, TanStack Query, ECharts, Radix primitives, URL-state
apps/api/            Hono + @hono/zod-openapi (REST /api/v1, OpenAPI 3.1), Node-адаптер для Vercel
packages/domain/     константы (дословно из спеки), типы, формулы, индекс, правила качества — общие для web и api
packages/connectors/ JSON-stat декодер, Eurostat-клиент (retry/backoff/Retry-After), legacy HTML extractor, GISCO, CSV-парсеры (Trends/Ads/Maps)
packages/db/         SQL-миграции, pg-пул, репозитории, ingest/publish CLI
db/migrations/       *.sql (транзакционные), раннер с таблицей schema_migrations
fixtures/            малые детерминированные фикстуры (JSON-stat, legacy-фрагмент)
scripts/             build-vercel.mjs (Build Output API), smoke.mjs
infra/compose.yaml   локальный Postgres 17
```

**Vercel.** Сборка через Build Output API v3: `scripts/build-vercel.mjs` собирает `apps/web/dist` → `.vercel/output/static`, бандлит API esbuild'ом в одну функцию `.vercel/output/functions/api.func` (Node 22), маршрут `/api/(.*)` → функция, SPA-fallback на `index.html`. Это снимает проблему трассировки TS-пакетов монорепо. Postgres — Neon (pooled URL в `DATABASE_URL`). Docker используется только локально.

**Ingest.** `pnpm atlas <cmd>`: `migrate`, `import:legacy <path>`, `ingest:eurostat [--family …]`, `ingest:gisco`, `publish`, `status`. Advisory lock на scope, staging → проверки → транзакционная публикация снимка. GitHub Actions: CI (lint/typecheck/test с Postgres service/build) и `ingest.yml` (по расписанию + вручную, секрет `DATABASE_URL`).

## Данные

Нормализованная модель из спецификации §6: `sources, datasets, ingestion_runs, dataset_releases, geographies, geography_crosswalks, boundaries, classifications, classification_members, metrics, series, observations, published_snapshots, snapshot_releases, quality_issues, provider_runs`. Значения — `numeric`, периоды — `date` + `period_label` + `freq`. PK наблюдения `(series_id, period_start, release_id)`; повторный импорт того же файла не создаёт новых строк (release по checksum).

**Производный слой (моё решение).** При публикации снимка строится `market_facts(snapshot_id, geo, nace, period, …метрики…, flags)` — одна строка на страну×NACE×период со всеми производными метриками спеки §5 (netRate, density, relDensity, margin, s1/s3/s5, turnPc, avgTurn, realGrowth CAGR, …) плюс `region_facts` для NUTS 3. Формулы берутся из `packages/domain`, расчёт — в publish-шаге, поэтому API отвечает быстрыми выборками, а исходники и флаги остаются в `observations` для аудита. Индекс ниш считается на лету в API (пул ≤ 25 стран × ~130 NACE — дёшево), чтобы веса/пороги пользователя применялись сразу.

**Источники в MVP:**
- Legacy-снимок — весь JSON `script#dataset` по маппингу §8 (без исполнения JS), с provenance `legacy-atlas-3.0`.
- Eurostat live — JSON-stat ETL для `sbs_ovw_act` (GOR и др.), `bd_size`, `demo_pjan`, STS `sts_*_m/_a`, `bd_hgnace_r` + `demo_r_pjanaggr3`; отдельные релизы, не смешиваются с legacy без provenance.
- GISCO — NUTS 2024 (уровень 3, 1:20M) и страны, GeoJSON в `boundaries.jsonb`.
- Trends / Keyword Planner / Maps-список — пользовательские CSV-импорты; Places API / Similarweb API / Ads API / Trends alpha — адаптеры за флагами `*_ENABLED=false` + дневной лимит; статус в `/integrations`.
- BRIS — ссылка на портал + ручная запись проверки.

## Без авторизации: что это меняет (моё решение)

- Статистика полностью публичная, только чтение.
- «Локальная проверка» (исследования, ключевые слова, конкуренты, проверки реестров, заметки) хранится **в браузере** (IndexedDB/localStorage) с экспортом/импортом JSON. API даёт stateless-эндпоинты: валидация/предпросмотр CSV, нормализация, статусы интеграций. Так публичный деплой не принимает записи от анонимов.
- Импорт статистики — только CLI/CI, HTTP-эндпоинта записи нет.
- Платные провайдеры по умолчанию выключены; при включении — серверный дневной лимит и явное действие пользователя (`POST /provider-lookups`), без автозапросов.

## Интерфейс (утверждённый каркас B)

- Тёмная шапка: название, дата/ID снимка, CSV, «ссылка на вид».
- Вкладки в 4 группах: **Рынки** (Обзор, Сравнение, Поиск ниш, Регионы) · **Среда** (Спрос и динамика, Налоги и труд) · **Проект** (Экономика проекта, Локальная проверка) · **Данные** (Качество и источники).
- Левая колонка: блок **Контекст** (подсвечен; страна, NACE с поиском, период 2021…2024/2025/«ср. 2021–24», до 6 стран сравнения, ЕС-27) — одинаков на всех вкладках; ниже **Фильтры экрана** — свои для каждой вкладки. Сворачивается.
- Мобильный: вкладки → меню, фильтры → нижний лист.
- Всё состояние фильтров в URL; TanStack Query с `signal` отменяет устаревшие запросы; состояния loading/empty/error/stale; единицы в заголовках; клавиатурная сортировка таблиц и выбор на карте.
- Параметры сценария «Экономики» хранятся в localStorage и не сбрасываются при смене контекста.
- Стиль: светлый фон, тёмная шапка, синий акцент `#2f5bea`, рост `#0e9f8a`, падение `#d4493f`, табличные цифры.

## Цели / не-цели / анти-цели

- **Цели:** критерии приёмки спецификации §10 (2,87 / 10,26 / 11,84; 34 заказа / 2 000 € / 615,60 €; null ≠ 0; выживаемость >100 только в аудите; CAGR не через разрыв; идемпотентный импорт), рабочий деплой на Vercel.
- **Не-цели:** публичная регистрация, мультипользовательские workspace, PostGIS, долгоживущий worker.
- **Анти-цели:** подстановка отсутствующих данных, недокументированные эндпоинты, скрытые платные вызовы, серверные секреты в бандле/логах, «0» вместо пропуска.

## Что требует владельца

- `vercel login` (или `VERCEL_TOKEN`) и подключение Neon к проекту — без этого деплой не выполняется; всё остальное собирается и проверяется локально.
- Ключи Google/Similarweb — по желанию, по умолчанию выключены.

## Оставлено исполнителю

Точный набор колонок `market_facts`, разбиение компонентов, стили, выбор Radix-компонентов, формат JSON экспорта исследований.
