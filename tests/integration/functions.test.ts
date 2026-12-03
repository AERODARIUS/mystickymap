import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { expect, it, vi } from 'vitest';
import { defaultDatabase, useEmulators } from './emulators';

const { adminDb, client } = useEmulators();

it('validates logError and persists redacted logs with the signed-in UID', { timeout: 45_000 }, async () => {
  const user = { uid: 'log-owner', verified: true };
  const { functions } = await client(user);
  const call = httpsCallable(functions, 'logError');
  const logs = adminDb(defaultDatabase).collection('errorLogs');

  await expect(call({ message: 'Missing severity' })).rejects.toMatchObject({
    code: 'functions/invalid-argument',
  });
  expect((await logs.get()).empty).toBe(true);

  const result = await call({
    message: 'Test error',
    severity: 'error',
    metadata: { label: 'Visible', token: 'fixture-secret', nested: { content: 'Fixture body' } },
  });
  expect(result.data).toEqual({ success: true });
  const snapshot = await logs.get();
  expect(snapshot.size).toBe(1);
  expect(snapshot.docs[0].data()).toMatchObject({
    message: 'Test error',
    severity: 'error',
    userId: user.uid,
    metadata: { label: 'Visible', token: '[REDACTED]', nested: { content: '[REDACTED]' } },
  });
  expect(snapshot.docs[0].data().createdAt.toMillis()).toBeGreaterThan(0);
});

it('logs onReportCreated for a report created in the default database', { timeout: 65_000 }, async () => {
  const { db } = await client(undefined, defaultDatabase);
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
