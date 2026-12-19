import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCallable, mockHttpsCallable, mockAuth } = vi.hoisted(() => ({
  mockCallable: vi.fn(),
  mockHttpsCallable: vi.fn(),
  mockAuth: { currentUser: { uid: 'user-a' } as { uid: string } | null },
}));

vi.mock('firebase/functions', () => ({
  getFunctions: () => ({ _mockFunctions: true }),
  httpsCallable: (...args: unknown[]) => {
    mockHttpsCallable(...args);
    return (...callArgs: unknown[]) => mockCallable(...callArgs);
  },
}));

vi.mock('../../firebase', () => ({
  auth: mockAuth,
}));

import {
  clearNoteTranslationCache,
  configureNoteTranslationCacheForTests,
  getNoteTranslationCacheStats,
  resetNoteTranslationCacheForTests,
  translateNoteText,
} from '../noteTranslation';

describe('noteTranslation bounded cache, dedupe, and user isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetNoteTranslationCacheForTests();
    mockAuth.currentUser = { uid: 'user-a' };
  });

  afterEach(() => {
    vi.useRealTimers();
    resetNoteTranslationCacheForTests();
  });

  it.each(['all', 'non-public'] as const)('invalidates in-flight private data on %s clear', async scope => {
    const pending = Promise.withResolvers<{ data: { text: string } }>();
    mockCallable.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: { text: 'fresh' } });
    const request = () => translateNoteText('secret', 'en', 'es', { privacy: 'private' });
    const old = request();
    mockAuth.currentUser = null;
    clearNoteTranslationCache(scope);
    mockAuth.currentUser = { uid: 'user-a' };
    const fresh = request();
    pending.resolve({ data: { text: 'stale' } });
    await expect(old).rejects.toThrow('session changed');
    await expect(fresh).resolves.toEqual({ text: 'fresh' });
    await expect(request()).resolves.toEqual({ text: 'fresh' });
    expect(mockCallable).toHaveBeenCalledTimes(2);
  });

  it('rejects an account switch even before cache cleanup', async () => {
    mockCallable.mockResolvedValueOnce({ data: { text: 'stale' } });
    const old = translateNoteText('secret', 'en', 'es', { privacy: 'private' });
    mockAuth.currentUser = { uid: 'user-b' };
    await expect(old).rejects.toThrow('session changed');
    expect(getNoteTranslationCacheStats().size).toBe(0);
  });

  it('caches repeated public note translations and deduplicates concurrent in-flight calls', async () => {
    let resolveInFlight!: (res: { data: { text: string } }) => void;
    mockCallable.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInFlight = resolve;
        })
    );

    const p1 = translateNoteText('Bonjour', 'fr', 'es', { noteId: 'pub-1', privacy: 'public' });
    const p2 = translateNoteText('Bonjour', 'fr', 'es', { noteId: 'pub-1', privacy: 'public' });

    expect(mockCallable).toHaveBeenCalledTimes(1);
    resolveInFlight({ data: { text: 'Hola' } });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ text: 'Hola' });
    expect(r2).toEqual({ text: 'Hola' });

    // Third call hits LRU cache directly with zero callable invocations
    const r3 = await translateNoteText('Bonjour', 'fr', 'es', { noteId: 'pub-1', privacy: 'public' });
    expect(r3).toEqual({ text: 'Hola' });
    expect(mockCallable).toHaveBeenCalledTimes(1);

    const stats = getNoteTranslationCacheStats();
    expect(stats.hits).toBe(1);
    expect(stats.inFlightDeduped).toBe(1);
    expect(stats.misses).toBe(1);
  });

  it('invalidates automatically when note content changes and never caches failed calls', async () => {
    mockCallable
      .mockRejectedValueOnce(new Error('temporary error'))
      .mockResolvedValueOnce({ data: { text: 'Hola v1' } })
      .mockResolvedValueOnce({ data: { text: 'Hola v2' } });

    await expect(
      translateNoteText('Bonjour v1', 'fr', 'es', { noteId: 'n1', privacy: 'public' })
    ).rejects.toThrow('temporary error');

    const firstOk = await translateNoteText('Bonjour v1', 'fr', 'es', { noteId: 'n1', privacy: 'public' });
    expect(firstOk.text).toBe('Hola v1');

    // Different content forces fresh hash & translation
    const secondOk = await translateNoteText('Bonjour v2', 'fr', 'es', { noteId: 'n1', privacy: 'public' });
    expect(secondOk.text).toBe('Hola v2');
    expect(mockCallable).toHaveBeenCalledTimes(3);
  });

  it('enforces bounded LRU eviction and TTL expiration', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    configureNoteTranslationCacheForTests({ maxEntries: 2, ttlMs: 10_000 });
    mockCallable.mockImplementation(async (req: { text: string }) => ({
      data: { text: `ES:${req.text}` },
    }));

    await translateNoteText('One', 'en', 'es', { noteId: 'n1', privacy: 'public' });
    await translateNoteText('Two', 'en', 'es', { noteId: 'n2', privacy: 'public' });
    // Access 'One' to make 'Two' least recently used
    await translateNoteText('One', 'en', 'es', { noteId: 'n1', privacy: 'public' });
    // Insert 'Three' -> evicts 'Two'
    await translateNoteText('Three', 'en', 'es', { noteId: 'n3', privacy: 'public' });

    expect(getNoteTranslationCacheStats().size).toBe(2);
    expect(getNoteTranslationCacheStats().evictions).toBe(1);

    // 'One' is still cached, 'Two' was evicted
    await translateNoteText('One', 'en', 'es', { noteId: 'n1', privacy: 'public' });
    expect(mockCallable).toHaveBeenCalledTimes(3);
    await translateNoteText('Two', 'en', 'es', { noteId: 'n2', privacy: 'public' });
    expect(mockCallable).toHaveBeenCalledTimes(4);

    // Advance past 10s TTL -> forces fresh translation
    vi.advanceTimersByTime(10_001);
    await translateNoteText('Two', 'en', 'es', { noteId: 'n2', privacy: 'public' });
    expect(mockCallable).toHaveBeenCalledTimes(5);
  });

  it('isolates private/unlisted translations per viewer UID and clears cache cleanly on logout', async () => {
    mockCallable
      .mockResolvedValueOnce({ data: { text: 'Secreto A' } })
      .mockResolvedValueOnce({ data: { text: 'Secreto B' } })
      .mockResolvedValueOnce({ data: { text: 'Secreto A reload' } });

    mockAuth.currentUser = { uid: 'user-a' };
    const resA = await translateNoteText('Secret note', 'en', 'es', { noteId: 'priv-1', privacy: 'private' });
    expect(resA.text).toBe('Secreto A');

    // Switching user must NOT serve user-a's private translation
    mockAuth.currentUser = { uid: 'user-b' };
    const resB = await translateNoteText('Secret note', 'en', 'es', { noteId: 'priv-1', privacy: 'private' });
    expect(resB.text).toBe('Secreto B');
    expect(mockCallable).toHaveBeenCalledTimes(2);

    // Explicit logout clear purges entries immediately
    clearNoteTranslationCache('non-public');
    mockAuth.currentUser = { uid: 'user-a' };
    const resA2 = await translateNoteText('Secret note', 'en', 'es', { noteId: 'priv-1', privacy: 'private' });
    expect(resA2.text).toBe('Secreto A reload');
    expect(mockCallable).toHaveBeenCalledTimes(3);
  });
});
