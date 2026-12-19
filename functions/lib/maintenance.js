"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.claimMaintenance = claimMaintenance;
exports.sweepAreas = sweepAreas;
const firestore_1 = require("firebase-admin/firestore");
// Longer than the 540-second function timeout. Each checkpoint update is
// conditional on the exact version returned by the previous write.
async function claimMaintenance(ref, nowMs) {
    const snap = await ref.get();
    const state = snap.data();
    if (state?.lockUntilMs > nowMs)
        return null;
    const lease = { lockUntilMs: nowMs + 600000 };
    let version;
    try {
        version = snap.exists
            ? (await ref.update(lease, { lastUpdateTime: snap.updateTime })).writeTime
            : (await ref.create(lease)).writeTime;
    }
    catch (e) {
        if ([6, 9].includes(e.code))
            return null;
        throw e;
    }
    async function save(fields) {
        version = (await ref.update(fields, { lastUpdateTime: version })).writeTime;
    }
    return { state, save, release: () => save({ lockUntilMs: 0, updatedAt: firestore_1.FieldValue.serverTimestamp() }) };
}
// Notes in the same z2 area share at least one aggregate document. Serialize
// that group, allowing parallelism only between independent areas.
async function sweepAreas(rows, sync) {
    const groups = new Map();
    for (const { id, area } of rows) {
        if (!groups.has(area))
            groups.set(area, []);
        groups.get(area).push(id);
    }
    const pending = groups.values();
    let failed = false;
    async function worker() {
        for (const ids of pending) {
            for (const id of ids) {
                if (failed)
                    return;
                try {
                    await sync(id);
                }
                catch (err) {
                    failed = true;
                    throw err;
                }
            }
        }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(4, groups.size) }, worker));
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
}
//# sourceMappingURL=maintenance.js.map