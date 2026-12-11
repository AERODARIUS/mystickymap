import {
  calculateDistance,
  CustomMap,
  CustomMapGlobalSettings,
  CustomMapLimits,
  Note,
  NotePrivacy,
  PublishedMapNote,
  UserCustomMapUsage,
} from '../types';
import { isNoteExpired } from './expiration';
import { getGroupKey, normalizeGroupName } from './groups';

export const DEFAULT_CUSTOM_MAP_LIMITS: CustomMapLimits = {
  maxMapsPerUser: 3,
  maxNotesPerMap: 100,
  maxAuthorizedWebsitesPerMap: 3,
  monthlyLoadsPerUser: 250,
};

export const DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS: CustomMapGlobalSettings = {
  enabled: true,
  ...DEFAULT_CUSTOM_MAP_LIMITS,
};

export const CUSTOM_MAP_ACCENT_COLORS = [
  '#0d9488',
  '#00a88f',
  '#081e2b',
  '#2563eb',
  '#d97706',
  '#dc2626',
  '#7c3aed',
] as const;

export function getCurrentMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function resolveEffectiveLimits(
  settings?: CustomMapGlobalSettings | null,
  usage?: UserCustomMapUsage | null
): CustomMapLimits {
  const base: CustomMapLimits = {
    maxMapsPerUser: settings?.maxMapsPerUser ?? DEFAULT_CUSTOM_MAP_LIMITS.maxMapsPerUser,
    maxNotesPerMap: settings?.maxNotesPerMap ?? DEFAULT_CUSTOM_MAP_LIMITS.maxNotesPerMap,
    maxAuthorizedWebsitesPerMap:
      settings?.maxAuthorizedWebsitesPerMap ?? DEFAULT_CUSTOM_MAP_LIMITS.maxAuthorizedWebsitesPerMap,
    monthlyLoadsPerUser:
      settings?.monthlyLoadsPerUser ?? DEFAULT_CUSTOM_MAP_LIMITS.monthlyLoadsPerUser,
  };

  const override = usage?.limitsOverride;
  if (!override) return base;

  return {
    maxMapsPerUser:
      typeof override.maxMapsPerUser === 'number' && override.maxMapsPerUser >= 0
        ? override.maxMapsPerUser
        : base.maxMapsPerUser,
    maxNotesPerMap:
      typeof override.maxNotesPerMap === 'number' && override.maxNotesPerMap >= 1
        ? override.maxNotesPerMap
        : base.maxNotesPerMap,
    maxAuthorizedWebsitesPerMap:
      typeof override.maxAuthorizedWebsitesPerMap === 'number' &&
      override.maxAuthorizedWebsitesPerMap >= 1
        ? override.maxAuthorizedWebsitesPerMap
        : base.maxAuthorizedWebsitesPerMap,
    monthlyLoadsPerUser:
      typeof override.monthlyLoadsPerUser === 'number' && override.monthlyLoadsPerUser >= 0
        ? override.monthlyLoadsPerUser
        : base.monthlyLoadsPerUser,
  };
}

export function getEffectiveMonthlyLoads(
  usage?: UserCustomMapUsage | null,
  monthKey: string = getCurrentMonthKey()
): number {
  if (!usage || usage.monthKey !== monthKey) return 0;
  return typeof usage.loadsCount === 'number' && usage.loadsCount >= 0 ? usage.loadsCount : 0;
}

export interface WebsiteNormalizationResult {
  valid: boolean;
  value?: string;
  errorKey?: string;
}

