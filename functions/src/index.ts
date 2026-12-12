import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { contactEmailConfig, deliverContactMessage } from "./contact";
export { translateNoteText } from "./translation";

const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || "ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6";

const app = initializeApp();
const db = getFirestore(app, DATABASE_ID);

export const sendContactMessage = onCall({
  secrets: [contactEmailConfig],
  maxInstances: 3,
  timeoutSeconds: 30,
}, request => deliverContactMessage(db, request.data, request.rawRequest.ip || 'unknown'));

interface ErrorPayload {
  message: string;
  stack?: string;
  severity: "info" | "warning" | "error" | "critical";
  source?: string;
  route?: string;
  browser?: string;
  userAgent?: string;
  appVersion?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Sanitizes sensitive data from the payload
 */
function sanitizePayload(payload: unknown): Record<string, unknown> {
  const sensitiveFields = ['auth', 'token', 'password', 'secret', 'key', 'lat', 'lng', 'content'];
  const sanitized = JSON.parse(JSON.stringify(payload));

  const recursiveSanitize = (obj: Record<string, unknown>) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key in obj) {
      if (sensitiveFields.some(field => key.toLowerCase().includes(field))) {
        obj[key] = '[REDACTED]';
      } else if (obj[key] && typeof obj[key] === 'object') {
        recursiveSanitize(obj[key] as Record<string, unknown>);
      }
    }
  };

  recursiveSanitize(sanitized);
  return sanitized;
}

/**
 * Persists error to Cloud Logging and Firestore
 */
export const logError = onCall<ErrorPayload>({
  cors: true,
  maxInstances: 10,
}, async (request: CallableRequest<ErrorPayload>) => {
  const userId = request.auth?.uid || "anonymous";
  const rawPayload = request.data;

  if (!rawPayload.message || !rawPayload.severity) {
    throw new HttpsError("invalid-argument", "Message and severity are required.");
  }

  const sanitized = sanitizePayload(rawPayload);

  // 1. Structured Cloud Logging
  logger.write({
    severity: String(sanitized.severity || 'error').toUpperCase() as "DEBUG" | "INFO" | "NOTICE" | "WARNING" | "ERROR" | "CRITICAL" | "ALERT" | "EMERGENCY",
    message: String(sanitized.message),
    stack: sanitized.stack,
    userId,
    route: sanitized.route,
    source: sanitized.source,
    metadata: sanitized.metadata,
    httpRequest: {
      userAgent: sanitized.userAgent,
    },
  });

  // 2. Persist to Firestore
  try {
    await db.collection("errorLogs").add({
      ...sanitized,
      userId,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    logger.error("Failed to persist error to Firestore", err);
  }

  return { success: true };
});

/**
 * Triggered when a new moderation report is created.
 * Logs the event to Cloud Logging to allow for Admin Email Alerts via GCP.
 */
export const onReportCreated = onDocumentCreated(
  {
    document: "reports/{reportId}",
    database: DATABASE_ID,
  },
  (event) => {
  const snapshot = event.data;
  if (!snapshot) {
    logger.warn("No snapshot found in onReportCreated event.");
    return;
  }

  const data = snapshot.data();
  const reportId = event.params.reportId;

  logger.info("New Moderation Report Received", {
    reportId,
    noteId: data.noteId,
    commentId: data.commentId || null,
    reason: data.reason,
    reporterId: data.reporterId,
    // Using a specific severity (NOTICE) to allow filtered alerting in GCP
    severity: "NOTICE"
  });
});

