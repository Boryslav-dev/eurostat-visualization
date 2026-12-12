import { fmtEur, fmtNum, fmtPct, type Unit } from '@atlas/domain';
import type { MV } from '../api/types.ts';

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
    case 'per_1000':
    case 'index':
      return fmtNum(v, 1);
    default:
      return fmtNum(v, 0);
  }
}

/** A value with its quality: flags as a superscript, null as a dotted "нет данных" with the reason. Never 0 for null. */
export function Value({ mv, digits }: { mv: MV | undefined; digits?: number }) {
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
  const tip = [`Период: ${mv.period}`, src && `Источник: ${src}`, mv.flags.length ? `Флаги: ${flagsText(mv.flags)}` : ''].filter(Boolean).join('\n');
  return (
    <span className="v num" title={tip}>
      {text}
      {mv.flags.length > 0 && <span className="flagmark">{mv.flags.join('')}</span>}
    </span>
  );
}

/** Only http(s) links are rendered; anything else (javascript:, data:) yields no link. */
export const safeHref = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u.trim()) ? u.trim() : undefined);
