"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.areaFacet = areaFacet;
exports.applyAreaDelta = applyAreaDelta;
const spatialGrid_js_1 = require("./spatialGrid.js");
function areaFacet(note) {
    const group = typeof note.group === 'string' ? note.group.trim() : '';
    const language = typeof note.language === 'string' ? note.language.trim() : '';
    if (group.length > 100 || language.length > 32)
        return '';
    return JSON.stringify([group, language, note.type === 'audio' ? 'audio' : 'text',
        note.contentFormat === 'markdown' ? 'markdown' : 'plain', !!note.expiresAt]);
}
// Both the trigger and the migration use the same before/after ledger. The
// overall count remains exact even when the bounded filter breakdown fills up.
function applyAreaDelta(cellKey, current, before, after, updatedAt) {
    const count = Number(current?.count || 0) + Number(!!after) - Number(!!before);
    if (count <= 0)
        return null;
    const latSum = Number(current?.latSum || 0) + (after?.lat ?? 0) - (before?.lat ?? 0);
    const lngSum = Number(current?.lngSum || 0) + (after?.lng ?? 0) - (before?.lng ?? 0);
    const buckets = Array.isArray(current?.buckets)
        ? current.buckets.map((item) => ({ ...item })) : [];
    const adjust = (entry, sign) => {
        if (!entry.facet)
            return;
        let bucket = buckets.find((b) => b.facet === entry.facet);
        if (!bucket) {
            if (sign < 0 || buckets.length >= 96)
                return;
            bucket = { facet: entry.facet, count: 0, latSum: 0, lngSum: 0 };
            buckets.push(bucket);
        }
        bucket.count += sign;
        bucket.latSum += sign * entry.lat;
        bucket.lngSum += sign * entry.lng;
        if (!bucket.count)
            buckets.splice(buckets.indexOf(bucket), 1);
    };
    if (before)
        adjust(before, -1);
    if (after)
        adjust(after, 1);
    const { x, y, z } = (0, spatialGrid_js_1.parseCellKey)(cellKey);
    return {
        cellKey, x, y, z, count, latSum, lngSum, buckets,
        centroid: { lat: latSum / count, lng: lngSum / count },
        bounds: (0, spatialGrid_js_1.tileToBounds)(x, y, z), updatedAt,
    };
}
//# sourceMappingURL=areaCounts.js.map