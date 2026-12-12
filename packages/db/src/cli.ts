import { getPool } from './pool.ts';
import { migrate } from './migrate.ts';

type Cmd = (args: string[]) => Promise<void>;

const commands: Record<string, Cmd> = {
  async migrate() {
    const r = await migrate(getPool());
    console.log(r.applied.length ? `applied: ${r.applied.join(', ')}` : 'up to date');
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
