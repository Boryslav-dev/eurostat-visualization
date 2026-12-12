import { EU_AGGREGATE } from '@atlas/domain';
import { useCountryStart, useMeta } from '../api/hooks.ts';
import type { StartSide } from '../api/types.ts';
import { countryName, periodLabel, Section, States } from '../components/ui.tsx';
import { Num } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';

/** Curated: common company form and sole-trader form, official one-stop portal (URLs checked 2026-12). No fees or capital figures — they change and are not in open data. */
export const LEGAL: Record<string, { llc: string; sole: string; portal: string }> = {
  AT: { llc: 'GmbH', sole: 'Einzelunternehmen', portal: 'https://www.usp.gv.at/' },
  BE: { llc: 'SRL / BV', sole: 'entreprise individuelle / eenmanszaak', portal: 'https://economie.fgov.be/en/themes/enterprises/starting-business' },
  BG: { llc: 'ООД / ЕООД', sole: 'ЕТ (едноличен търговец)', portal: 'https://portal.registryagency.bg/' },
  GB: { llc: 'Private limited company (Ltd)', sole: 'sole trader', portal: 'https://www.gov.uk/limited-company-formation' },
  HU: { llc: 'Kft.', sole: 'egyéni vállalkozó', portal: 'https://www.magyarorszag.hu/' },
  DE: { llc: 'GmbH / UG (haftungsbeschränkt)', sole: 'Einzelunternehmen', portal: 'https://www.existenzgruender.de/' },
  DK: { llc: 'ApS', sole: 'enkeltmandsvirksomhed', portal: 'https://virk.dk/' },
  IE: { llc: 'LTD (private company limited by shares)', sole: 'sole trader', portal: 'https://cro.ie/' },
  ES: { llc: 'Sociedad Limitada (S.L.)', sole: 'autónomo', portal: 'https://www.ipyme.org/' },
  IT: { llc: 'S.r.l.', sole: 'ditta individuale', portal: 'https://www.impresainungiorno.gov.it/' },
  LT: { llc: 'UAB', sole: 'individuali veikla', portal: 'https://www.registrucentras.lt/' },
  NL: { llc: 'B.V.', sole: 'eenmanszaak', portal: 'https://www.kvk.nl/' },
  NO: { llc: 'AS', sole: 'enkeltpersonforetak', portal: 'https://www.altinn.no/' },
  PL: { llc: 'sp. z o.o.', sole: 'jednoosobowa działalność gospodarcza', portal: 'https://www.biznes.gov.pl/' },
  PT: { llc: 'Sociedade por quotas (Lda.)', sole: 'empresário em nome individual', portal: 'https://justica.gov.pt/Servicos/Empresa-na-hora' },
  RO: { llc: 'SRL', sole: 'PFA', portal: 'https://www.onrc.ro/' },
  SK: { llc: 's.r.o.', sole: 'živnosť', portal: 'https://www.slovensko.sk/' },
  FI: { llc: 'Oy', sole: 'toiminimi', portal: 'https://www.ytj.fi/' },
  FR: { llc: 'SARL / SAS', sole: 'entreprise individuelle (micro-entrepreneur)', portal: 'https://formalites.entreprises.gouv.fr/' },
  ME: { llc: 'd.o.o.', sole: 'preduzetnik', portal: 'http://www.crps.me/' },
  CZ: { llc: 's.r.o.', sole: 'živnost (OSVČ)', portal: 'https://or.justice.cz/' },
  CH: { llc: 'GmbH / Sàrl', sole: 'Einzelunternehmen', portal: 'https://www.easygov.swiss/' },
  SE: { llc: 'AB', sole: 'enskild firma', portal: 'https://verksamt.se/' },
  EE: { llc: 'OÜ', sole: 'FIE', portal: 'https://ariregister.rik.ee/' },
};
const NON_EU = new Set(['GB', 'NO', 'ME', 'CH']);
const YOUR_EUROPE = 'https://europa.eu/youreurope/business/running-business/start-ups/starting-business/index_en.htm';
const NO_MIN_WAGE = new Set(['AT', 'DK', 'FI', 'IT', 'SE', 'NO', 'CH']);

const host = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

export function LegalCard({ geo }: { geo: string }) {
  const { data: meta } = useMeta();
  const l = LEGAL[geo];
  if (!l) return <p className="faint">Для «{countryName(meta, geo)}» нет справки о регистрации — выберите страну.</p>;
  return (
    <dl className="kv">
      <dt>Компания с ограниченной ответственностью</dt>
      <dd>{l.llc}</dd>
      <dt>Индивидуальный предприниматель</dt>
      <dd>{l.sole}</dd>
      <dt>Официальный портал регистрации</dt>
      <dd><a href={l.portal} target="_blank" rel="noreferrer">{host(l.portal)}</a></dd>
      {!NON_EU.has(geo) && (
        <>
          <dt>Правила ЕС и пошаговые инструкции</dt>
          <dd><a href={YOUR_EUROPE} target="_blank" rel="noreferrer">Your Europe — открытие бизнеса</a></dd>
        </>
      )}
    </dl>
  );
}

