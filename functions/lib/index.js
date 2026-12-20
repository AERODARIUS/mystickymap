"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.reconcileSpatialCell = exports.maintainSpatialCounts = exports.onNoteWrittenSpatial = exports.onReportCreated = exports.logError = exports.sendContactMessage = exports.translateNoteText = void 0;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const v2_1 = require("firebase-functions/v2");
const https_1 = require("firebase-functions/v2/https");
const firestore_1 = require("firebase-functions/v2/firestore");
const logger = __importStar(require("firebase-functions/logger"));
const app_1 = require("firebase-admin/app");
const firestore_2 = require("firebase-admin/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const maintenance_1 = require("./maintenance");
const contact_1 = require("./contact");
const errorLogging_1 = require("./errorLogging");
const spatial_1 = require("./spatial");
// The Firebase predeploy hook stamps the uploaded artifact before discovery.
const sourcePath = (0, node_path_1.join)(__dirname, "source.json");
if ((0, node_fs_1.existsSync)(sourcePath)) {
    const { sha } = JSON.parse((0, node_fs_1.readFileSync)(sourcePath, "utf8"));
    if (/^[0-9a-f]{40}$/.test(sha))
        (0, v2_1.setGlobalOptions)({ labels: { source_sha: sha } });
}
var translation_1 = require("./translation");
Object.defineProperty(exports, "translateNoteText", { enumerable: true, get: function () { return translation_1.translateNoteText; } });
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || "ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6";
const IS_EMULATOR = process.env.FUNCTIONS_EMULATOR === "true";
const app = (0, app_1.initializeApp)();
const db = (0, firestore_2.getFirestore)(app, DATABASE_ID);
exports.sendContactMessage = (0, https_1.onCall)({
    secrets: [contact_1.contactEmailConfig],
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 3,
    concurrency: 10,
    timeoutSeconds: 30,
}, request => (0, contact_1.deliverContactMessage)(db, request.data, request.rawRequest.ip || "unknown"));
/**
 * Validates, rate-limits, deduplicates, samples, and selectively persists
 * frontend error logs to Cloud Logging and Firestore (with TTL retention).
 */
exports.logError = (0, https_1.onCall)({
    cors: true,
    enforceAppCheck: !IS_EMULATOR,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 5,
    concurrency: 20,
    timeoutSeconds: 10,
}, async (request) => {
    return (0, errorLogging_1.handleLogErrorRequest)({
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
exports.onReportCreated = (0, firestore_1.onDocumentCreated)({
    document: "reports/{reportId}",
    database: DATABASE_ID,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 2,
    concurrency: 10,
    timeoutSeconds: 30,
}, (event) => {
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
});
exports.onNoteWrittenSpatial = (0, firestore_1.onDocumentWritten)({
    document: "notes/{noteId}",
    database: DATABASE_ID,
    region: "us-west2",
    retry: true,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 4,
    concurrency: 4,
    timeoutSeconds: 60,
}, async (event) => {
    const noteId = event.params.noteId;
    if (event.data) {
        const beforeData = event.data.before.exists ? event.data.before.data() : undefined;
        const afterData = event.data.after.exists ? event.data.after.data() : undefined;
        if (!(0, spatial_1.shouldSyncNoteSpatialChange)(beforeData, afterData)) {
            return;
        }
    }
    try {
        await (0, spatial_1.syncNoteSpatialProjection)(db, noteId);
    }
    catch (err) {
        logger.error("Failed to synchronize spatial cell projection", {
            noteId,
            error: err instanceof Error ? err.message : String(err),
        });
        throw err;
    }
});
const EXPIRED_PAGE_LIMIT = 250;
const EXPIRED_MAX_PER_RUN = 1000;
// The initial pass is resumable and reads only IDs before reconciling each
// canonical note in its own transaction. Subsequent hourly ticks perform 2
// reads when idle and sweep expired rows in bounded concurrent batches.
exports.maintainSpatialCounts = (0, scheduler_1.onSchedule)({
    schedule: "0 * * * *",
    timeZone: "UTC",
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
    let lease = null;
    try {
        if (!state?.complete) {
            lease = await (0, maintenance_1.claimMaintenance)(checkpoint, nowMs);
            if (!lease)
                return;
        }
        if (lease && !lease.state?.complete) {
            let query = db.collection("notes").orderBy(firestore_2.FieldPath.documentId()).select().limit(750);
            if (lease.state?.cursor)
                query = query.startAfter(lease.state.cursor);
            const page = await query.get();
            let processed = 0;
            for (const note of page.docs) {
                await (0, spatial_1.syncNoteSpatialProjection)(db, note.id);
                if (++processed % 50 === 0) {
                    await lease.save({ cursor: note.id });
                }
            }
            await lease.save({
                cursor: page.docs.at(-1)?.id ?? null,
                complete: page.size < 750,
                updatedAt: firestore_2.FieldValue.serverTimestamp(),
            });
            logger.info("Spatial counts initialized", { processed, complete: page.size < 750 });
        }
        let expiredProcessed = 0;
        const nowTs = firestore_2.Timestamp.fromMillis(nowMs);
        while (expiredProcessed < EXPIRED_MAX_PER_RUN) {
            const remaining = EXPIRED_MAX_PER_RUN - expiredProcessed;
            const pageSize = Math.min(EXPIRED_PAGE_LIMIT, remaining);
            const expired = await db
                .collection("spatialNoteIndex")
                .where("active", "==", true)
                .where("expiresAt", ">", firestore_2.Timestamp.fromMillis(0))
                .where("expiresAt", "<=", nowTs)
                .orderBy("expiresAt")
                .select("coarseKeys")
                .limit(pageSize)
                .get();
            if (expired.empty)
                break;
            lease ?? (lease = await (0, maintenance_1.claimMaintenance)(checkpoint, nowMs));
            if (!lease)
                return;
            await (0, maintenance_1.sweepAreas)(expired.docs.map(entry => ({
                id: entry.id,
                area: entry.data().coarseKeys?.["2"] ?? "legacy",
            })), id => (0, spatial_1.syncNoteSpatialProjection)(db, id, nowMs));
            expiredProcessed += expired.docs.length;
            if (expired.docs.length < pageSize)
                break;
        }
        if (expiredProcessed > 0) {
            logger.info("Cleaned up expired spatial projections", { expiredProcessed });
        }
    }
    finally {
        if (lease)
            await lease.release();
    }
});
exports.reconcileSpatialCell = (0, https_1.onCall)({
    cors: true,
    memory: "256MiB",
    minInstances: 0,
    maxInstances: 2,
    concurrency: 2,
    timeoutSeconds: 60,
}, async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
        throw new https_1.HttpsError("unauthenticated", "Authentication required.");
    }
    const adminSnap = await db.collection("admins").doc(uid).get();
    if (!adminSnap.exists) {
        throw new https_1.HttpsError("permission-denied", "Administrator access required.");
    }
    const cellKey = typeof request.data?.cellKey === "string" ? request.data.cellKey.trim() : "";
    if (!cellKey) {
        throw new https_1.HttpsError("invalid-argument", "cellKey is required.");
    }
    try {
        return await (0, spatial_1.reconcileSingleSpatialCell)(db, cellKey);
    }
    catch (err) {
        throw new https_1.HttpsError("invalid-argument", err instanceof Error ? err.message : "Failed to reconcile cell.");
    }
});
//# sourceMappingURL=index.js.map