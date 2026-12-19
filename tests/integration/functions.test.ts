import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { expect, it, vi } from 'vitest';
import { FIXED_SPATIAL_ZOOM, latLngToTile, tileToBounds } from '../../src/lib/spatialGrid';
import { appDatabase, useEmulators } from './emulators';

const { adminDb, client } = useEmulators();

it('validates logError and persists redacted logs with the signed-in UID', { timeout: 45_000 }, async () => {
  const user = { uid: 'log-owner', verified: true };
  const { functions } = await client(user);
  const call = httpsCallable(functions, 'logError');
  const logs = adminDb(appDatabase).collection('errorLogs');

  await expect(call({ message: 'Missing severity' })).rejects.toMatchObject({
    code: 'functions/invalid-argument',
  });
  expect((await logs.get()).empty).toBe(true);

  const result = await call({
    message: 'Test error',
    severity: 'error',
    metadata: { label: 'Visible', token: 'fixture-secret', nested: { content: 'Fixture body' } },
  });
  expect(result.data).toEqual({ success: true, persistence: 'stored' });
  const snapshot = await logs.get();
  expect(snapshot.size).toBe(1);
  expect(snapshot.docs[0].data()).toMatchObject({
    message: 'Test error',
    severity: 'error',
    userId: user.uid,
    metadata: { label: 'Visible', token: '[REDACTED]', nested: { content: '[REDACTED]' } },
  });
  const { createdAt, expiresAt } = snapshot.docs[0].data();
  expect(createdAt.toMillis()).toBeGreaterThan(0);
  expect(Math.abs(expiresAt.toMillis() - createdAt.toMillis() - 30 * 86400000)).toBeLessThan(30000);
});

it('logs onReportCreated for a report created in the app database', { timeout: 65_000 }, async () => {
  const { db } = await client(undefined, appDatabase);
  const reportId = `report-${randomUUID()}`;
  await setDoc(doc(db, 'reports', reportId), {
    noteId: 'note-1', reporterId: 'anonymous', reason: 'spam',
    status: 'pending', createdAt: serverTimestamp(),
  });
  await vi.waitFor(async () => {
    const log = await readFile(process.env.SPOTHEON_EMULATOR_LOG!, 'utf8');
    const reportLine = log.split(/\r?\n/).find((line) =>
      line.includes('New Moderation Report Received') && line.includes(reportId)) ?? '';
    expect(reportLine).toContain('note-1');
    expect(reportLine).toContain('spam');
  }, { timeout: 45_000, interval: 100 });
});

it('synchronizes spatialCells, pins, changes, and coarse clusters on note create, edit, move, hide, and delete', { timeout: 90_000 }, async () => {
  const author = { uid: 'spatial-author', verified: true };
  const { db } = await client(author, appDatabase);
  const admin = adminDb(appDatabase);
  const noteId = `spatial-${randomUUID()}`;

  const locA = { lat: -34.905, lng: -56.186 };
  const tileA = latLngToTile(locA, FIXED_SPATIAL_ZOOM);
  const eastBounds = tileToBounds(tileA.x + 1, tileA.y, FIXED_SPATIAL_ZOOM);
  const locB = {
    lat: (eastBounds.north + eastBounds.south) / 2,
    lng: (eastBounds.west + eastBounds.east) / 2,
  };
  const tileB = latLngToTile(locB, FIXED_SPATIAL_ZOOM);
  expect(tileA.cellKey).not.toBe(tileB.cellKey);

  // 1. Create public note in cell A
  await setDoc(doc(db, 'notes', noteId), {
    type: 'text',
    authorId: author.uid,
    authorName: 'Spatial Author',
    location: locA,
    content: 'First version at A',
    contentFormat: 'plain',
    privacy: 'public',
    moderationState: 'visible',
    expiresAt: null,
    createdAt: serverTimestamp(),
  });

  await vi.waitFor(async () => {
    const pin = await admin.doc(`spatialCells/${tileA.cellKey}/pins/${noteId}`).get();
    expect(pin.exists).toBe(true);
    expect(pin.data()?.excerpt).toBe('First version at A');
    const metaA = await admin.doc(`spatialCells/${tileA.cellKey}`).get();
    expect(metaA.data()?.activeCount).toBe(1);
    const z8Key = latLngToTile(locA, 8).cellKey;
    const coarse = await admin.doc(`spatialClusterCells/${z8Key}`).get();
    expect(coarse.data()?.count).toBe(1);
  }, { timeout: 45_000, interval: 150 });

  // 2. Edit note in place in cell A
  await updateDoc(doc(db, 'notes', noteId), {
    content: 'Edited version at A',
    updatedAt: serverTimestamp(),
  });
  await vi.waitFor(async () => {
    const pin = await admin.doc(`spatialCells/${tileA.cellKey}/pins/${noteId}`).get();
    expect(pin.data()?.excerpt).toBe('Edited version at A');
    const metaA = await admin.doc(`spatialCells/${tileA.cellKey}`).get();
    expect(metaA.data()?.revision).toBe(2);
    expect(metaA.data()?.activeCount).toBe(1);
  }, { timeout: 45_000, interval: 150 });

  // 3. Move note to cell B (admin update simulating coordinate adjustment)
  await admin.doc(`notes/${noteId}`).update({ location: locB });
  await vi.waitFor(async () => {
    const oldPin = await admin.doc(`spatialCells/${tileA.cellKey}/pins/${noteId}`).get();
    const newPin = await admin.doc(`spatialCells/${tileB.cellKey}/pins/${noteId}`).get();
    const metaA = await admin.doc(`spatialCells/${tileA.cellKey}`).get();
    const metaB = await admin.doc(`spatialCells/${tileB.cellKey}`).get();
    expect(oldPin.exists).toBe(false);
    expect(newPin.exists).toBe(true);
    expect(metaA.data()?.activeCount).toBe(0);
    expect(metaB.data()?.activeCount).toBe(1);
  }, { timeout: 45_000, interval: 150 });

  // 4. Hide via moderationState -> removed from cell B and coarse clusters
  await admin.doc(`notes/${noteId}`).update({ moderationState: 'removed' });
  await vi.waitFor(async () => {
    const newPin = await admin.doc(`spatialCells/${tileB.cellKey}/pins/${noteId}`).get();
    const metaB = await admin.doc(`spatialCells/${tileB.cellKey}`).get();
    expect(newPin.exists).toBe(false);
    expect(metaB.data()?.activeCount).toBe(0);
    const z8Key = latLngToTile(locB, 8).cellKey;
    const coarse = await admin.doc(`spatialClusterCells/${z8Key}`).get();
    expect(coarse.exists).toBe(false);
  }, { timeout: 45_000, interval: 150 });

  // 5. Restore to public visible then delete
  await admin.doc(`notes/${noteId}`).update({ moderationState: 'visible' });
  await vi.waitFor(async () => {
    expect((await admin.doc(`spatialCells/${tileB.cellKey}/pins/${noteId}`).get()).exists).toBe(true);
  }, { timeout: 45_000, interval: 150 });

  await deleteDoc(doc(db, 'notes', noteId));
  await vi.waitFor(async () => {
    const pin = await admin.doc(`spatialCells/${tileB.cellKey}/pins/${noteId}`).get();
    const metaB = await admin.doc(`spatialCells/${tileB.cellKey}`).get();
    expect(pin.exists).toBe(false);
    expect(metaB.data()?.activeCount).toBe(0);
  }, { timeout: 45_000, interval: 150 });
});