type Key = 'birthRate' | 'deathRate' | 'netRate' | 's3' | 'density' | 'regYoY' | 'bkrYoY';
const ROWS: { key: Key; label: string; unit: string; metric?: string }[] = [
  { key: 'birthRate', label: 'Доля открытий', unit: 'percent', metric: 'birthRate' },
  { key: 'deathRate', label: 'Доля закрытий', unit: 'percent', metric: 'deathRate' },
  { key: 'netRate', label: 'Чистый баланс', unit: 'percent', metric: 'netRate' },
  { key: 's3', label: 'Выживаемость 3 года', unit: 'percent', metric: 's3' },
  { key: 'density', label: 'Предприятий на 1000 жителей', unit: 'per_1000' },
  { key: 'regYoY', label: 'Регистрации, г/г', unit: 'percent', metric: 'regYoY' },
  { key: 'bkrYoY', label: 'Банкротства, г/г', unit: 'percent', metric: 'bkrYoY' },
];

export function StartEnvTable({ c, eu, period, geo }: { c: StartSide; eu: StartSide; period: string; geo: string }) {
  const { data: meta } = useMeta();
  const minWage = c.minWage.value === null && NO_MIN_WAGE.has(geo) ? <span className="faint" title="Законодательного минимума нет — зарплаты задают коллективные договоры">нет законодательного минимума</span> : <Num v={c.minWage.value} unit="eur_per_month" period={c.minWage.period ?? ''} />;
  return (
    <table className="dt plain">
      <thead>
        <tr><th>Показатель</th><th className="r">{countryName(meta, geo)}</th><th className="r">ЕС-27</th><th className="r">Период</th></tr>
      </thead>
      <tbody>
        {ROWS.map((r) => {
          const pulse = r.key === 'regYoY' || r.key === 'bkrYoY';
          return (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td className="r"><Num v={c[r.key]} unit={r.unit} metric={r.metric} bench={pulse ? undefined : eu[r.key]} refLabel="ЕС-27" /></td>
              <td className="r"><Num v={eu[r.key]} unit={r.unit} /></td>
              <td className="r faint xs">{pulse ? (c.pulsePeriod ?? '—') : periodLabel(period)}</td>
            </tr>
          );
        })}
        <tr>
          <td>Электроэнергия для бизнеса, без НДС</td>
          <td className="r"><Num v={c.electricity.value} unit="eur_per_kwh" /></td>
          <td className="r"><Num v={eu.electricity.value} unit="eur_per_kwh" /></td>
          <td className="r faint xs">{c.electricity.period ?? '—'}</td>
        </tr>
        <tr>
          <td>Минимальная зарплата, в месяц</td>
          <td className="r">{minWage}</td>
          <td className="r faint">—</td>
          <td className="r faint xs">{c.minWage.period ?? '—'}</td>
        </tr>
        <tr>
          <td>Уровень потребительских цен (ЕС = 100)</td>
          <td className="r"><Num v={c.pli.value} unit="index" /></td>
          <td className="r"><Num v={eu.pli.value} unit="index" /></td>
          <td className="r faint xs">{c.pli.period ?? '—'}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function StartSections() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useCountryStart(scope);
  const geo = scope.geo === EU_AGGREGATE ? null : scope.geo;
  return (
    <div className="grid cols-2">
      <Section
        title={`Регистрация компании: ${countryName(meta, scope.geo)}`}
        sub="Основные формы бизнеса и официальный портал"
        foot="Сроки, госпошлины и минимальный капитал меняются и не публикуются в открытых данных в сопоставимом виде (World Bank Doing Business закрыт в 2021 г.) — уточняйте на официальном портале."
      >
        {geo ? <LegalCard geo={geo} /> : <p className="faint">Выберите страну в контексте слева.</p>}
      </Section>
      <Section title="Стартовая среда" sub="Вся рыночная экономика (B–S без госуправления), сравнение с ЕС-27" foot="Минимальная зарплата — earn_mw_cur; электроэнергия — nrg_pc_205, 20–499 МВт·ч в год; уровень цен — prc_ppp_ind; регистрации и банкротства — sts_rb_q, последний квартал к тому же кварталу год назад.">
        <States q={q}>{(d) => <StartEnvTable c={d.country} eu={d.eu} period={d.period} geo={d.geo} />}</States>
      </Section>
    </div>
  );
}
