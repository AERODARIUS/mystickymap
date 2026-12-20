import { expect, it } from 'vitest';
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
