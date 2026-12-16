import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Timestamp, deleteDoc, deleteField, doc, getDocFromServer, getDocsFromServer,
  serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';
import { expect, it } from 'vitest';
import {
  buildOwnerNotesQuery,
  buildPublicActiveNotesQuery,
  buildSpatialCellChangesQuery,
  buildSpatialCellPinsQuery,
  buildSpatialClusterCellsByKeysQuery,
} from '../../src/lib/notesQuery';
import { endpoints, projectId, useEmulators } from './emulators';
import { COARSE_CLUSTER_ZOOMS, latLngToTile } from '../../functions/src/spatialGrid';

const { adminDb, client } = useEmulators();

const ownerUser = { uid: 'owner', verified: true };
const otherUser = { uid: 'other', verified: true };
const adminUser = { uid: 'moderator', verified: true };
const denied = { code: 'permission-denied' };
const day = 24 * 60 * 60 * 1000;

const note = {
  type: 'text',
  authorId: ownerUser.uid,
  authorName: 'Owner',
  location: { lat: -34.9, lng: -56.2 },
  content: '# Note',
  contentFormat: 'markdown',
  privacy: 'public',
  moderationState: 'visible',
};

it('applies the checked-in rules to both databases', async () => {
  const guest = await client();
  const unknown = 'unexpected-collection';
  await adminDb().doc(`${unknown}/example`).set({ fixture: true });
  await expect(getDocFromServer(doc(guest.db, unknown, 'example'))).rejects.toMatchObject(denied);
  expect((await getDocFromServer(doc(guest.db, 'test', 'connection'))).exists()).toBe(false);

  const rules = await initializeTestEnvironment({ projectId, firestore: endpoints.firestore });
  try {
    const db = rules.unauthenticatedContext().firestore();
    await expect(setDoc(doc(db, unknown, 'example'), { fixture: true })).rejects.toMatchObject(denied);
  } finally {
    await rules.cleanup();
  }
});

it('requires a verified owner to create and update notes', async () => {
  const owner = await client(ownerUser);
  const other = await client(otherUser);
  const guest = await client();
  const unverified = await client({ uid: 'unverified', verified: false });
  const create = (db: typeof owner.db, id: string, updates = {}) =>
    setDoc(doc(db, 'notes', id), { ...note, createdAt: serverTimestamp(), ...updates });

  expect(owner.auth.currentUser).toMatchObject({ uid: ownerUser.uid, emailVerified: true });
  expect(unverified.auth.currentUser?.emailVerified).toBe(false);
  await expect(create(guest.db, 'guest')).rejects.toMatchObject(denied);
  await expect(create(unverified.db, 'unverified', { authorId: 'unverified' })).rejects.toMatchObject(denied);
  await expect(create(other.db, 'wrong-author')).rejects.toMatchObject(denied);
  await create(owner.db, 'valid', { group: 'Events', expiresAt: null });

  const reference = doc(owner.db, 'notes', 'valid');
  await expect(updateDoc(doc(other.db, 'notes', 'valid'), {
    content: 'Other edit', updatedAt: serverTimestamp(),
  })).rejects.toMatchObject(denied);
  await updateDoc(reference, { content: 'Owner edit', group: deleteField(), updatedAt: serverTimestamp() });
  const saved = (await getDocFromServer(reference)).data();
  expect(saved).toMatchObject({ content: 'Owner edit', authorId: ownerUser.uid, expiresAt: null });
  expect(saved).not.toHaveProperty('group');
  await expect(updateDoc(reference, { location: { lat: 0, lng: 0 } })).rejects.toMatchObject(denied);
  await expect(updateDoc(reference, {
    moderationState: 'removed', updatedAt: serverTimestamp(),
  })).rejects.toMatchObject(denied);
});

