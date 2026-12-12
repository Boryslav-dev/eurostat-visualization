/**
 * Good/bad colouring for a value. Only metrics with an unambiguous direction are toned;
 * counts, money totals, density, population and costs stay neutral (more is not "better").
 *
 * - sign: dynamics, judged against zero with a neutral band (absolute, in the metric's units).
 * - ref:  levels, judged against a reference (EU-27) with a relative neutral band.
 */
export type Tone = 'pos' | 'neg' | null;

type Rule = { kind: 'sign'; band: number; invert?: boolean } | { kind: 'ref' | 'diff'; better: 'higher' | 'lower'; band: number };

const RULES: Record<string, Rule> = {
  netRate: { kind: 'sign', band: 0.5 },
  regYoY: { kind: 'sign', band: 2 },
  bkrYoY: { kind: 'sign', band: 2, invert: true },
  pressure: { kind: 'sign', band: 2, invert: true },
  tourYoY: { kind: 'sign', band: 1 },
  aicPcPps: { kind: 'ref', better: 'higher', band: 0.1 },
  gdpPcPps: { kind: 'ref', better: 'higher', band: 0.1 },
  realGrowth: { kind: 'sign', band: 1 },
  margin: { kind: 'ref', better: 'higher', band: 0.1 },
  birthRate: { kind: 'ref', better: 'higher', band: 0.1 },
  deathRate: { kind: 'ref', better: 'lower', band: 0.1 },
  s3: { kind: 'ref', better: 'higher', band: 0.05 },
  labourProductivity: { kind: 'ref', better: 'higher', band: 0.1 },
  digitalPct: { kind: 'ref', better: 'higher', band: 0.1 },
  businessBarrier: { kind: 'ref', better: 'lower', band: 0.1 },
  fcGdp: { kind: 'diff', better: 'higher', band: 0.5 },
};

/** Neutral band, shown in tooltips so the threshold is never hidden. */
/** Colour = good/bad; `dir` = direction of the value itself (▲ above zero / the reference, ▼ below). */
export function toneOf(metric: string | undefined, v: number | null | undefined, ref?: number | null, refLabel = 'ЕС-27'): { tone: Tone; dir: 'up' | 'down' | null; why: string } {
  const rule = metric ? RULES[metric] : undefined;
  if (!rule || v === null || v === undefined || !Number.isFinite(v)) return { tone: null, dir: null, why: '' };
  if (rule.kind === 'sign') {
    const up = rule.invert ? 'neg' : 'pos';
    const down = rule.invert ? 'pos' : 'neg';
    if (v > rule.band) return { tone: up, dir: 'up', why: rule.invert ? 'Рост — плохой знак' : 'Положительная динамика' };
    if (v < -rule.band) return { tone: down, dir: 'down', why: rule.invert ? 'Снижение — хороший знак' : 'Отрицательная динамика' };
    return { tone: null, dir: null, why: rule.band ? `В пределах нормы (±${rule.band})` : '' };
  }
  if (rule.kind === 'diff') {
    // Rates (e.g. growth): judged by the gap in percentage points, not by a ratio.
    if (ref === null || ref === undefined || !Number.isFinite(ref)) return { tone: null, dir: null, why: '' };
    const d = v - ref;
    const pp = Math.abs(d).toFixed(1).replace('.', ',');
    if (Math.abs(d) <= rule.band) return { tone: null, dir: null, why: `В пределах нормы: ±${String(rule.band).replace('.', ',')} п. п. от ${refLabel}` };
    const good = rule.better === 'higher' ? d > 0 : d < 0;
    return { tone: good ? 'pos' : 'neg', dir: d > 0 ? 'up' : 'down', why: `${d > 0 ? 'Выше' : 'Ниже'} ${refLabel} на ${pp} п. п. — ${good ? 'лучше' : 'хуже'}` };
  }
  if (ref === null || ref === undefined || !Number.isFinite(ref) || ref <= 0) return { tone: null, dir: null, why: '' };
  const diff = v / ref - 1;
  const pct = Math.round(Math.abs(diff) * 100);
  if (Math.abs(diff) <= rule.band) return { tone: null, dir: null, why: `В пределах нормы: ±${Math.round(rule.band * 100)}% от ${refLabel}` };
  const good = rule.better === 'higher' ? diff > 0 : diff < 0;
  return { tone: good ? 'pos' : 'neg', dir: diff > 0 ? 'up' : 'down', why: `${diff > 0 ? 'Выше' : 'Ниже'} ${refLabel} на ${pct}% — ${good ? 'лучше' : 'хуже'}` };
}

/** Median of the non-null values: a robust "typical" reference inside one list. */
export function median(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}
