import { describe, expect, it, beforeEach } from 'vitest';
import {
  analyzeShareableFilters,
  buildShareableFilterUrl,
  createDefaultV1Payload,
  decodeFilterUrlSearch,
  encodePayloadToSearchParams,
  mergeFilterSearchParams,
  parseConventionalFilterUrlSearch,
  sanitizePayloadForPublicSharing,
  SHARE_URL_LENGTH_BUDGET,
  stripFilterSearchParams,
} from '../filterUrlCodec';
import { MAX_DECOMPRESSED_BYTES, compressPayloadGzipBase64Url } from '../filterUrlCompression';
import { buildGroupFilterPreferences, GROUP_FILTER_STORAGE_KEY } from '../groups';
import {
  createDefaultNearbyFilters,
  NOTE_FILTERS_STORAGE_KEY,
  withAuthorSelection,
  withEmojiSelection,
} from '../noteFilters';

describe('filterUrlCodec v1 serialization, compression fallback, and security hardening', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('omits defaults cleanly and treats ?v=1 alone as explicit v1 defaults ignoring localStorage', async () => {
    // Seed unrelated localStorage preferences
    window.localStorage.setItem(
      GROUP_FILTER_STORAGE_KEY,
      JSON.stringify({ mode: 'custom', selectedGroupKeys: ['saved-local'], includeUngrouped: false })
    );
    window.localStorage.setItem(
      NOTE_FILTERS_STORAGE_KEY,
      JSON.stringify({ searchTerm: 'local-only', datePreset: '30d' })
    );

    const defaults = createDefaultV1Payload();
    const params = encodePayloadToSearchParams(defaults);
    expect(params.toString()).toBe('v=1');

    const decoded = await decodeFilterUrlSearch('?v=1');
    expect(decoded.status).toBe('ok');
    if (decoded.status === 'ok') {
      expect(decoded.compressed).toBe(false);
      expect(decoded.payload.groupPreferences.mode).toBe('unrestricted');
      expect(decoded.payload.groupPreferences.selectedGroupKeys).toEqual([]);
      expect(decoded.payload.groupPreferences.includeUngrouped).toBe(true);
      expect(decoded.payload.filters.searchTerm).toBe('');
      expect(decoded.payload.filters.datePreset).toBe('all');
      expect(decoded.payload.geoArea).toBeNull();
    }
  });

  it('produces deterministic output across different array insertion orders and normalizes groups', async () => {
    const a = sanitizePayloadForPublicSharing(
      {
        ...withEmojiSelection(
          withAuthorSelection(createDefaultNearbyFilters('nearby'), {
            mode: 'include',
            values: ['name:zoe', 'name:alice', 'name:zoe'],
          }),
          { mode: 'include', values: ['👨‍👩‍👧‍👦', '☕', '☕'] }
        ),
        languages: ['es-ES', 'en-US'],
        colors: ['#3B82F6', '#0d9488'],
        datePreset: '7d',
      },
      buildGroupFilterPreferences(
        { mode: 'include', values: ['  Baños Públicos ', 'Empleos', 'empleos'] },
        true
      )
    );

    const b = sanitizePayloadForPublicSharing(
      {
        ...withEmojiSelection(
          withAuthorSelection(createDefaultNearbyFilters('nearby'), {
            mode: 'include',
            values: ['name:alice', 'name:zoe'],
          }),
          { mode: 'include', values: ['☕', '👨‍👩‍👧‍👦'] }
        ),
        languages: ['en-US', 'es-ES'],
        colors: ['#0d9488', '#3b82f6'],
        datePreset: '7d',
      },
      buildGroupFilterPreferences(
        { mode: 'include', values: ['empleos', 'baños públicos'] },
        true
      )
    );

    expect(encodePayloadToSearchParams(a).toString()).toBe(
      encodePayloadToSearchParams(b).toString()
    );

    const decoded = await decodeFilterUrlSearch(`?${encodePayloadToSearchParams(a).toString()}`);
    expect(decoded.status).toBe('ok');
    if (decoded.status === 'ok') {
      expect(decoded.payload.groupPreferences.selectedGroupKeys).toEqual([
        'baños públicos',
        'empleos',
      ]);
      expect(decoded.payload.filters.emojis).toEqual(['☕', '👨‍👩‍👧‍👦']);
      expect(decoded.payload.filters.authors).toEqual(['name:alice', 'name:zoe']);
      expect(decoded.payload.filters.datePreset).toBe('7d');
    }
  });

  it('round-trips every Group + Ungrouped state, exclusion mode, and custom date ranges', async () => {
    const payload = sanitizePayloadForPublicSharing(
      {
        ...withEmojiSelection(
          withAuthorSelection(createDefaultNearbyFilters('nearby'), {
            mode: 'exclude',
            values: ['id:u-bad'],
          }),
          { mode: 'none' }
        ),
        datePreset: 'custom',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        noteType: 'text',
        contentFormat: 'markdown',
        edited: 'edited',
        expirationStatus: 'with_expiration',
        sortBy: 'newest',
      },
      buildGroupFilterPreferences({ mode: 'exclude', values: ['empleos'] }, false),
      {
        geoArea: { lat: 40.416775, lng: -3.70379, radius: 1500 },
      }
    );

    const res = await buildShareableFilterUrl({
      origin: 'https://spotheon.app',
      pathname: '/list',
      payload,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.compressed).toBe(false);
    expect(res.url).toContain('gx=empleos');
    expect(res.url).toContain('gu=0');
    expect(res.url).toContain('em=none');
    expect(res.url).toContain('ax=id%3Au-bad');
    expect(res.url).toContain('date=custom');
    expect(res.url).toContain('from=2026-01-01');
    expect(res.url).toContain('to=2026-01-31');
    expect(res.url).toContain('r=1500');

    const parsed = new URL(res.url);
    const decoded = await decodeFilterUrlSearch(parsed.search);
    expect(decoded.status).toBe('ok');
    if (decoded.status === 'ok') {
      expect(decoded.payload.groupPreferences.selectionMode).toBe('exclude');
      expect(decoded.payload.groupPreferences.excludedGroupKeys).toEqual(['empleos']);
      expect(decoded.payload.groupPreferences.includeUngrouped).toBe(false);
      expect(decoded.payload.filters.emojiMode).toBe('none');
      expect(decoded.payload.filters.authorMode).toBe('exclude');
      expect(decoded.payload.filters.authors).toEqual(['id:u-bad']);
      expect(decoded.payload.filters.datePreset).toBe('custom');
      expect(decoded.payload.filters.dateFrom).toBe('2026-01-01');
      expect(decoded.payload.filters.dateTo).toBe('2026-01-31');
      expect(decoded.payload.geoArea).toEqual({
        lat: 40.416775,
        lng: -3.70379,
        radius: 1500,
      });
    }
  });

  it('excludes private, onlyMine, and moderation filters when preparing public share links and reports warnings', () => {
    const privateFilters = {
      ...createDefaultNearbyFilters('my_notes'),
      onlyMine: true,
      privacies: ['public', 'private', 'unlisted'] as ('public' | 'private' | 'unlisted')[],
      moderationStates: ['visible', 'pending_review', 'removed'] as (
        | 'visible'
        | 'pending_review'
        | 'removed'
      )[],
      expirationStatus: 'expired' as const,
    };
    const analysis = analyzeShareableFilters(
      privateFilters,
      buildGroupFilterPreferences({ mode: 'all' }, true),
      'my_notes'
    );
    expect(analysis.canShare).toBe(true);
    expect(analysis.excludedRestrictions).toEqual([
      'my_notes_tab',
      'only_mine',
      'private_visibility',
      'unlisted_visibility',
      'moderation_state',
      'expired_status',
    ]);

    const clean = sanitizePayloadForPublicSharing(
      privateFilters,
      buildGroupFilterPreferences({ mode: 'all' }, true)
    );
    expect(clean.filters.onlyMine).toBe(false);
    expect(clean.filters.privacies).toEqual(['public']);
    expect(clean.filters.moderationStates).toEqual(['visible']);
    expect(clean.filters.expirationStatus).toBe('all');
  });

  it('strips noteId while preserving non-filter params in share URLs and merge/strip helpers', async () => {
    const currentSearch = new URLSearchParams('?noteId=secret-note&utm_source=newsletter&foo=bar');
    const res = await buildShareableFilterUrl({
      origin: 'https://spotheon.app',
      pathname: '/map',
      payload: createDefaultV1Payload(),
      preserveUnknownParams: currentSearch,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.url).not.toContain('noteId');
    expect(res.url).toContain('utm_source=newsletter');
    expect(res.url).toContain('foo=bar');

    const stripped = stripFilterSearchParams('?v=1&g=events&utm_source=newsletter');
    expect(stripped).toBe('?utm_source=newsletter');

    const merged = mergeFilterSearchParams('?v=1&g=old&utm_source=promo', new URLSearchParams('v=1&g=new'));
    expect(merged).toBe('?v=1&g=new&utm_source=promo');
  });

  it('triggers GZIP + Base64URL fallback when conventional URL exceeds 1800 chars and round-trips losslessly', async () => {
    // 10 long normalized groups (each 60 chars, MAX_GROUP_LENGTH) + 20 multi-codepoint emojis + 10 long authors (each ~100 chars) + 100 char search
    const longGroups = Array.from(
      { length: 10 },
      (_, i) => `neighborhood-community-board-${String(i).padStart(2, '0')}-${'a'.repeat(28)}`
    );
    const twentyComplexEmojis = [
      '👨‍👩‍👧‍👦', '👩‍🚀', '🧑‍💻', '🏳️‍🌈', '🇺🇸',
      '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '👩‍🔬', '👨‍🍳', '🧗‍♀️', '🚴‍♂️',
      '☕', '🎵', '📍', '🚀', '🌳',
      '🎨', '🍔', '⚽', '📚', '🎉',
    ];
    const longAuthors = Array.from(
      { length: 10 },
      (_, i) => `id:user-${String(i).padStart(2, '0')}-${'x'.repeat(85)}`
    );

    const maxFilters = {
      ...withEmojiSelection(
        withAuthorSelection(createDefaultNearbyFilters('nearby'), {
          mode: 'include',
          values: longAuthors,
        }),
        { mode: 'include', values: twentyComplexEmojis }
      ),
      searchTerm: 'Café Cultura Community '.repeat(4) + '12345678',
      languages: ['en-US', 'es-ES', 'fr-FR'],
      colors: ['#0d9488', '#3b82f6'],
      datePreset: '30d' as const,
    };

    const maxPayload = sanitizePayloadForPublicSharing(
      maxFilters,
      buildGroupFilterPreferences({ mode: 'include', values: longGroups }, false),
      { geoArea: { lat: 40.416775, lng: -3.70379, zoom: 15 } }
    );

    const conventionalParams = encodePayloadToSearchParams(maxPayload);
    const rawLength = `https://spotheon.app/map?${conventionalParams.toString()}`.length;
    expect(rawLength).toBeGreaterThan(SHARE_URL_LENGTH_BUDGET);

    const built = await buildShareableFilterUrl({
      origin: 'https://spotheon.app',
      pathname: '/map',
      payload: maxPayload,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.compressed).toBe(true);
    expect(built.length).toBeLessThanOrEqual(SHARE_URL_LENGTH_BUDGET);
    expect(built.url).toContain('?v=1&f=');

    const parsed = new URL(built.url);
    expect(parseConventionalFilterUrlSearch(parsed.search).status).toBe('compressed');

    const decoded = await decodeFilterUrlSearch(parsed.search);
    expect(decoded.status).toBe('ok');
    if (decoded.status === 'ok') {
      expect(decoded.compressed).toBe(true);
      expect(decoded.payload.groupPreferences.selectedGroupKeys).toEqual(longGroups);
      expect(decoded.payload.groupPreferences.includeUngrouped).toBe(false);
      expect(decoded.payload.filters.emojis).toHaveLength(20);
      expect(decoded.payload.filters.authors).toEqual(longAuthors);
      expect(decoded.payload.filters.searchTerm).toBe(maxFilters.searchTerm);
      expect(decoded.payload.geoArea).toEqual({
        lat: 40.416775,
        lng: -3.70379,
        zoom: 15,
      });
    }
  });

  it('rejects compressed URLs exceeding budget explicitly without silent truncation', async () => {
    const payload = sanitizePayloadForPublicSharing(
      createDefaultNearbyFilters('nearby'),
      buildGroupFilterPreferences({ mode: 'include', values: ['events', 'community'] }, true)
    );
    const res = await buildShareableFilterUrl({
      origin: 'https://spotheon.app',
      pathname: '/map',
      payload,
      budget: 35,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('exceeds_url_budget');
    }
  });

  it('rejects unsupported versions, oversized limits in URL, invalid params, corrupt GZIP, and oversized gzip payloads', async () => {
    expect(parseConventionalFilterUrlSearch('?v=2&g=events')).toEqual({
      status: 'error',
      reason: 'unsupported_version',
    });
    expect(parseConventionalFilterUrlSearch('?g=events')).toEqual({
      status: 'error',
      reason: 'unsupported_version',
    });

    // >10 groups injected directly in URL
    const elevenGroupsQuery =
      '?v=1&' + Array.from({ length: 11 }, (_, i) => `g=group-${i}`).join('&');
    expect(parseConventionalFilterUrlSearch(elevenGroupsQuery)).toEqual({
      status: 'error',
      reason: 'selection_limit_exceeded',
    });

    // Invalid privacy / coordinates / mixed f + g
    expect(parseConventionalFilterUrlSearch('?v=1&priv=private')).toEqual({
      status: 'error',
      reason: 'invalid_parameter',
    });
    expect(parseConventionalFilterUrlSearch('?v=1&lat=99&lng=0')).toEqual({
      status: 'error',
      reason: 'invalid_parameter',
    });
    expect(parseConventionalFilterUrlSearch('?v=1&f=abc&g=events')).toEqual({
      status: 'error',
      reason: 'invalid_parameter',
    });

    // Malformed compressed token
    const badCompressed = await decodeFilterUrlSearch('?v=1&f=not-valid-gzip-base64');
    expect(badCompressed).toEqual({
      status: 'error',
      reason: 'malformed_compressed_payload',
    });

    // GZIP bomb > MAX_DECOMPRESSED_BYTES
    const hugeJson = JSON.stringify({ q: 'a'.repeat(MAX_DECOMPRESSED_BYTES + 2048) });
    const hugeToken = await compressPayloadGzipBase64Url(hugeJson);
    const bombRes = await decodeFilterUrlSearch(`?v=1&f=${hugeToken}`);
    expect(bombRes).toEqual({
      status: 'error',
      reason: 'decompressed_too_large',
    });
  });
});