it('keeps area totals stable across creation, edit, move, expiry and deletion', { timeout: 90_000 }, async () => {
  const owner = await client(ownerUser);
  const id = 'area-lifecycle';
  const ref = doc(owner.db, 'notes', id);
  const db = adminDb();
  const sync = async (timeout = 15_000) => {
    const source = await db.doc('notes/' + id).get();
    const data = source.data();
    const active = data?.privacy === 'public' && (!data.expiresAt || data.expiresAt.toMillis() > Date.now());
    await expect.poll(async () => {
      const ledger = (await db.doc('spatialNoteIndex/' + id).get()).data();
      return active ? ledger?.sourceVersion?.isEqual(source.updateTime) : ledger?.active === false;
    }, { timeout }).toBe(true);
  };
  const destination = { lat: 44, lng: 110 };
  const summaries = (location: typeof destination) => Promise.all(COARSE_CLUSTER_ZOOMS.map(
    async z => (await db.doc('spatialClusterCells/' + latLngToTile(location, z).cellKey).get()).data()
  ));
  await setDoc(ref, { ...note, group: 'Events', createdAt: serverTimestamp() });
  // The first event may need to start the Functions worker on a cold emulator.
  // Keep the normal deadline for every subsequent ledger update.
  await sync(60_000);
  await updateDoc(ref, { content: 'Edited', group: 'Places', updatedAt: serverTimestamp() });
  await sync();
  for (const area of await summaries(note.location)) {
    expect(area?.count).toBe(1);
    expect(area?.buckets).toHaveLength(1);
    expect(area?.buckets[0].facet).toContain('Places');
  }
  expect((await getDocFromServer(ref)).data()?.content).toBe('Edited');
  await updateDoc(ref, { location: destination, updatedAt: serverTimestamp() });
  await sync();
  expect((await summaries(note.location)).every(x => !x)).toBe(true);
  expect((await summaries(destination)).every(x => x?.count === 1)).toBe(true);
  await updateDoc(ref, { privacy: 'private', updatedAt: serverTimestamp() });
  await sync();
  expect((await summaries(destination)).every(x => !x)).toBe(true);
  await updateDoc(ref, { privacy: 'public', expiresAt: Timestamp.fromMillis(Date.now() + day), updatedAt: serverTimestamp() });
  await sync();
  await db.doc('notes/' + id).update({ expiresAt: new Date(Date.now() - day) });
  await sync();
  expect((await summaries(destination)).every(x => !x)).toBe(true);
  await db.doc('notes/' + id).update({ expiresAt: null });
  await sync();
  await deleteDoc(ref);
  await sync();
  expect((await summaries(destination)).every(x => !x)).toBe(true);
}, 60000);

it('enforces note content limits, group shape, and expiration on writes', async () => {
  const owner = await client(ownerUser);
  const create = (id: string, updates: Record<string, unknown>) =>
    setDoc(doc(owner.db, 'notes', id), { ...note, createdAt: serverTimestamp(), ...updates });
  const past = Timestamp.fromMillis(Date.now() - day);

  await create('boundary', { content: 'a'.repeat(4_000), group: 'g'.repeat(60) });
  for (const [id, input] of [
    ['invalid id', {}],
    ['long-content', { content: 'a'.repeat(4_001) }],
    ['invalid-format', { contentFormat: 'html' }],
    ['long-group', { group: 'g'.repeat(61) }],
    ['untrimmed-group', { group: ' Events' }],
    ['extra-field', { extra: true }],
    ['already-expired', { expiresAt: past }],
  ] as const) {
    await expect(create(id, input)).rejects.toMatchObject(denied);
  }
  await expect(updateDoc(doc(owner.db, 'notes', 'boundary'), {
    expiresAt: past, updatedAt: serverTimestamp(),
  })).rejects.toMatchObject(denied);
});

it('enforces visibility on direct reads and executes the existing owner query', async () => {
  const guest = await client();
  const owner = await client(ownerUser);
  const moderator = await client(adminUser);
  await adminDb().doc(`admins/${adminUser.uid}`).set({});
  const now = Date.now();
  const fixtures = {
    public: { privacy: 'public', expiresAt: null },
    legacy: { privacy: 'public' },
    unlisted: { privacy: 'unlisted', expiresAt: null },
    private: { privacy: 'private', expiresAt: null },
    expired: { privacy: 'public', expiresAt: new Date(now - day) },
    removed: { privacy: 'public', moderationState: 'removed', expiresAt: null },
    future: { privacy: 'public', expiresAt: new Date(now + day) },
    other: { privacy: 'public', authorId: otherUser.uid, expiresAt: null },
  };
  await Promise.all(Object.entries(fixtures).map(([id, fields], index) =>
    adminDb().doc(`notes/${id}`).set({ ...note, ...fields, createdAt: new Date(now + index) })));

  for (const id of ['public', 'legacy', 'unlisted', 'future']) {
    expect((await getDocFromServer(doc(guest.db, 'notes', id))).exists()).toBe(true);
  }
  for (const id of ['private', 'expired', 'removed']) {
    await expect(getDocFromServer(doc(guest.db, 'notes', id))).rejects.toMatchObject(denied);
    expect((await getDocFromServer(doc(owner.db, 'notes', id))).exists()).toBe(true);
    expect((await getDocFromServer(doc(moderator.db, 'notes', id))).exists()).toBe(true);
  }
  const snapshot = await getDocsFromServer(buildOwnerNotesQuery(owner.db, ownerUser.uid));
  expect(snapshot.docs.map(({ id }) => id)).toEqual([
    'future', 'removed', 'expired', 'private', 'unlisted', 'legacy', 'public',
  ]);
  await expect(getDocsFromServer(buildOwnerNotesQuery(owner.db, otherUser.uid))).rejects.toMatchObject(denied);
});