const HOSTNAME_SEGMENT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function normalizeAuthorizedWebsite(raw: string): WebsiteNormalizationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, errorKey: 'customMaps.websites.error_empty' };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  // Handle wildcard prefix cleanly before URL parsing
  const wildcardMatch = candidate.match(/^https?:\/\/\*\.(.+)$/i);
  const isWildcard = Boolean(wildcardMatch);
  const parseTarget = isWildcard ? `https://${wildcardMatch![1]}` : candidate;

  try {
    const parsed = new URL(parseTarget);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, errorKey: 'customMaps.websites.error_invalid' };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!hostname || hostname.includes('*')) {
      return { valid: false, errorKey: 'customMaps.websites.error_invalid' };
    }

    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
    const parts = hostname.split('.');
    if (!isLocalhost && parts.length < 2) {
      return { valid: false, errorKey: 'customMaps.websites.error_invalid' };
    }
    if (!isLocalhost && parts.some((part) => !HOSTNAME_SEGMENT_RE.test(part))) {
      return { valid: false, errorKey: 'customMaps.websites.error_invalid' };
    }

    const portSuffix = parsed.port ? `:${parsed.port}` : '';
    const normalized = isWildcard ? `*.${hostname}${portSuffix}` : `${hostname}${portSuffix}`;
    return { valid: true, value: normalized };
  } catch {
    return { valid: false, errorKey: 'customMaps.websites.error_invalid' };
  }
}

function stripWwwPrefix(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

export function isWebsiteAuthorized(
  parentOriginOrReferrer: string | null | undefined,
  authorizedWebsites: string[]
): boolean {
  if (!parentOriginOrReferrer || authorizedWebsites.length === 0) {
    return false;
  }

  let parsedParent: URL;
  try {
    parsedParent = new URL(parentOriginOrReferrer);
  } catch {
    return false;
  }

  if (parsedParent.protocol !== 'http:' && parsedParent.protocol !== 'https:') {
    return false;
  }

  const parentHost = parsedParent.hostname.toLowerCase().replace(/\.+$/, '');
  const parentPort = parsedParent.port || '';

  for (const entry of authorizedWebsites) {
    const norm = normalizeAuthorizedWebsite(entry);
    if (!norm.valid || !norm.value) continue;

    const rule = norm.value;
    if (rule.startsWith('*.')) {
      const rest = rule.slice(2);
      const [ruleHost, rulePort = ''] = rest.split(':');
      if (rulePort && rulePort !== parentPort) continue;
      if (parentHost === ruleHost || parentHost.endsWith(`.${ruleHost}`)) {
        return true;
      }
      continue;
    }

    const [ruleHost, rulePort = ''] = rule.split(':');
    if (rulePort && rulePort !== parentPort) continue;

    if (parentHost === ruleHost) return true;
    if (stripWwwPrefix(parentHost) === stripWwwPrefix(ruleHost)) return true;
  }

  return false;
}

export function resolveEmbedParentOrigin(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const ancestorOrigins = (
      window.location as unknown as { ancestorOrigins?: DOMStringList | readonly string[] }
    ).ancestorOrigins;
    if (ancestorOrigins && ancestorOrigins.length > 0 && ancestorOrigins[0]) {
      return ancestorOrigins[0];
    }
  } catch {
    // Ignore cross-origin property access restrictions
  }

  if (typeof document !== 'undefined' && document.referrer) {
    return document.referrer;
  }

  return null;
}

export function isFramedContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin frame access throws SecurityError -> definitely framed
    return true;
  }
}

export function getEffectiveNotePrivacy(note: Pick<Note, 'privacy' | 'intendedPrivacy'>): NotePrivacy {
  return note.intendedPrivacy ?? note.privacy;
}

export function isNotePublishedToPublic(note: Pick<Note, 'publishToPublic'>): boolean {
  return note.publishToPublic !== false;
}

export function isNoteEligibleForPublishedEmbed(
  note: Pick<Note, 'privacy' | 'intendedPrivacy' | 'moderationState' | 'expiresAt'>,
  now: number | Date = Date.now()
): boolean {
  if (getEffectiveNotePrivacy(note) !== 'public') return false;
  if (note.moderationState === 'removed' || note.moderationState === 'pending_review') {
    return false;
  }
  return !isNoteExpired(note, now);
}

