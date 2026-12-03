/**
 * Idempotent Firestore migration: backfills `moderationState: 'visible'` on
 * existing notes that omitted `moderationState` so they match the public
 * `moderationState == 'visible'` discovery query.
 *
 * Usage:
 *   npx tsx scripts/migrations/002_add_notes_moderation_state.ts [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

async function run() {
  const dryRun = process.argv.includes('--dry-run');
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };

  const app = initializeApp({
    credential: applicationDefault(),
    projectId: config.projectId,
  });

  const db = config.firestoreDatabaseId
    ? getFirestore(app, config.firestoreDatabaseId)
    : getFirestore(app);

  const snapshot = await db.collection('notes').get();
  const docsToMigrate = snapshot.docs.filter((docSnap) => {
    const data = docSnap.data();
    return !Object.prototype.hasOwnProperty.call(data, 'moderationState');
  });

  console.log(
    `Scanned ${snapshot.size} notes. Found ${docsToMigrate.length} notes missing moderationState.`
  );

  if (dryRun || docsToMigrate.length === 0) {
    console.log(dryRun ? 'Dry-run complete. No documents modified.' : 'Nothing to migrate.');
    return;
  }

  const BATCH_LIMIT = 450;
  let updated = 0;

  for (let i = 0; i < docsToMigrate.length; i += BATCH_LIMIT) {
    const chunk = docsToMigrate.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const docSnap of chunk) {
      batch.update(docSnap.ref, { moderationState: 'visible' });
    }
    await batch.commit();
    updated += chunk.length;
    console.log(`Migrated ${updated}/${docsToMigrate.length} notes...`);
  }

  console.log(`Migration complete. Backfilled moderationState: 'visible' on ${updated} notes.`);
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