it('allows guests to run the public active notes query while excluding moderated, private, unlisted, and expired notes', async () => {
  const guest = await client();
  const now = Date.now();
  const fixtures = {
    public: { privacy: 'public', moderationState: 'visible', expiresAt: null },
    future: { privacy: 'public', moderationState: 'visible', expiresAt: new Date(now + day) },
    expired: { privacy: 'public', moderationState: 'visible', expiresAt: new Date(now - day) },
    removed: { privacy: 'public', moderationState: 'removed', expiresAt: null },
    pending: { privacy: 'public', moderationState: 'pending_review', expiresAt: null },
    unlisted: { privacy: 'unlisted', moderationState: 'visible', expiresAt: null },
    private: { privacy: 'private', moderationState: 'visible', expiresAt: null },
  };
  await Promise.all(Object.entries(fixtures).map(([id, fields], index) =>
    adminDb().doc(`notes/${id}`).set({ ...note, ...fields, createdAt: new Date(now + index) })));

  const snapshot = await getDocsFromServer(buildPublicActiveNotesQuery(guest.db));
  expect(snapshot.docs.map(({ id }) => id)).toEqual(['future', 'public']);
  await adminDb().doc('notes/distant').set({
    ...note, ...fixtures.public, createdAt: new Date(now), location: { lat: 44, lng: 10 },
  });
  const { lat, lng } = note.location;
  const local = await getDocsFromServer(buildPublicActiveNotesQuery(guest.db, undefined, {
    north: lat + 0.01, south: lat - 0.01, west: lng - 0.01, east: lng + 0.01,
  }));
  expect(local.docs.map(({ id }) => id).sort()).toEqual(['future', 'public']);
  await expect(getDocsFromServer(buildPublicActiveNotesQuery(guest.db, now - 60_000))).rejects.toMatchObject(denied);
});

it('enforces parent visibility and schema when reading and writing comments', async () => {
  const owner = await client(ownerUser);
  const other = await client(otherUser);
  const guest = await client();
  const now = Date.now();
  await adminDb().doc('notes/live').set({ ...note, createdAt: new Date(now), expiresAt: null });
  await adminDb().doc('notes/expired').set({ ...note, createdAt: new Date(now), expiresAt: new Date(now - day) });
  const data = (noteId: string, updates = {}) => ({
    noteId,
    authorId: otherUser.uid,
    authorName: 'Commenter',
    content: 'a'.repeat(1_500),
    contentFormat: 'plain',
    createdAt: serverTimestamp(),
    ...updates,
  });
  const comment = doc(other.db, 'notes', 'live', 'comments', 'valid');
  await setDoc(comment, data('live'));
  expect((await getDocFromServer(doc(guest.db, 'notes', 'live', 'comments', 'valid'))).exists()).toBe(true);
  await expect(setDoc(doc(other.db, 'notes', 'expired', 'comments', 'invalid'), data('expired')))
    .rejects.toMatchObject(denied);
  await adminDb().doc('notes/live').update({ expiresAt: new Date(now - day) });
  await expect(getDocFromServer(doc(guest.db, 'notes', 'live', 'comments', 'valid'))).rejects.toMatchObject(denied);
  await adminDb().doc('notes/live').update({ expiresAt: null });

  for (const input of [
    { noteId: 'different-note' }, { content: '' }, { content: 'a'.repeat(1_501) },
    { contentFormat: 'html' }, { extra: true },
  ]) {
    await expect(setDoc(doc(other.db, 'notes', 'live', 'comments', 'invalid'), data('live', input)))
      .rejects.toMatchObject(denied);
  }
  await deleteDoc(doc(owner.db, 'notes', 'live', 'comments', 'valid'));
  expect((await getDocFromServer(comment)).exists()).toBe(false);
});

it('allows report creation and limits report review to admins', async () => {
  const other = await client(otherUser);
  const owner = await client(ownerUser);
  const moderator = await client(adminUser);
  await adminDb().doc(`admins/${adminUser.uid}`).set({});
  const report = doc(other.db, 'reports', 'report-1');

  await setDoc(report, {
    noteId: 'note-1', reporterId: otherUser.uid, reason: 'spam',
    createdAt: serverTimestamp(), status: 'pending',
  });
  expect((await getDocFromServer(report)).data()?.status).toBe('pending');
  await expect(getDocFromServer(doc(owner.db, 'reports', 'report-1'))).rejects.toMatchObject(denied);
  await expect(updateDoc(report, { status: 'resolved' })).rejects.toMatchObject(denied);
  await updateDoc(doc(moderator.db, 'reports', 'report-1'), { status: 'resolved' });
  expect((await getDocFromServer(report)).data()?.status).toBe('resolved');
});

