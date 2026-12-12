import { getPool } from './pool.ts';
import { migrate } from './migrate.ts';
import { importLegacy } from './ingest/legacy-import.ts';
import { getActiveSnapshotId, publishSnapshot, rollbackSnapshot } from './publish/publish.ts';
import { ingestEurostat } from './ingest/eurostat-import.ts';
import { ALL_FAMILIES, DEFAULT_FAMILIES } from './ingest/eurostat-families.ts';
import { ingestGisco } from './ingest/gisco-import.ts';
import { EXTERNAL_KEYS, ingestExternal } from './ingest/external-import.ts';

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) return args[i + 1];
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  return eq?.split('=')[1];
}

type Cmd = (args: string[]) => Promise<void>;
const log = (msg: string) => console.log(`[atlas] ${msg}`);
const legacyPath = (args: string[]) => args[0] ?? process.env.ATLAS_SNAPSHOT_PATH ?? 'legacy/Europe_Business_Demography_2021-2024.html';

export const commands: Record<string, Cmd> = {
  async migrate() {
    const r = await migrate(getPool());
    log(r.applied.length ? `applied: ${r.applied.join(', ')}` : 'migrations up to date');
  },
  async 'import:legacy'(args) {
    const t = Date.now();
    const r = await importLegacy(getPool(), legacyPath(args));
    log(r.created ? `legacy imported: ${r.observations} observations, ${r.series} series, sha256 ${r.sha256.slice(0, 12)}… (${Date.now() - t} ms)` : `legacy snapshot ${r.sha256.slice(0, 12)}… already imported — nothing to do`);
  },
  async publish() {
    const t = Date.now();
    const r = await publishSnapshot(getPool(), { log });
    log(`published ${r.snapshotId}: ${r.facts} facts, ${r.regions} region facts, ${r.points} points, ${r.issues} quality issues (${Date.now() - t} ms)`);
  },
  async 'ingest:eurostat'(args) {
    const fam = flag(args, 'family');
    const families = !fam ? DEFAULT_FAMILIES : fam === 'all' ? ALL_FAMILIES : fam.split(',');
    const geos = flag(args, 'geo')?.split(',');
    log(`eurostat families: ${families.join(', ')}`);
    const res = await ingestEurostat(getPool(), families, { log, ...(geos ? { geos } : {}) });
    const failed = res.filter((r) => r.status === 'failed');
    log(`eurostat done: ${res.filter((r) => r.created).length} new releases, ${res.filter((r) => r.status === 'skipped').length} unchanged, ${failed.length} failed`);
    if (failed.length && failed.length === res.length) process.exitCode = 1;
  },
  async 'ingest:external'(args) {
    const src = flag(args, 'source');
    const keys = src ? src.split(',') : EXTERNAL_KEYS;
    log(`external sources: ${keys.join(', ')}`);
    const res = await ingestExternal(getPool(), keys, { log });
    if (res.every((r) => r.status === 'failed')) process.exitCode = 1;
  },
  async 'ingest:gisco'() {
    await ingestGisco(getPool(), { log });
  },
  async rollback() {
    log(`active snapshot restored: ${await rollbackSnapshot(getPool())}`);
  },
  async status() {
    const pool = getPool();
    log(`active snapshot: ${(await getActiveSnapshotId(pool)) ?? 'none'}`);
    const rel = await pool.query(
      `SELECT d.source_code, d.code, r.id, r.status, r.row_count, r.fetched_at::date AS fetched, r.provider_updated_at::date AS updated
       FROM dataset_releases r JOIN datasets d ON d.id = r.dataset_id ORDER BY d.source_code, d.code, r.id DESC`,
    );
    console.table(rel.rows);
    const runs = await pool.query(`SELECT id, kind, status, started_at, finished_at, error FROM ingestion_runs ORDER BY id DESC LIMIT 10`);
    console.table(runs.rows);
  },
  async bootstrap(args) {
    await commands.migrate!([]);
    await commands['import:legacy']!(args);
    if (commands['ingest:gisco']) await commands['ingest:gisco']!([]).catch((e) => log(`GISCO skipped: ${(e as Error).message}`));
    await commands.publish!([]);
  },
};

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const fn = cmd ? commands[cmd] : undefined;
  if (!fn) {
    console.error(`usage: pnpm atlas <${Object.keys(commands).join('|')}>`);
    process.exit(2);
  }
  try {
    await fn(args);
  } finally {
    await getPool().end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
