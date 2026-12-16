import { QUERY_SIZE, type ImportPlan, type Checkpoint } from './csvPlan';
import type { Candidate, ImportStore, Operation } from './csvFirestore';

export type Stop = 'paused' | 'cancelled';
const known = new Set(['resource-exhausted', 'unavailable', 'deadline-exceeded', 'permission-denied',
  'unauthenticated', 'offline', 'conflict', 'dense', 'storage', 'busy', 'invalid-argument']);

export function importErrorCode(error: unknown) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'deadline-exceeded';
    const code = (error as Error & { code?: string }).code ?? error.message;
    if (['already-exists', 'failed-precondition', 'aborted', 'not-found'].includes(code)) return 'conflict';
    if (code.startsWith('auth/')) return 'unauthenticated';
    if (known.has(code)) return code;
  }
  return 'unavailable';
}

function matches(op: Operation, doc: Candidate) {
  if (op.clearGroup && 'group' in doc.values) return false;
  return Object.entries(op.fields).every(([key, value]) => {
    if (key !== 'location') return doc.values[key] === value;
    const point = doc.values.location as Record<string, number> | undefined;
    return Object.entries(value as Record<string, number>).every(([axis, n]) => point?.[axis] === n);
  });
}

// Commit is atomic. Only retry when ALL preconditions still hold. A mixed
// result may mean concurrent edits or deletion, so stop for manual review.
async function reconcile(batch: Operation[], store: ImportStore) {
  const found = new Map<string, Candidate>();
  for (let start = 0; start < batch.length; start += QUERY_SIZE) {
    const keys = batch.slice(start, start + QUERY_SIZE).map(op => op.id);
    for (const doc of await store.lookup('ids', keys)) found.set(doc.id, doc);
  }
  if (batch.every(op => found.get(op.id)?.version === op.version)) return false;
  if (batch.every(op => {
    const doc = found.get(op.id);
    return doc && doc.version !== op.version && matches(op, doc);
  })) return true;
  throw new Error('conflict');
}

export async function executePlan(
  plan: ImportPlan, initial: Checkpoint, store: ImportStore,
  save: (checkpoint: Checkpoint) => Promise<void>, stop: () => Stop | undefined,
) {
  const start = Date.now();
  const size = plan.defaults.batchSize;
  let state = initial;
  async function persist(change: Partial<Checkpoint>) {
    const next = { ...state, ...change, elapsed: initial.elapsed + Date.now() - start };
    await save(next);
    state = next;
  }
  while (state.confirmed < plan.prepared.batchCount) {
    const requested = stop();
    if (requested) {
      await persist({ status: requested });
      return;
    }
    const number = state.confirmed + 1;
    const batch = plan.operations.slice(state.confirmed * size, number * size);
    let verified = false;
    let sending = false;
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('offline');
      if (state.uncertain) verified = await reconcile(batch, store);
      if (!verified) {
        // Durable intent before issuing even the first request.
        await persist({ status: 'running', uncertain: true, failed: false });
        const interrupted = stop();
        if (interrupted) {
          await persist({ status: interrupted, uncertain: false });
          return;
        }
        sending = true;
        await store.commit(batch);
      }
    } catch (error) {
      const code = importErrorCode(error);
      if (code === 'storage' || code === 'busy') throw error;
      const rejected = sending && ['permission-denied', 'unauthenticated', 'invalid-argument', 'resource-exhausted'].includes(code);
      await persist({
        status: stop() ?? 'paused', uncertain: !rejected && state.uncertain, failed: rejected,
        errors: [...state.errors, { batch: number, code }],
      });
      return;
    }
    await persist({
      confirmed: number, uncertain: false, failed: false,
      verified: verified ? [...state.verified, number] : state.verified,
      status: number === plan.prepared.batchCount ? 'complete' : 'running',
    });
  }
}

export function progressCounts(plan: ImportPlan, state: Checkpoint) {
  const size = plan.defaults.batchSize;
  const total = plan.operations.length;
  const done = Math.min(total, state.confirmed * size);
  const active = Math.min(total - done, size);
  const uncertain = state.uncertain ? active : 0;
  const failed = state.failed ? active : 0;
  const verified = state.verified.reduce((sum, n) => sum + Math.min(size, total - (n - 1) * size), 0);
  const checked = new Set(state.verified);
  let updated = 0;
  for (let i = 0; i < done; i++) {
    if (plan.operations[i].version && !checked.has(Math.floor(i / size) + 1)) updated++;
  }
  return {
    done, created: done - updated - verified, updated, verified, uncertain, failed,
    remaining: total - done - uncertain - failed, percent: total ? Math.floor(100 * done / total) : 100,
  };
}