export function toPublishedMapNotePayload(
  mapId: string,
  note: Note
): Omit<PublishedMapNote, 'id'> {
  const normalizedGroup = normalizeGroupName(note.group);
  return {
    mapId,
    noteId: note.id,
    authorId: note.authorId,
    authorName: (note.authorName || 'Explorer').slice(0, 100),
    type: note.type,
    ...(note.content !== undefined ? { content: note.content } : {}),
    ...(note.contentFormat ? { contentFormat: note.contentFormat } : {}),
    location: note.location,
    privacy: 'public',
    ...(note.color ? { color: note.color } : {}),
    ...(note.emoji ? { emoji: note.emoji } : {}),
    ...(note.language ? { language: note.language } : {}),
    ...(normalizedGroup ? { group: normalizedGroup } : {}),
    moderationState: note.moderationState || 'visible',
    createdAt: note.createdAt,
    ...(note.updatedAt ? { updatedAt: note.updatedAt } : {}),
    expiresAt: note.expiresAt ?? null,
  };
}

export function filterPublicNotesForCustomMap(
  publicNotes: Note[],
  map: Pick<CustomMap, 'includePublicNotes' | 'publicFilter' | 'initialCenter'>,
  now: number | Date = Date.now()
): Note[] {
  if (!map.includePublicNotes) return [];

  const filter = map.publicFilter;
  const allowedGroupKeys = new Set(
    (filter?.groups || []).map((g) => g.trim().toLowerCase()).filter(Boolean)
  );
  const center = filter?.center ?? map.initialCenter;
  const radiusMeters =
    typeof filter?.radiusMeters === 'number' && filter.radiusMeters > 0
      ? filter.radiusMeters
      : null;

  return publicNotes.filter((note) => {
    if (!isNotePublishedToPublic(note)) return false;
    if (!isNoteEligibleForPublishedEmbed(note, now)) return false;

    if (allowedGroupKeys.size > 0) {
      const noteGroupKey = getGroupKey(note.group);
      if (!noteGroupKey || !allowedGroupKeys.has(noteGroupKey)) {
        return false;
      }
    }

    if (radiusMeters !== null && center) {
      const dist = calculateDistance(
        center.lat,
        center.lng,
        note.location.lat,
        note.location.lng
      );
      if (dist > radiusMeters) return false;
    }

    return true;
  });
}

export function publishedMapNoteToNote(docNote: PublishedMapNote): Note {
  return {
    id: docNote.noteId || docNote.id,
    type: docNote.type,
    content: docNote.content,
    contentFormat: docNote.contentFormat,
    location: docNote.location,
    authorId: docNote.authorId,
    authorName: docNote.authorName,
    privacy: 'public',
    createdAt: docNote.createdAt,
    updatedAt: docNote.updatedAt,
    expiresAt: docNote.expiresAt ?? null,
    color: docNote.color,
    emoji: docNote.emoji,
    language: docNote.language,
    group: docNote.group,
    moderationState: docNote.moderationState,
  };
}

export function computeNotesBounds(
  notes: Array<{ location?: { lat: number; lng: number } | null }>
): { north: number; south: number; east: number; west: number } | null {
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  let count = 0;

  for (const item of notes) {
    const loc = item.location;
    if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) continue;
    if (loc.lat > north) north = loc.lat;
    if (loc.lat < south) south = loc.lat;
    if (loc.lng > east) east = loc.lng;
    if (loc.lng < west) west = loc.lng;
    count += 1;
  }

  if (count === 0) return null;
  return { north, south, east, west };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildEmbedIframeSnippet({
  embedUrl,
  title,
  width = '100%',
  heightPx = 450,
}: {
  embedUrl: string;
  title: string;
  width?: string;
  heightPx?: number;
}): string {
  const safeTitle = escapeHtmlAttr(title.trim() || 'Spotheon Custom Map');
  const safeWidth = escapeHtmlAttr(width.trim() || '100%');
  const clampedHeight = Math.max(200, Math.min(2000, Math.round(heightPx || 450)));
  const safeSrc = escapeHtmlAttr(embedUrl);

  return `<iframe src="${safeSrc}" title="${safeTitle}" width="${safeWidth}" height="${clampedHeight}" style="border:0;border-radius:12px;" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="geolocation"></iframe>`;
}