it('enforces read-only access on spatial caches, excludes expired spatial pins, and blocks spatialNoteIndex', async () => {
  const guest = await client();
  const owner = await client(ownerUser);
  const now = Date.now();
  const cellKey = 'z15_11268_19773';
  const coarseKey = 'z8_88_154';

  await adminDb().doc(`spatialCells/${cellKey}`).set({
    cellKey,
    z: 15,
    x: 11268,
    y: 19773,
    revision: 2,
    minChangeSeq: 1,
    activeCount: 1,
    updatedAt: new Date(now),
  });
  await adminDb().doc(`spatialCells/${cellKey}/pins/active-pin`).set({
    noteId: 'active-pin',
    cellKey,
    location: { lat: -34.905, lng: -56.186 },
    authorId: ownerUser.uid,
    authorName: 'Owner',
    type: 'text',
    excerpt: 'Active pin',
    contentTruncated: false,
    privacy: 'public',
    moderationState: 'visible',
    createdAt: new Date(now),
    expiresAt: null,
    revision: 1,
  });
  await adminDb().doc(`spatialCells/${cellKey}/pins/expired-pin`).set({
    noteId: 'expired-pin',
    cellKey,
    location: { lat: -34.905, lng: -56.186 },
    authorId: ownerUser.uid,
    authorName: 'Owner',
    type: 'text',
    excerpt: 'Expired pin',
    contentTruncated: false,
    privacy: 'public',
    moderationState: 'visible',
    createdAt: new Date(now),
    expiresAt: new Date(now - day),
    revision: 2,
  });
  await adminDb().doc(`spatialCells/${cellKey}/changes/000000000001`).set({
    seq: 1,
    noteId: 'active-pin',
    op: 'upsert',
    changedAt: new Date(now),
  });
  await adminDb().doc(`spatialClusterCells/${coarseKey}`).set({
    cellKey: coarseKey,
    z: 8,
    x: 88,
    y: 154,
    count: 1,
    centroid: { lat: -34.905, lng: -56.186 },
    bounds: { north: -34.3, south: -35.3, east: -55.5, west: -56.9 },
  });
  await adminDb().doc('spatialNoteIndex/active-pin').set({
    active: true,
    cellKey,
  });

  // Public guests can read spatial meta, active pins, changes, and cluster cells
  expect((await getDocFromServer(doc(guest.db, 'spatialCells', cellKey))).data()?.activeCount).toBe(1);
  // Use the same future clock-skew buffer as a live client for the allowed query.
  const pinsSnap = await getDocsFromServer(buildSpatialCellPinsQuery(guest.db, cellKey));
  expect(pinsSnap.docs.map((d) => d.id)).toEqual(['active-pin']);
  expect((await getDocsFromServer(buildSpatialCellChangesQuery(guest.db, cellKey, 0))).size).toBe(1);
  expect((await getDocsFromServer(buildSpatialClusterCellsByKeysQuery(guest.db, [coarseKey]))).size).toBe(1);

  // Expired spatial pin is denied on direct get and backdated query
  await expect(getDocFromServer(doc(guest.db, 'spatialCells', cellKey, 'pins', 'expired-pin')))
    .rejects.toMatchObject(denied);
  await expect(
    getDocsFromServer(buildSpatialCellPinsQuery(guest.db, cellKey, { now: now - day - 60_000 }))
  ).rejects.toMatchObject(denied);

  // Internal spatialNoteIndex is strictly denied to all clients
  await expect(getDocFromServer(doc(guest.db, 'spatialNoteIndex', 'active-pin'))).rejects.toMatchObject(denied);
  await expect(getDocFromServer(doc(owner.db, 'spatialNoteIndex', 'active-pin'))).rejects.toMatchObject(denied);

  // All client writes to spatial collections are denied
  await expect(setDoc(doc(owner.db, 'spatialCells', 'z15_1_1'), { revision: 1 })).rejects.toMatchObject(denied);
  await expect(setDoc(doc(owner.db, 'spatialCells', cellKey, 'pins', 'hack'), { noteId: 'hack' }))
    .rejects.toMatchObject(denied);
  await expect(setDoc(doc(owner.db, 'spatialCells', cellKey, 'changes', '000000000099'), { seq: 99 }))
    .rejects.toMatchObject(denied);
  await expect(setDoc(doc(owner.db, 'spatialClusterCells', 'z8_1_1'), { count: 1 })).rejects.toMatchObject(denied);
  await expect(setDoc(doc(owner.db, 'spatialNoteIndex', 'hack'), { active: true })).rejects.toMatchObject(denied);
});
