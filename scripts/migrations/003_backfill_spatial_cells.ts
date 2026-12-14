/**
 * Resumable, idempotent Firestore migration: backfills `spatialCells`, `pins`,
 * `changes`, `spatialClusterCells`, and `spatialNoteIndex` from canonical `notes`,
 * and reconciles stale spatial entries whose source notes were deleted/hidden/expired.
 *
 * Defaults to DRY-RUN (zero Firestore writes). Pass `--execute` to apply writes.
 *
 * Usage:
 *   npm run migrate:spatial-cells
 *   npm run migrate:spatial-cells -- --execute [--cursor=<docId>] [--checkpoint-file=.spatial-migration-checkpoint.json] [--batch-size=250]
 */
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  backfillSpatialCells,
  parseMigrationArgs,
  validateMigrationDatabaseTarget,
  type SpatialMigrationConfig,
} from './spatialBackfillLib';

async function run() {
  const cliOptions = parseMigrationArgs(process.argv.slice(2));
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as SpatialMigrationConfig;

  const databaseId = validateMigrationDatabaseTarget(config, cliOptions.database);

  const app = initializeApp({
    credential: applicationDefault(),
    projectId: config.projectId,
  });

  const db = getFirestore(app, databaseId);
  console.log(
    `[migrate:spatial-cells] Project="${config.projectId}" Database="${databaseId}" Mode=${
      cliOptions.dryRun ? 'DRY-RUN' : 'EXECUTE'
    } BatchSize=${cliOptions.batchSize}`
  );

  const report = await backfillSpatialCells(db, {
    databaseId,
    dryRun: cliOptions.dryRun,
    cursor: cliOptions.cursor,
    checkpointFile: cliOptions.checkpointFile,
    batchSize: cliOptions.batchSize,
  });

  console.log(JSON.stringify(report, null, 2));
}

run().catch((err) => {
  console.error('[migrate:spatial-cells] Migration failed:', err);
  process.exit(1);
});
