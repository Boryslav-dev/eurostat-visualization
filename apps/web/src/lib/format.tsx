import type { ReactNode } from 'react';
import { fmtEur, fmtNum, fmtPct, type Unit } from '@atlas/domain';
import type { MV } from '../api/types.ts';
import { toneOf } from './tone.ts';

export const UNIT_LABEL: Record<string, string> = {
  enterprises: 'предпр.',
  percent: '%',
  per_1000: 'на 1000 жит.',
  eur: '€',
  eur_per_person: '€/чел.',
  persons: 'чел.',
  index: 'индекс',
  eur_per_hour: '€/час',
  eur_per_month: '€/мес.',
  orders: 'заказов',
  eur_per_kwh: '€/кВт·ч',
  nights: 'ночёвок',
};

const REASON: Record<string, string> = {
  missing: 'нет данных у источника',
  suppressed: 'скрыто источником (конфиденциально)',
  zero_denominator: 'знаменатель равен нулю',
  incompatible_series: 'несопоставимые ряды',
  outlier: 'исключено как аномалия',
  break: 'разрыв ряда — рост не считается',
  quarantine: 'на карантине (проверка качества)',
  not_applicable: 'не применимо',
};
export const reasonText = (r: string | null | undefined) => (r ? (REASON[r] ?? r) : 'нет данных');

const FLAG: Record<string, string> = { p: 'предварительные', e: 'оценка', b: 'разрыв ряда', d: 'иное определение', c: 'конфиденциально', u: 'низкая надёжность', s: 'оценка Eurostat' };
export const flagsText = (f: string[]) => f.map((x) => FLAG[x] ?? x).join(', ');

/** Compact number for a unit: big euro values in млн/млрд. */
export function fmtValue(v: number | null | undefined, unit: Unit | string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  switch (unit) {
    case 'percent':
      return fmtPct(v, Math.abs(v) >= 100 ? 0 : 2);
    case 'eur':
    case 'eur_per_person':
    case 'eur_per_month':
      if (Math.abs(v) >= 1e9) return `${fmtNum(v / 1e9, 1)} млрд €`;
      if (Math.abs(v) >= 1e6) return `${fmtNum(v / 1e6, 1)} млн €`;
      return fmtEur(v, Math.abs(v) < 100 ? 2 : 0);
    case 'eur_per_hour':
      return fmtEur(v, 2);
    case 'nights':
      if (Math.abs(v) >= 1e9) return `${fmtNum(v / 1e9, 2)} млрд`;
      if (Math.abs(v) >= 1e6) return `${fmtNum(v / 1e6, 1)} млн`;
      return fmtNum(v, 0);
    case 'pp':
      return `${fmtNum(v, 1)} п. п.`;
    case 'eur_per_kwh':
      return `${fmtNum(v, 3)} €`;
    case 'per_1000':
    case 'index':
      // Small non-zero values must not round to "0,0" (that reads as a real zero).
      return fmtNum(v, v !== 0 && Math.abs(v) < 0.1 ? 3 : v !== 0 && Math.abs(v) < 1 ? 2 : 1);
    default:
      return fmtNum(v, 0);
  }
}

/** A value with its quality: flags as a superscript, null as a dotted "нет данных" with the reason. Never 0 for null. */
/** `metric` + optional `bench` (EU-27 value) turn on green/red toning; neutral range keeps the default ink. */
export function Value({ mv, digits, metric, bench, refLabel }: { mv: MV | undefined; digits?: number; metric?: string; bench?: number | null; refLabel?: string }) {
  if (!mv || mv.value === null) {
    const excluded = mv?.quality === 'excluded';
    return (
      <span className={`na${excluded ? ' excluded' : ''}`} title={reasonText(mv?.reason)}>
        {excluded ? 'искл.' : 'н/д'}
      </span>
    );
  }
  const text = digits !== undefined ? fmtNum(mv.value, digits) : fmtValue(mv.value, mv.unit);
  const src = mv.provenance ? `${mv.provenance.source}/${mv.provenance.dataset} · ${mv.provenance.metric}` : '';
  const t = toneOf(metric, mv.value, bench, refLabel);
  const tip = [t.why, `Период: ${mv.period}`, src && `Источник: ${src}`, mv.flags.length ? `Флаги: ${flagsText(mv.flags)}` : ''].filter(Boolean).join('\n');
  return (
    <span className={`v num${t.tone ? ` tone-${t.tone}` : ''}`} title={tip}>
      {t.tone && <span className="tone-mark" aria-label={t.tone === 'pos' ? 'лучше' : 'хуже'}>{t.dir === 'up' ? '▲' : '▼'}</span>}
      {text}
      {mv.flags.length > 0 && <span className="flagmark">{mv.flags.join('')}</span>}
    </span>
  );
}

/** Column header: name + unit on a second line; a unit already inside the name (", %") is moved, not repeated. */
export function colHeader(label: string, unit: string) {
  const u = UNIT_LABEL[unit] ?? '';
  const name = u ? label.replace(new RegExp(`,?\\s*${u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '') : label;
  return th(name, u);
}

/** Column header: name (underlined when the column has a hint) plus an optional unit line. */
export function th(name: ReactNode, unit?: ReactNode) {
  return (
    <>
      <span className="th-name">{name}</span>
      {unit ? <span className="unit">{unit}</span> : null}
    </>
  );
}

/** Plain number rendered through Value (н/д for null, optional toning). */
export function Num({ v, unit, metric, bench, refLabel, period = '' }: { v: number | null | undefined; unit: Unit | string; metric?: string; bench?: number | null; refLabel?: string; period?: string }) {
  const mv = { value: v ?? null, unit, quality: v == null ? 'missing' : 'published', flags: [], reason: v == null ? 'missing' : null, period, provenance: null } as unknown as MV;
  return <Value mv={mv} metric={metric} bench={bench} refLabel={refLabel} />;
}

/** Only http(s) links are rendered; anything else (javascript:, data:) yields no link. */
export const safeHref = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u.trim()) ? u.trim() : undefined);
