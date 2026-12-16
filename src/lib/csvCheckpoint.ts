import { Timestamp } from 'firebase/firestore';
import type { Checkpoint, ImportPlan } from './csvPlan';

// Only the small cursor changes between commits. The immutable ordered plan
// plus that cursor identifies all processed, skipped and pending records.
export function importJournal(key: string) {
  let revision: string | undefined;
  function open() {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('spotheon-csv-v1', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('plans');
        request.result.createObjectStore('progress');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('storage'));
    });
  }

  async function transact<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction, done: (value: T) => void) => void) {
    let db: IDBDatabase | undefined;
    try {
      db = await open();
      const connection = db;
      return await new Promise<T>((resolve, reject) => {
        const tx = connection.transaction(['plans', 'progress'], mode);
        let result: T;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(new Error(tx.error ? 'storage' : 'busy'));
        run(tx, value => { result = value; });
      });
    } catch (error) {
      throw new Error(error instanceof Error && error.message === 'busy' ? 'busy' : 'storage', { cause: error });
    } finally {
      db?.close();
    }
  }

  return {
    async load() {
      const entry = await transact<{ plan: ImportPlan; state: Checkpoint; revision: string } | undefined>('readonly', (tx, done) => {
        const plan = tx.objectStore('plans').get(key);
        const progress = tx.objectStore('progress').get(key);
        progress.onsuccess = () => done(progress.result && { ...progress.result, plan: plan.result });
      });
      revision = entry?.revision;
      if (entry) {
        for (const { payload } of entry.plan.prepared.rows) {
          if (!payload) continue;
          for (const field of ['customUpdatedAt', 'expiresAt'] as const) {
            const stamp = payload[field];
            if (stamp) payload[field] = new Timestamp(stamp.seconds, stamp.nanoseconds);
          }
        }
      }
      return entry;
    },
    async save(state?: Checkpoint, plan?: ImportPlan) {
      const next = state ? crypto.randomUUID() : undefined;
      await transact<void>('readwrite', (tx, done) => {
        const progress = tx.objectStore('progress');
        const current = progress.get(key);
        current.onsuccess = () => {
          if (revision !== current.result?.revision) return tx.abort();
          if (!state) {
            progress.delete(key);
            tx.objectStore('plans').delete(key);
          } else {
            if (plan) tx.objectStore('plans').put(plan, key);
            progress.put({ revision: next, state }, key);
          }
          done();
        };
      });
      revision = next;
    },
  };
}
