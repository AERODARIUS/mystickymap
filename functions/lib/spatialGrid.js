"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_MERCATOR_LAT = exports.COARSE_CLUSTER_ZOOMS = exports.FIXED_SPATIAL_ZOOM = void 0;
exports.isValidCoordinate = isValidCoordinate;
exports.normalizeLongitude = normalizeLongitude;
exports.clampMercatorLatitude = clampMercatorLatitude;
exports.formatCellKey = formatCellKey;
exports.parseCellKey = parseCellKey;
exports.latLngToTile = latLngToTile;
exports.tileToBounds = tileToBounds;
exports.FIXED_SPATIAL_ZOOM = 15;
exports.COARSE_CLUSTER_ZOOMS = [2, 5, 8, 11, 13];
exports.MAX_MERCATOR_LAT = 85.05112878;
function isValidCoordinate(location) {
    if (!location || typeof location !== 'object')
        return false;
    const candidate = location;
    return (typeof candidate.lat === 'number' &&
        typeof candidate.lng === 'number' &&
        Number.isFinite(candidate.lat) &&
        Number.isFinite(candidate.lng) &&
        candidate.lat >= -90 &&
        candidate.lat <= 90 &&
        candidate.lng >= -180 &&
        candidate.lng <= 180);
}
function normalizeLongitude(lng) {
    const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
    return Object.is(wrapped, -0) ? 0 : wrapped;
}
function clampMercatorLatitude(lat) {
    return Math.max(-exports.MAX_MERCATOR_LAT, Math.min(exports.MAX_MERCATOR_LAT, lat));
}
function formatCellKey(z, x, y) {
    return `z${z}_${x}_${y}`;
}
function parseCellKey(cellKey) {
    const match = /^z(\d+)_(\d+)_(\d+)$/.exec(cellKey);
    if (!match)
        return null;
    const z = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);
    const n = Math.pow(2, z);
    if (!Number.isInteger(z) || z < 0 || z > 22)
        return null;
    if (!Number.isInteger(x) || x < 0 || x >= n)
        return null;
    if (!Number.isInteger(y) || y < 0 || y >= n)
        return null;
    return { z, x, y, cellKey };
}
function latLngToTile(location, zoom = exports.FIXED_SPATIAL_ZOOM) {
    if (!isValidCoordinate(location)) {
        throw new RangeError('Invalid coordinate for spatial tiling');
    }
    const n = Math.pow(2, zoom);
    const lng = normalizeLongitude(location.lng);
    const lat = clampMercatorLatitude(location.lat);
    const latRad = (lat * Math.PI) / 180;
    let x = Math.floor(((lng + 180) / 360) * n);
    if (x < 0)
        x = 0;
    if (x >= n)
        x = n - 1;
    const mercN = Math.log(Math.tan(Math.PI / 4 + latRad / 2));
    let y = Math.floor(((1 - mercN / Math.PI) / 2) * n);
    if (y < 0)
        y = 0;
    if (y >= n)
        y = n - 1;
    return {
        z: zoom,
        x,
        y,
        cellKey: formatCellKey(zoom, x, y),
    };
}
function tileToBounds(x, y, zoom = exports.FIXED_SPATIAL_ZOOM) {
    const n = Math.pow(2, zoom);
    const west = (x / n) * 360 - 180;
    const east = ((x + 1) / n) * 360 - 180;
    const tileYToLat = (ty) => {
        const merc = Math.PI - (2 * Math.PI * ty) / n;
        return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(merc) - Math.exp(-merc)));
    };
    return {
        north: tileYToLat(y),
        south: tileYToLat(y + 1),
        east,
        west,
    };
}
//# sourceMappingURL=spatialGrid.js.map