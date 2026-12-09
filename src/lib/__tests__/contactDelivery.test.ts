import type { Firestore } from 'firebase-admin/firestore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deliverContactMessage } from '../../../functions/src/contact';

const message = { name: 'Visitor', email: 'visitor@example.com', message: 'Hello, Spotheon!' };

function makeDatabase() {
  let document: unknown;
  const runTransaction = vi.fn(async work => work({
    get: async () => ({ data: () => document }),
    set: (_ref: unknown, data: unknown) => { document = data; },
  }));
  const db = {
    collection: () => ({ doc: () => ({}) }),
    runTransaction,
  } as unknown as Firestore;
  return { db, runTransaction };
}

beforeEach(() => {
  vi.stubEnv('CONTACT_EMAIL_CONFIG', JSON.stringify({
    apiKey: 'test-key',
    from: 'Spotheon <contact@example.net>',
    to: 'inbox@example.net',
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('sends to the private configured inbox and uses the visitor email for replies', async () => {
  const { db } = makeDatabase();
  const fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);

  await expect(deliverContactMessage(db, { ...message, to: 'other@example.com' }, 'test-client'))
    .resolves.toEqual({ success: true });
  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(JSON.parse(request.body)).toEqual({
    from: 'Spotheon <contact@example.net>',
    to: ['inbox@example.net'],
    reply_to: message.email,
    subject: 'Spotheon contact message',
    text: 'From: Visitor <visitor@example.com>\n\nHello, Spotheon!',
  });

  await deliverContactMessage(db, message, 'test-client');
  expect(fetchMock.mock.calls[1][1].headers['Idempotency-Key']).toEqual(request.headers['Idempotency-Key']);
});

it('rejects invalid submissions and ignores the spam field before contacting the mail provider', async () => {
  const { db, runTransaction } = makeDatabase();
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  await expect(deliverContactMessage(db, { ...message, email: 'not-an-email' }, 'test-client'))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(deliverContactMessage(db, { ...message, website: 'bot' }, 'test-client'))
    .resolves.toEqual({ success: true });
  expect(runTransaction).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('reports provider failures accurately and limits repeated submissions', async () => {
  const { db } = makeDatabase();
  const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });
  vi.stubGlobal('fetch', fetchMock);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await expect(deliverContactMessage(db, message, 'test-client'))
      .rejects.toMatchObject({ code: 'unavailable' });
  }
  await expect(deliverContactMessage(db, message, 'test-client'))
    .rejects.toMatchObject({ code: 'resource-exhausted' });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('verifies Fraud Defense token with reCAPTCHA Enterprise Assessments API when configured', async () => {
  vi.stubEnv('RECAPTCHA_ENTERPRISE_API_KEY', 'assessment-key');
  const { db } = makeDatabase();
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        tokenProperties: { valid: true, action: 'CONTACT_FORM' },
        riskAnalysis: { score: 0.9 },
      }),
    })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal('fetch', fetchMock);

  await expect(
    deliverContactMessage(
      db,
      { ...message, recaptchaToken: 'valid-enterprise-token' },
      'test-client'
    )
  ).resolves.toEqual({ success: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(String(fetchMock.mock.calls[0][0])).toContain(
    'recaptchaenterprise.googleapis.com/v1/projects/'
  );
});
