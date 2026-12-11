import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  buildEmbedIframeSnippet,
  computeNotesBounds,
  DEFAULT_CUSTOM_MAP_LIMITS,
  filterPublicNotesForCustomMap,
  getCurrentMonthKey,
  getEffectiveMonthlyLoads,
  isNoteEligibleForPublishedEmbed,
  isWebsiteAuthorized,
  normalizeAuthorizedWebsite,
  resolveEffectiveLimits,
  toPublishedMapNotePayload,
} from '../customMaps';
import { CustomMap, Note } from '../../types';

const makeNote = (overrides: Partial<Note> = {}): Note => ({
  id: 'note-1',
  type: 'text',
  content: 'Hello Spotheon',
  contentFormat: 'plain',
  location: { lat: 40.7128, lng: -74.006 },
  authorId: 'user-1',
  authorName: 'Alice',
  privacy: 'public',
  createdAt: Timestamp.fromMillis(1_700_000_000_000),
  moderationState: 'visible',
  expiresAt: null,
  ...overrides,
});

describe('normalizeAuthorizedWebsite & isWebsiteAuthorized', () => {
  it('normalizes domains with protocols, paths, ports, and wildcards', () => {
    expect(normalizeAuthorizedWebsite('https://Example.com/store/page')).toEqual({
      valid: true,
      value: 'example.com',
    });
    expect(normalizeAuthorizedWebsite('www.mybusiness.com')).toEqual({
      valid: true,
      value: 'www.mybusiness.com',
    });
    expect(normalizeAuthorizedWebsite('*.mybusiness.com')).toEqual({
      valid: true,
      value: '*.mybusiness.com',
    });
    expect(normalizeAuthorizedWebsite('http://localhost:5173/test')).toEqual({
      valid: true,
      value: 'localhost:5173',
    });
  });

  it('rejects empty, malformed, or bare wildcard entries', () => {
    expect(normalizeAuthorizedWebsite('   ')).toEqual({
      valid: false,
      errorKey: 'customMaps.websites.error_empty',
    });
    expect(normalizeAuthorizedWebsite('*')).toEqual({
      valid: false,
      errorKey: 'customMaps.websites.error_invalid',
    });
    expect(normalizeAuthorizedWebsite('*.com')).toEqual({
      valid: false,
      errorKey: 'customMaps.websites.error_invalid',
    });
    expect(normalizeAuthorizedWebsite('javascript:alert(1)')).toEqual({
      valid: false,
      errorKey: 'customMaps.websites.error_invalid',
    });
    expect(normalizeAuthorizedWebsite('not-a-domain')).toEqual({
      valid: false,
      errorKey: 'customMaps.websites.error_invalid',
    });
  });

  it('matches authorized origins including www normalization and wildcard subdomains', () => {
    expect(isWebsiteAuthorized('https://www.example.com/about', ['example.com'])).toBe(true);
    expect(isWebsiteAuthorized('https://example.com', ['www.example.com'])).toBe(true);
    expect(isWebsiteAuthorized('https://shop.example.com', ['*.example.com'])).toBe(true);
    expect(isWebsiteAuthorized('https://example.com', ['*.example.com'])).toBe(true);
    expect(isWebsiteAuthorized('https://evil-example.com', ['example.com'])).toBe(false);
    expect(isWebsiteAuthorized('https://evil-example.com', ['*.example.com'])).toBe(false);
    expect(isWebsiteAuthorized(null, ['example.com'])).toBe(false);
    expect(isWebsiteAuthorized('https://example.com', [])).toBe(false);
    expect(isWebsiteAuthorized('http://localhost:3000', ['localhost:3000'])).toBe(true);
    expect(isWebsiteAuthorized('http://localhost:4000', ['localhost:3000'])).toBe(false);
  });
});

describe('resolveEffectiveLimits & monthly loads', () => {
  it('merges global settings and valid user overrides while keeping monthly rollover accurate', () => {
    const limits = resolveEffectiveLimits(
      {
        enabled: true,
        maxMapsPerUser: 5,
        maxNotesPerMap: 120,
        maxAuthorizedWebsitesPerMap: 4,
        monthlyLoadsPerUser: 500,
      },
      {
        userId: 'user-1',
        monthKey: '2026-12',
        loadsCount: 42,
        limitsOverride: {
          maxMapsPerUser: 10,
          monthlyLoadsPerUser: 1000,
        },
      }
    );

    expect(limits).toEqual({
      maxMapsPerUser: 10,
      maxNotesPerMap: 120,
      maxAuthorizedWebsitesPerMap: 4,
      monthlyLoadsPerUser: 1000,
    });

    expect(resolveEffectiveLimits(null, null)).toEqual(DEFAULT_CUSTOM_MAP_LIMITS);
    expect(getEffectiveMonthlyLoads({ userId: 'u', monthKey: '2026-12', loadsCount: 42 }, '2026-12')).toBe(42);
    expect(getEffectiveMonthlyLoads({ userId: 'u', monthKey: '2026-11', loadsCount: 42 }, '2026-12')).toBe(0);
    expect(getCurrentMonthKey(new Date('2026-03-15T12:00:00Z'))).toBe('2026-03');
  });
});

