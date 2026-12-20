import { expect, it } from 'vitest';
import { LogWriteBudget } from '../../functions/src/errorLogging';
import { syncNoteSpatialProjection } from '../../functions/src/spatial';
import { claimMaintenance, sweepAreas } from '../../functions/src/maintenance';
import { createRequire } from 'node:module';
import { projectId, appDatabase, useEmulators } from './emulators';

useEmulators();
// Field transforms and references must belong to the same Admin SDK version.
const { Firestore } = createRequire(new URL('../../functions/package.json', import.meta.url))(
  'firebase-admin/firestore'
) as typeof import('firebase-admin/firestore');

it('excludes concurrent maintainers and fences interrupted workers after timeout', async ({ onTestFinished }) => {
  const db = new Firestore({ projectId, databaseId: appDatabase });
  onTestFinished(() => db.terminate());
  const ref = db.doc('spatialMaintenance/leaseTest');
  const owners = await Promise.all([claimMaintenance(ref, 100), claimMaintenance(ref, 100)]);
  expect(owners.filter(Boolean)).toHaveLength(1);
  const first = owners.find(Boolean)!;
  await first.save({ cursor: 'saved' });
  expect(await claimMaintenance(ref, 600099)).toBeNull();
  const next = await claimMaintenance(ref, 600101);
  expect(next?.state?.cursor).toBe('saved');
  await expect(first.release()).rejects.toBeDefined();
  await next!.release();
  expect((await ref.get()).data()?.lockUntilMs).toBe(0);
});

it('enforces the shared ledger across independent transactional clients', async ({ onTestFinished }) => {
  const db = new Firestore({ projectId, databaseId: appDatabase });
  onTestFinished(() => db.terminate());
  const minute = Math.floor(Date.now() / 60000);
  const ledger = db.doc('errorLogRateLimits/global');
  await ledger.set({ windowMinute: minute, count: 33 });
  const workers = [new LogWriteBudget(), new LogWriteBudget()];
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    workers[i % 2].acquire(db, false, minute * 60000)));
  expect(results.filter(Boolean)).toHaveLength(7);
  expect((await ledger.get()).data()?.count).toBe(40);
}, 30000);

it('replays concurrent and delayed syncs against the latest canonical note', async ({ onTestFinished }) => {
  // The default emulator DB has no automatic note trigger. Exercise its transaction directly.
  const db = new Firestore({ projectId });
  onTestFinished(() => db.terminate());
  const note = db.doc('notes/replay');
  const index = db.doc('spatialNoteIndex/replay');
  const sync = () => syncNoteSpatialProjection(db, note.id);
  await note.set({ location: { lat: -34, lng: -56 }, privacy: 'public', createdAt: new Date(), content: 'initial' });
  await Promise.all([sync(), sync()]);
  const cell = db.doc('spatialCells/' + (await index.get()).data()!.cellKey);
  expect((await cell.get()).data()).toMatchObject({ revision: 1, activeCount: 1 });
  await note.update({ content: 'edited' });
  await note.update({ privacy: 'private' });
  await Promise.all([sync(), sync()]);
  expect((await cell.collection('pins').doc(note.id).get()).exists).toBe(false);
  expect((await cell.get()).data()).toMatchObject({ revision: 2, activeCount: 0 });
  await note.update({ privacy: 'public', expiresAt: new Date(Date.now() - 10000) });
  await sync();
  expect((await index.get()).data()?.active).toBe(false);
}, 30000);

it('serializes writes to a shared aggregate and waits for workers before releasing on failure', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: String(i), area: String(i % 8) }));
  const active = new Set<number>();
  let peak = 0;
  const sync = async (id: string) => {
    const area = Number(id) % 8;
    expect(active.has(area)).toBe(false);
    active.add(area);
    peak = Math.max(peak, active.size);
    await Promise.resolve();
    active.delete(area);
    if (id === '8') throw new Error('interrupted');
  };
  await expect(sweepAreas(rows, sync)).rejects.toThrow('interrupted');
  expect(active.size).toBe(0);
  expect(peak).toBe(4);
});
