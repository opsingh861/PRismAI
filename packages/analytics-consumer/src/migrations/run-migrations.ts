import { getEnv } from '@prismai/shared';
import { Client } from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const getPackageRoot = (): string => {
  const currentFile = fileURLToPath(import.meta.url);
  return resolve(dirname(currentFile), '..', '..');
};

const getMigrationFiles = async (migrationsDirectory: string): Promise<string[]> => {
  const entries = await readdir(migrationsDirectory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.sql')
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
};

export const runMigrations = async (): Promise<void> => {
  const env = getEnv();
  const packageRoot = getPackageRoot();
  const migrationsDirectory = join(packageRoot, 'migrations');
  const migrationFiles = await getMigrationFiles(migrationsDirectory);

  const client = new Client({
    connectionString: env.DATABASE_URL,
    ssl: env.TIMESCALE_SSL ? { rejectUnauthorized: false } : undefined
  });

  await client.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    for (const filename of migrationFiles) {
      const alreadyApplied = await client.query<{ filename: string }>(
        'SELECT filename FROM schema_migrations WHERE filename = $1',
        [filename]
      );

      if (alreadyApplied.rowCount !== 0) {
        continue;
      }

      const filePath = join(migrationsDirectory, filename);
      const sql = await readFile(filePath, 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        process.stdout.write(`Applied migration: ${filename}\n`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration failed (${filename}): ${(error as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
};

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runMigrations().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
