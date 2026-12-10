import { createHmac } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';

export const contactEmailConfig = defineSecret('CONTACT_EMAIL_CONFIG');

const EMAIL_ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const WINDOW_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface ContactFields {
  name?: string;
  email: string;
  message: string;
  website?: string;
  recaptchaToken?: string;
}

function getContactFields(value: unknown): ContactFields {
  const input = value as Partial<ContactFields> | null | undefined;
  if (
    !input || typeof input !== 'object' ||
    typeof input.email !== 'string' || input.email.length > 254 || !EMAIL_ADDRESS.test(input.email) ||
    typeof input.message !== 'string' || input.message.length > 3000 || !input.message.trim() ||
    (input.name !== undefined && (typeof input.name !== 'string' || input.name.length > 100)) ||
    (input.website !== undefined && typeof input.website !== 'string') ||
    (input.recaptchaToken !== undefined && (typeof input.recaptchaToken !== 'string' || input.recaptchaToken.length > 4096))
  ) {
    throw new HttpsError('invalid-argument', 'Enter an email address and a message.');
  }
  return {
    name: input.name?.trim(),
    email: input.email,
    message: input.message.trim(),
    website: input.website,
    recaptchaToken: input.recaptchaToken,
  };
}

function getMailConfig() {
  try {
    const config: { apiKey?: unknown; from?: unknown; to?: unknown } = JSON.parse(contactEmailConfig.value());
    if (
      typeof config.apiKey === 'string' && config.apiKey.trim() &&
      typeof config.from === 'string' && config.from.trim() &&
      typeof config.to === 'string' && EMAIL_ADDRESS.test(config.to)
    ) {
      return { apiKey: config.apiKey, from: config.from, to: config.to };
    }
  } catch {
    // The secret is absent or malformed.
  }
  logger.error('Contact email configuration is missing or invalid.');
  throw new HttpsError('unavailable', 'Contact email is temporarily unavailable.');
}

async function reserveSend(db: Firestore, clientKey: string) {
  const limit = db.collection('contactRateLimits').doc('current');
  const now = Date.now();
  const window = Math.floor(now / WINDOW_MS);
  const day = Math.floor(now / DAY_MS);

  await db.runTransaction(async transaction => {
    const previous = (await transaction.get(limit)).data();
    const clients: Record<string, number> = previous?.window === window ? previous.clients : {};
    const windowCount = previous?.window === window ? previous.windowCount : 0;
    const dayCount = previous?.day === day ? previous.dayCount : 0;
    const clientCount = clients[clientKey] ?? 0;

    if (clientCount >= 3 || windowCount >= 15 || dayCount >= 75) {
      throw new HttpsError('resource-exhausted', 'Too many contact messages. Please try again later.');
    }

    transaction.set(limit, {
      window,
      day,
      windowCount: windowCount + 1,
      dayCount: dayCount + 1,
      clients: { ...clients, [clientKey]: clientCount + 1 },
    });
  });
}

async function verifyFraudDefenseTokenIfConfigured(
  token: string | undefined,
  expectedAction: string
) {
  const apiKey = process.env.RECAPTCHA_ENTERPRISE_API_KEY?.trim();
  if (!apiKey) return;

  if (!token) {
    throw new HttpsError('failed-precondition', 'Security verification failed.');
  }

  const projectId =
    process.env.RECAPTCHA_ENTERPRISE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    'mystickymap';
  const siteKey =
    process.env.RECAPTCHA_ENTERPRISE_SITE_KEY ||
    '6LdJoEMuAAAAACIu4BTN3Us4LqYUAvJM0jhxIFRn';

  const response = await fetch(
    `https://recaptchaenterprise.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/assessments?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: {
          token,
          siteKey,
          expectedAction,
        },
      }),
      signal: AbortSignal.timeout(5_000),
    }
  );

  if (!response.ok) {
    logger.warn('Fraud Defense assessment HTTP error.', { status: response.status });
    throw new HttpsError('unavailable', 'Security verification temporarily unavailable.');
  }

  const assessment = (await response.json()) as {
    tokenProperties?: { valid?: boolean; action?: string };
    riskAnalysis?: { score?: number };
  };

  const valid = Boolean(assessment.tokenProperties?.valid);
  const actionMatches = assessment.tokenProperties?.action === expectedAction;
  const score = typeof assessment.riskAnalysis?.score === 'number' ? assessment.riskAnalysis.score : 0;

  if (!valid || !actionMatches || score < 0.3) {
    logger.warn('Fraud Defense assessment rejected request.', {
      valid,
      actionMatches,
      score,
    });
    throw new HttpsError('permission-denied', 'Security verification failed.');
  }
}

export async function deliverContactMessage(db: Firestore, data: unknown, clientAddress: string) {
  const { name, email, message, website, recaptchaToken } = getContactFields(data);
  if (website) return { success: true };

  await verifyFraudDefenseTokenIfConfigured(recaptchaToken, 'CONTACT_FORM');

  const { apiKey, from, to } = getMailConfig();
  const clientKey = createHmac('sha256', apiKey).update(clientAddress).digest('hex');
  await reserveSend(db, clientKey);

  const body = JSON.stringify({
    from,
    to: [to],
    reply_to: email,
    subject: 'Spotheon contact message',
    text: `From: ${name ? `${name} <${email}>` : email}\n\n${message}`,
  });
  const messageKey = createHmac('sha256', apiKey).update(body).digest('hex');

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `contact/${messageKey}`,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return { success: true };
    logger.warn('Contact email provider rejected the request.', { status: response.status });
  } catch {
    logger.warn('Contact email provider could not be reached.');
  }
  throw new HttpsError('unavailable', 'The message could not be sent. Please try again.');
}
