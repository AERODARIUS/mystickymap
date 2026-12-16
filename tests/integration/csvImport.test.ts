import { expect, it } from 'vitest';
import { csvFirestore, type Operation } from '../../src/lib/csvFirestore';
import { appDatabase, endpoints, projectId, useEmulators } from './emulators';

const { adminDb, client } = useEmulators();

it('checks grouped ranges and enforces atomic creates, conditional updates and verification', async () => {
  let { auth } = await client({ uid: 'csvAdmin', verified: true });
  await adminDb().doc('admins/csvAdmin').set({ enabled: true });
  const store = csvFirestore({
    origin: 'http://' + endpoints.firestore.host + ':' + endpoints.firestore.port,
    database: 'projects/' + projectId + '/databases/' + appDatabase,
  }, async () => ({ Authorization: 'Bearer ' + await auth.currentUser!.getIdToken() }));
  const rows: Operation[] = Array.from({ length: 100 }, (_, i) => ({
    id: 'csv_' + i, rowIndex: i + 1, clearGroup: false,
    fields: {
      type: 'text', authorId: 'csvAdmin', authorName: 'Test', content: '**hello**',
      contentFormat: 'markdown', group: 'Events', location: { lat: -34.0000004 + i / 100, lng: -56 },
      privacy: 'private', expiresAt: null, moderationState: 'visible',
    },
  }));
  for (const size of [20, 30, 50]) {
    const start = performance.now();
    await store.commit(rows.splice(0, size));
    console.info({ size, ms: performance.now() - start });
  }
  const keys = Array.from({ length: 10 }, (_, i) => 'csv_' + i);
  expect(await store.lookup('ids', keys.map(k => k + '_absent'))).toEqual([]);
  expect(await store.lookup('latitudes', ['1.000000', '2.000000'])).toEqual([]);
  const found = await store.lookup('ids', keys);
  expect(found).toHaveLength(10);
  expect(await store.lookup('latitudes', keys.map((_, i) => (-34 + i / 100).toFixed(6)))).toHaveLength(10);
  const { id, version } = found[0];
  const update = { id, version, rowIndex: 1, clearGroup: true, fields: { content: 'new' } };
  await store.commit([update]);
  const [saved] = await store.lookup('ids', [id]);
  expect(saved.values).toMatchObject({ content: 'new', authorId: 'csvAdmin' });
  expect(saved.values).not.toHaveProperty('group');
  await expect(store.commit([update])).rejects.toThrow();
  const create = { ...update, version: undefined, fields: { ...saved.values, content: 'no' } };
  await expect(store.commit([create])).rejects.toThrow();
  expect((await store.lookup('ids', [id]))[0].values.content).toBe('new');
  const unverified = await client({ uid: 'csvUnverified', verified: false });
  await adminDb().doc('admins/csvUnverified').set({});
  auth = unverified.auth;
  await expect(store.commit([{ ...update, version: saved.version }])).rejects.toThrow('permission-denied');
}, 60000);
