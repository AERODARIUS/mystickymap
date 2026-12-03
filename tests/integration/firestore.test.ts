import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Timestamp, deleteDoc, deleteField, doc, getDocFromServer, getDocsFromServer,
  serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';
import { expect, it } from 'vitest';
import { buildOwnerNotesQuery, buildPublicActiveNotesQuery } from '../../src/lib/notesQuery';
import { endpoints, projectId, useEmulators } from './emulators';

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
