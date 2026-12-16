import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { auth, fetchAppCheckTokenResult, importTarget, logAnalyticsEvent } from '../firebase';
import { importJournal } from '../lib/csvCheckpoint';
import { csvFirestore } from '../lib/csvFirestore';
import { executePlan, importErrorCode, progressCounts, type Stop } from '../lib/csvExecution';
import { buildPlan, initialProgress, type CsvInput, type ImportPlan } from '../lib/csvPlan';
import type { PreparedImportResult } from '../lib/csv';
import { setImportActivity } from './useImportActivity';
import { startTrace } from '../services/performance';

export function useCsvImport(user: User | null) {
  const [plan, setPlan] = useState<ImportPlan>();
  const [state, setState] = useState(initialProgress);
  const [phase, setPhase] = useState<'loading' | 'checking' | 'writing' | 'idle'>('loading');
  const [problem, setProblem] = useState('');
  const [checks, setChecks] = useState({ queries: 0, reads: 0 });
  const [request, setRequest] = useState<Stop>();
  const stop = useRef<Stop | undefined>(undefined);
  const mounted = useRef(false);
  const key = importTarget.database + '/' + user?.uid;
  const journal = useMemo(() => importJournal(key), [key]);
  const store = useMemo(() => csvFirestore(importTarget, async () => {
    if (!user?.emailVerified || auth.currentUser?.uid !== user.uid) throw new Error('unauthenticated');
    const [token, check] = await Promise.all([user.getIdToken(), fetchAppCheckTokenResult()]);
    const headers: Record<string, string> = { Authorization: 'Bearer ' + token };
    if (check.token) headers['X-Firebase-AppCheck'] = check.token;
    return headers;
  }), [user]);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    journal.load().then(saved => {
      if (!active || !saved) return;
      setPlan(saved.plan);
      setState(saved.state.status === 'running' ? { ...saved.state, status: 'paused' } : saved.state);
    }).catch(() => {
      if (active) setProblem('storage');
    }).finally(() => {
      if (active) setPhase('idle');
    });
    return () => {
      active = mounted.current = false;
      stop.current = 'paused';
    };
  }, [journal]);

  function interrupt(reason: Stop) {
    stop.current = reason;
    setRequest(reason);
  }

  async function check(input: CsvInput, local: PreparedImportResult) {
    if (phase !== 'idle' || !user?.emailVerified) return;
    setProblem('');
    setChecks({ queries: 0, reads: 0 });
    setPhase('checking');
    stop.current = undefined;
    try {
      const next = await buildPlan(input, local, store, (queries, reads) => {
        if (!mounted.current || stop.current) throw new Error('cancelled');
        setChecks({ queries, reads });
      });
      if (!mounted.current || stop.current) return;
      const progress = initialProgress();
      if (!next.operations.length) progress.status = 'complete';
      await journal.save(progress, next);
      setPlan(next);
      setState(progress);
    } catch (error) {
      if (!stop.current) setProblem(importErrorCode(error));
    } finally {
      setPhase('idle');
      setRequest(undefined);
    }
  }

  async function run() {
    if (!plan || phase !== 'idle' || !user?.emailVerified || user.uid !== plan.uid) return;
    setProblem('');
    setPhase('writing');
    stop.current = undefined;
    let last = state;
    const trace = startTrace('admin_csv_import', { batch_size: String(plan.defaults.batchSize) });
    const execute = async () => {
      setImportActivity(true);
      try {
        await executePlan(plan, state, store, async next => {
          await journal.save(next);
          last = next;
          setState(next);
        }, () => stop.current);
      } finally {
        setImportActivity(false);
      }
    };
    try {
      if (navigator.locks) {
        await navigator.locks.request(key, { ifAvailable: true }, async lock => {
          if (!lock) throw new Error('busy');
          await execute();
        });
      } else await execute();
    } catch (error) {
      setProblem(importErrorCode(error));
    } finally {
      setPhase('idle');
      setRequest(undefined);
      const { created, updated, failed } = progressCounts(plan, last);
      const stats = { created_count: created, updated_count: updated, failed_count: failed, total_batches: last.confirmed };
      trace?.stop(stats);
      void logAnalyticsEvent('admin_csv_import', stats);
    }
  }

  async function clear() {
    if (phase !== 'idle') return;
    try {
      if (plan) await journal.save();
      setPlan(undefined);
      setState(initialProgress());
      setProblem('');
    } catch (error) {
      setProblem(importErrorCode(error));
    }
  }

  return { plan, state, phase, request, interrupt, check, run, clear, checks,
    problem: problem || (phase === 'idle' && state.status === 'paused' && state.errors.at(-1)?.batch === state.confirmed + 1
      ? state.errors.at(-1)!.code : '') };
}