describe('filterPublicNotesForCustomMap & embed payload projection', () => {
  const nowMs = 1_700_000_000_000;
  const baseMap: Pick<CustomMap, 'includePublicNotes' | 'publicFilter' | 'initialCenter'> = {
    includePublicNotes: true,
    initialCenter: { lat: 40.7128, lng: -74.006 },
    publicFilter: {
      center: { lat: 40.7128, lng: -74.006 },
      radiusMeters: 5_000,
      groups: ['Cafes'],
    },
  };

  it('excludes embed-exclusive, removed, expired, wrong-group, and out-of-radius public notes', () => {
    const notes: Note[] = [
      makeNote({ id: 'matching', group: 'Cafes', location: { lat: 40.714, lng: -74.005 } }),
      makeNote({ id: 'embed-only', group: 'Cafes', publishToPublic: false }),
      makeNote({ id: 'wrong-group', group: 'Parks' }),
      makeNote({ id: 'too-far', group: 'Cafes', location: { lat: 41.5, lng: -74.0 } }),
      makeNote({ id: 'removed', group: 'Cafes', moderationState: 'removed' }),
      makeNote({ id: 'expired', group: 'Cafes', expiresAt: Timestamp.fromMillis(nowMs - 10_000) }),
      makeNote({ id: 'private-note', group: 'Cafes', privacy: 'private' }),
    ];

    const filtered = filterPublicNotesForCustomMap(notes, baseMap, nowMs);
    expect(filtered.map((n) => n.id)).toEqual(['matching']);
  });

  it('returns empty when includePublicNotes is false', () => {
    const filtered = filterPublicNotesForCustomMap(
      [makeNote()],
      { ...baseMap, includePublicNotes: false },
      nowMs
    );
    expect(filtered).toEqual([]);
  });

  it('validates published embed eligibility using effective privacy and moderation state', () => {
    expect(isNoteEligibleForPublishedEmbed(makeNote(), nowMs)).toBe(true);
    expect(isNoteEligibleForPublishedEmbed(makeNote({ privacy: 'private' }), nowMs)).toBe(false);
    expect(
      isNoteEligibleForPublishedEmbed(
        makeNote({ privacy: 'public', intendedPrivacy: 'unlisted' }),
        nowMs
      )
    ).toBe(false);
    expect(
      isNoteEligibleForPublishedEmbed(makeNote({ moderationState: 'pending_review' }), nowMs)
    ).toBe(false);
  });

  it('projects clean published note payload and bounds', () => {
    const note = makeNote({
      id: 'n1',
      group: '  Coffee Shops  ',
      color: '#0d9488',
      emoji: '☕',
      publishToPublic: false,
    });
    const payload = toPublishedMapNotePayload('map-1', note);
    expect(payload.mapId).toBe('map-1');
    expect(payload.noteId).toBe('n1');
    expect(payload.group).toBe('Coffee Shops');
    expect(payload.privacy).toBe('public');

    const bounds = computeNotesBounds([
      makeNote({ location: { lat: 10, lng: 20 } }),
      makeNote({ location: { lat: -5, lng: 40 } }),
    ]);
    expect(bounds).toEqual({ north: 10, south: -5, east: 40, west: 20 });
    expect(computeNotesBounds([])).toBeNull();
  });

  it('escapes HTML attributes when generating iframe embed snippets', () => {
    const html = buildEmbedIframeSnippet({
      embedUrl: 'https://spotheon.app/embed/map-1?x=1&y=2',
      title: 'My "Quote" <Map>',
      width: '100%',
      heightPx: 500,
    });

    expect(html).toContain('src="https://spotheon.app/embed/map-1?x=1&amp;y=2"');
    expect(html).toContain('title="My &quot;Quote&quot; &lt;Map&gt;"');
    expect(html).toContain('height="500"');
    expect(html).toContain('allow="geolocation"');
  });
});
