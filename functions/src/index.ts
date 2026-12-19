import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { contactEmailConfig, deliverContactMessage } from "./contact";
import { handleLogErrorRequest } from "./errorLogging";
import {
  reconcileSingleSpatialCell,
  shouldSyncNoteSpatialChange,
  syncNoteSpatialProjection,
} from "./spatial";
export { translateNoteText } from "./translation";

const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || "ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6";

const IS_EMULATOR = process.env.FUNCTIONS_EMULATOR === "true";

const app = initializeApp();
const db = getFirestore(app, DATABASE_ID);

export const sendContactMessage = onCall({
  secrets: [contactEmailConfig],
  memory: "256MiB",
  minInstances: 0,
  maxInstances: 3,
  concurrency: 10,
  timeoutSeconds: 30,
}, request => deliverContactMessage(db, request.data, request.rawRequest.ip || "unknown"));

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
 * Validates, rate-limits, deduplicates, samples, and selectively persists
 * frontend error logs to Cloud Logging and Firestore (with TTL retention).
 */
export const logError = onCall<ErrorPayload>({
  cors: true,
  enforceAppCheck: !IS_EMULATOR,
  memory: "256MiB",
  minInstances: 0,
  maxInstances: 5,
  concurrency: 20,
  timeoutSeconds: 10,
}, async (request: CallableRequest<ErrorPayload>) => {
  return handleLogErrorRequest({
    db,
    rawPayload: request.data,
    uid: request.auth?.uid,
    clientIp: request.rawRequest.ip || "unknown",
  });
});

/**
 * Triggered when a new moderation report is created.
 * Logs the event to Cloud Logging to allow for Admin Email Alerts via GCP.
 */
export const onReportCreated = onDocumentCreated(
  {
    document: "reports/{reportId}",
    database: DATABASE_ID,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 2,
    concurrency: 10,
    timeoutSeconds: 30,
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
      severity: "NOTICE",
    });
  }
);

export const onNoteWrittenSpatial = onDocumentWritten(
  {
    document: "notes/{noteId}",
    database: DATABASE_ID,
    region: "us-west2",
    retry: true,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 4,
    concurrency: 4,
    timeoutSeconds: 60,
  },
  async (event) => {
    const noteId = event.params.noteId;
    if (event.data) {
      const beforeData = event.data.before.exists ? event.data.before.data() : undefined;
      const afterData = event.data.after.exists ? event.data.after.data() : undefined;
      if (!shouldSyncNoteSpatialChange(beforeData, afterData)) {
        return;
      }
    }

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

const MAINTENANCE_LEASE_MS = 10 * 60 * 1000;
const EXPIRED_PAGE_LIMIT = 250;
const EXPIRED_MAX_PER_RUN = 1000;
const EXPIRED_SYNC_CONCURRENCY = 10;

// The initial pass is resumable and reads only IDs before reconciling each
// canonical note in its own transaction. Subsequent hourly ticks perform 2
// reads when idle and sweep expired rows in bounded concurrent batches.
export const maintainSpatialCounts = onSchedule({
  schedule: "every 1 hours",
  region: "us-west2",
  memory: "256MiB",
  minInstances: 0,
  maxInstances: 1,
  concurrency: 1,
  timeoutSeconds: 540,
}, async () => {
  const checkpoint = db.collection("spatialMaintenance").doc("areaCountsV1");
  const nowMs = Date.now();
  const state = (await checkpoint.get()).data();

  if (typeof state?.lockUntilMs === "number" && state.lockUntilMs > nowMs) {
    logger.info("Skipping overlapping maintainSpatialCounts execution", {
      lockUntilMs: state.lockUntilMs,
    });
    return;
  }

  let lockHeld = false;
  try {
    if (!state?.complete) {
      await checkpoint.set({ lockUntilMs: nowMs + MAINTENANCE_LEASE_MS }, { merge: true });
      lockHeld = true;

      let query = db.collection("notes").orderBy(FieldPath.documentId()).select().limit(750);
      if (state?.cursor) query = query.startAfter(state.cursor);
      const page = await query.get();
      let processed = 0;
      for (const note of page.docs) {
        await syncNoteSpatialProjection(db, note.id);
        if (++processed % 50 === 0) {
          await checkpoint.set({ cursor: note.id }, { merge: true });
        }
      }
      await checkpoint.set(
        {
          cursor: page.docs.at(-1)?.id ?? null,
          complete: page.size < 750,
          lockUntilMs: 0,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      lockHeld = false;
      logger.info("Spatial counts initialized", { processed, complete: page.size < 750 });
    }

    let expiredProcessed = 0;
    const nowTs = Timestamp.fromMillis(nowMs);
    while (expiredProcessed < EXPIRED_MAX_PER_RUN) {
      const remaining = EXPIRED_MAX_PER_RUN - expiredProcessed;
      const pageSize = Math.min(EXPIRED_PAGE_LIMIT, remaining);
      const expired = await db
        .collection("spatialNoteIndex")
        .where("active", "==", true)
        .where("expiresAt", ">", Timestamp.fromMillis(0))
        .where("expiresAt", "<=", nowTs)
        .orderBy("expiresAt")
        .select()
        .limit(pageSize)
        .get();

      if (expired.empty) break;

      if (!lockHeld) {
        await checkpoint.set({ lockUntilMs: nowMs + MAINTENANCE_LEASE_MS }, { merge: true });
        lockHeld = true;
      }

      for (let i = 0; i < expired.docs.length; i += EXPIRED_SYNC_CONCURRENCY) {
        const slice = expired.docs.slice(i, i + EXPIRED_SYNC_CONCURRENCY);
        await Promise.all(slice.map((entry) => syncNoteSpatialProjection(db, entry.id, nowMs)));
      }

      expiredProcessed += expired.docs.length;
      if (expired.docs.length < pageSize) break;
    }

    if (expiredProcessed > 0) {
      logger.info("Cleaned up expired spatial projections", { expiredProcessed });
    }
  } finally {
    if (lockHeld) {
      await checkpoint.set(
        {
          lockUntilMs: 0,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
  }
});

export const reconcileSpatialCell = onCall<{ cellKey?: string }>(
  {
    cors: true,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 2,
    concurrency: 2,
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
