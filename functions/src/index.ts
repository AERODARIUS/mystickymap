import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { contactEmailConfig, deliverContactMessage } from "./contact";
import { reconcileSingleSpatialCell, syncNoteSpatialProjection } from "./spatial";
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

export const onNoteWrittenSpatial = onDocumentWritten(
  {
    document: "notes/{noteId}",
    database: DATABASE_ID,
  },
  async (event) => {
    const noteId = event.params.noteId;
    try {
      await syncNoteSpatialProjection(db, noteId);
    } catch (err) {
      logger.error("Failed to synchronize spatial cell projection", {
        noteId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
);

export const reconcileSpatialCell = onCall<{ cellKey?: string }>(
  {
    cors: true,
    maxInstances: 3,
    timeoutSeconds: 60,
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError("unauthenticated", "Authentication required.");
    }
    const adminSnap = await db.collection("admins").doc(uid).get();
    if (!adminSnap.exists) {
      throw new HttpsError("permission-denied", "Administrator access required.");
    }
    const cellKey = typeof request.data?.cellKey === "string" ? request.data.cellKey.trim() : "";
    if (!cellKey) {
      throw new HttpsError("invalid-argument", "cellKey is required.");
    }
    try {
      return await reconcileSingleSpatialCell(db, cellKey);
    } catch (err) {
      throw new HttpsError(
        "invalid-argument",
        err instanceof Error ? err.message : "Failed to reconcile cell."
      );
    }
  }
);


