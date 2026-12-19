import { existsSync, readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { autoMapHeaders, parseCsv, validateAndPrepareNotes } from '../csv';
import { buildPlan, initialProgress, manifest, remainingCsv, type Checkpoint, type CsvInput } from '../csvPlan';
import { executePlan, progressCounts } from '../csvExecution';
import type { Candidate, ImportStore } from '../csvFirestore';

beforeAll(() => vi.stubGlobal('crypto', webcrypto));
afterAll(() => vi.unstubAllGlobals());

function synthetic(n: number) {
  return ['id,content,lat,lng', ...Array.from({ length: n }, (_, i) =>
    ['row_' + i, 'Test ' + i, -34 + i / 100000, -56].join(','))].join('\n');
}

function prepare(text: string, size = 50, skip = true) {
  const { rows, headers, delimiter } = parseCsv(text);
  const input: CsvInput = { uid: 'test', text, name: 'notes.csv', delimiter, mapping: autoMapHeaders(headers),
    defaults: { type: 'text', privacy: 'public', language: 'es-ES', authorName: 'Test', color: '#0d9488',
      emoji: '📍', maxContentLength: 2000, skipDuplicates: skip, batchSize: size } };
  const local = validateAndPrepareNotes(rows, headers, input.mapping, input.defaults, [], input.uid);
  return { input, local };
}

function mockStore() {
  const docs = new Map<string, Candidate>();
  const metric = { queries: 0, reads: 0, writes: 0, commits: 0 };
  const store: ImportStore = {
    async lookup(by, keys) {
      const result = by === 'ids' ? keys.flatMap(id => docs.get(id) ?? [])
        : [...docs.values()].filter(doc => keys.includes((doc.values.location as { lat: number }).lat.toFixed(6)));
      metric.queries++;
      metric.reads += Math.max(1, result.length);
      return result;
    },
    async commit(ops) {
      if (ops.some(op => docs.get(op.id)?.version !== op.version)) throw new Error('already-exists');
      metric.commits++;
      metric.writes += ops.length;
      for (const op of ops) docs.set(op.id, { id: op.id, values: op.fields, version: 'v' + metric.commits });
    },
  };
  return { store, docs, metric };
}

const file = 'data_to_import/beneficios_uruguay_20261214/spotheon_beneficios_uy_20261216.csv';
const original = () => existsSync(file) ? readFileSync(file, 'utf8') : synthetic(3450);
const save = () => {
  let state = initialProgress();
  return { load: () => state, put: async (next: Checkpoint) => { state = structuredClone(next); } };
};
const nonstop = () => undefined;

it.each([100, 500, 1000])('writes only changed IDs in update mode for %i co-located notes', async count => {
  const text = synthetic(count).replace(/,-[\d.]+,-56/g, ',-34,-56');
  const plan = (data: string) => {
    const { input, local } = prepare(data, 50, false);
    return buildPlan(input, local, store);
  };
  const { store, docs, metric } = mockStore();
  const first = await plan(text);
  const journal = save();
  await executePlan(first, journal.load(), store, journal.put, nonstop);
  expect(metric.writes).toBe(count);
  const saved = docs.get('row_0')!;
  Object.assign(saved.values, { privacy: 'private', moderationState: 'removed', expiresAt: '2099-01-01T00:00:00.000Z' });
  const same = await plan(text);
  expect(same.prepared.unchangedCount).toBe(count);
  expect(same.operations).toHaveLength(0);
  const changed = await plan(text.replace('Test 0', 'Edited'));
  expect(changed.operations).toHaveLength(1);
  for (const key of ['privacy', 'moderationState', 'expiresAt']) expect(changed.operations[0].fields).not.toHaveProperty(key);
  console.info('CSV co-located', { count, queries: first.queries, writes: metric.writes, commits: metric.commits,
    repeatQueries: same.queries, unchanged: same.prepared.unchangedCount, changed: changed.operations.length });
  saved.version = 'concurrent';
  await expect(store.commit(changed.operations)).rejects.toThrow('already-exists');
}, 30000);

it.each([3450, 10000])('imports %i unique rows once, then skips every ID', async count => {
  const start = performance.now();
  const validate = vi.fn(prepare);
  const { input, local } = validate(count === 3450 ? original() : synthetic(count));
  const { store, metric, docs } = mockStore();
  const journal = save();
  const plan = await buildPlan(input, local, store);
  expect(plan.operations).toHaveLength(count);
  await executePlan(plan, journal.load(), store, journal.put, nonstop);
  expect(docs.size).toBe(count);
  expect(metric.writes).toBe(count);
  expect(metric.queries).toBe(plan.queries);
  expect(metric.reads).toBe(plan.reads);
  expect(metric.commits).toBe(Math.ceil(count / 50));
  expect(validate).toHaveBeenCalledTimes(1);
  console.info({ count, real: count === 3450 && existsSync(file), ...metric, validations: validate.mock.calls.length,
    public: plan.operations.filter(op => op.fields.privacy === 'public').length, ms: performance.now() - start });
  const repeat = await buildPlan(input, local, store);
  expect(repeat.existing).toBe(count);
  expect(repeat.operations).toHaveLength(0);
  expect(plan.prepared.duplicateCount).toBe(0);
  expect(progressCounts(plan, journal.load()).created).toBe(count);
}, 120000);

it('recovers 39 × 20, including a lost reply to batch 40, and checks both legacy starting points', async () => {
  const { input, local } = prepare(original(), 20);
  const { store, docs, metric } = mockStore();
  const plan = await buildPlan(input, local, store);
  const journal = save();
  await executePlan(plan, journal.load(), store, journal.put, () => metric.commits === 39 ? 'paused' : undefined);
  expect(journal.load().confirmed).toBe(39);
  for (const existing of [780, 800]) {
    if (existing === 800) {
      const lost = { ...store, commit: async (...args: Parameters<ImportStore['commit']>) => {
        await store.commit(...args);
        throw new Error('deadline-exceeded');
      } };
      await executePlan(plan, journal.load(), lost, journal.put, nonstop);
      expect(progressCounts(plan, journal.load())).toMatchObject({ created: 780, uncertain: 20, failed: 0 });
    }
    const legacy = await buildPlan(input, local, store);
    expect(legacy.existing).toBe(existing);
    expect(legacy.operations).toHaveLength(3450 - existing);
    expect(legacy.operations[0].id).toBe(plan.operations[existing].id);
    console.info({ existing, reads: legacy.reads, queries: legacy.queries, writes: legacy.operations.length });
  }
  const before = metric.queries;
  await executePlan(structuredClone(plan), journal.load(), store, journal.put, nonstop);
  expect(metric.queries - before).toBe(2);
  expect(docs.size).toBe(3450);
  expect(metric.writes).toBe(3450);
  expect(journal.load().verified).toEqual([40]);
  expect(plan.prepared.batchCount).toBe(173);
}, 120000);

it.each(['resource-exhausted', 'unavailable', 'permission-denied', 'unauthenticated', 'offline'])('stops on %s and resumes explicitly', async code => {
  const { input, local } = prepare(synthetic(60));
  const { store, metric } = mockStore();
  const plan = await buildPlan(input, local, store);
  const journal = save();
  const commit = vi.fn(async () => { throw new Error(code); });
  await executePlan(plan, journal.load(), { ...store, commit }, journal.put, nonstop);
  expect(commit).toHaveBeenCalledOnce();
  expect(journal.load().errors).toEqual([{ batch: 1, code }]);
  expect(parseCsv(remainingCsv(plan, journal.load())).rows).toHaveLength(60);
  await executePlan(plan, journal.load(), store, journal.put, nonstop);
  expect(metric.writes).toBe(60);
});

it('keeps a pending commit uncertain, cancels at its boundary and resumes without overwriting a concurrent create', async () => {
  const { input, local } = prepare(synthetic(3), 2);
  const { store, docs } = mockStore();
  const plan = await buildPlan(input, local, store);
  const journal = save();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let cancel = false;
  const result = executePlan(plan, journal.load(), { ...store, commit: async ops => {
    await pending;
    await store.commit(ops);
  } }, journal.put, () => cancel ? 'cancelled' : undefined);
  await Promise.resolve();
  await Promise.resolve();
  expect(manifest(plan, journal.load()).map(m => m.status)).toEqual(['uncertain', 'uncertain', 'pending']);
  cancel = true;
  finish();
  await result;
  expect(journal.load()).toMatchObject({ status: 'cancelled', confirmed: 1 });
  docs.set('row_2', { id: 'row_2', values: { content: 'other' }, version: 'v2' });
  await executePlan(plan, journal.load(), store, journal.put, nonstop);
  expect(journal.load().errors.at(-1)?.code).toBe('conflict');
  expect(docs.get('row_2')?.values.content).toBe('other');
});

it('preserves Markdown, group and inclusive Montevideo date, classifies internal and location duplicates and updates by version', async () => {
  const text = 'id,content,contentFormat,lat,lng,group,expiresAt\na,**test**,markdown,-34,-56,Events,2099-12-31\na,new,plain,1,1,,\nb,**test**,markdown,-34,-56,,';
  const { input, local } = prepare(text);
  const { store, docs } = mockStore();
  const plan = await buildPlan(input, local, store);
  expect(plan.internal).toBe(2);
  expect(plan.operations[0].fields).toMatchObject({ content: '**test**', group: 'Events', expiresAt: '2100-01-01T02:59:59.999Z' });
  await store.commit(plan.operations);
  const other = prepare(text.replace('a,**', 'different,**').split('\n').slice(0, 2).join('\n'));
  expect((await buildPlan(other.input, other.local, store)).existing).toBe(1);
  const update = prepare('id,content,lat,lng,group\na,updated,1,1,', 20, false);
  const next = await buildPlan(update.input, update.local, store);
  expect(next.operations[0]).toMatchObject({ version: 'v1', clearGroup: true });
  const journal = save();
  await executePlan(next, journal.load(), store, journal.put, nonstop);
  expect(progressCounts(next, journal.load()).updated).toBe(1);
  expect(docs.get('a')?.values.content).toBe('updated');
});

it('uses the same generated ID across plans without overwriting a later change', async () => {
  const { input, local } = prepare('content,lat,lng\nhello,11,22');
  const { store, docs } = mockStore();
  const first = await buildPlan(input, local, store);
  const second = await buildPlan(input, local, store);
  expect(first.operations[0].id).toBe(second.operations[0].id);
  await store.commit(first.operations);
  await expect(store.commit(second.operations)).rejects.toThrow('already-exists');
  expect((await buildPlan(input, local, store)).operations).toHaveLength(0);
  expect(docs.size).toBe(1);
});
