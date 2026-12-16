import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildManifestCsv } from '../lib/csv';
import { manifest, remainingCsv, type ImportPlan } from '../lib/csvPlan';
import { progressCounts } from '../lib/csvExecution';
import type { useCsvImport } from '../hooks/useCsvImport';

type Session = ReturnType<typeof useCsvImport>;

function download(content: string, file: string) {
  const type = file.endsWith('.json') ? 'application/json' : 'text/csv;charset=utf-8';
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  URL.revokeObjectURL(url);
}

const secondary = 'rounded-lg border border-stone-300 bg-white px-3 py-2 font-semibold hover:bg-stone-100 disabled:opacity-50';

export function CsvProgress({ session, plan, verified, reset }: {
  session: Session; plan: ImportPlan; verified: boolean; reset: () => void;
}) {
  const { t } = useTranslation();
  const { state, phase, request, interrupt, run } = session;
  const [confirm, setConfirm] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [offline, setOffline] = useState(!navigator.onLine);
  const running = phase === 'writing';
  const counts = useMemo(() => progressCounts(plan, state), [plan, state]);
  const spatial = useMemo(() => {
    const publicRows = plan.operations.filter(op => op.fields.privacy === 'public').length;
    return { reads: plan.operations.length * 2 + publicRows * 6, writes: publicRows * 9 };
  }, [plan]);

  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      setSeconds(running ? Math.floor((Date.now() - start) / 1000) : 0);
      setOffline(!navigator.onLine);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, state]);

  const { operations, prepared, importId, fingerprint, mapping, defaults, name, delimiter } = plan;
  const elapsed = Math.floor(state.elapsed / 1000) + (running ? seconds : 0);
  const left = counts.done ? Math.ceil(elapsed * (operations.length - counts.done) / counts.done) : null;
  const complete = state.status === 'complete';
  const status = running ? 'running' : state.status;
  const current = Math.min(prepared.batchCount, state.confirmed + 1);
  const report = () => JSON.stringify({
    name, delimiter, importId, fingerprint, mapping, defaults, state,
    queries: plan.queries, reads: plan.reads, rows: manifest(plan, state),
  }, null, 2);

  return (
    <section className="space-y-3 rounded-xl bg-white p-5 border border-stone-200 text-xs text-stone-800 tabular-nums">
      <div className="flex flex-wrap gap-3 justify-between">
        <strong className="break-all">{name} · {t('admin.csvImporter.' + status)}</strong>
        <strong>{t('admin.csvImporter.batch_progress', { current, total: prepared.batchCount })} · {counts.percent}%</strong>
      </div>
      <progress className="w-full accent-teal-700" max={100} value={counts.percent} />
      <p>{t('admin.csvImporter.analysis', { existing: plan.existing, internal: plan.internal,
        valid: prepared.rows.length - prepared.errorCount - plan.internal,
        updates: operations.filter(op => op.version).length })}</p>
      <p>{t('admin.csvImporter.cost', { queries: plan.queries, reads: plan.reads, writes: operations.length })}</p>
      <p className="text-stone-600">{t('admin.csvImporter.spatial', spatial)}</p>
      <p className="font-semibold" role="status">{t('admin.csvImporter.counts', { ...counts })}</p>
      <p>{t('admin.csvImporter.elapsed', { elapsed })}
        {left !== null && running && !offline && seconds < 15 && ' · ' + t('admin.csvImporter.eta', { left })}</p>
      {offline && <p role="alert">{t('admin.csvImporter.offline')}</p>}
      {state.uncertain && (!running || seconds >= 15) && <p className="bg-amber-50 p-3" role="status">{t('admin.csvImporter.waiting')}</p>}
      {request && <p role="status">{t('admin.csvImporter.stopping')}</p>}
      <div className="flex flex-wrap gap-2">
        {running ? <>
          <button className={secondary} disabled={!!request} onClick={() => interrupt('paused')}>{t('admin.csvImporter.pause')}</button>
          <button className={secondary} disabled={request === 'cancelled'} onClick={() => interrupt('cancelled')}>{t('admin.csvImporter.cancel')}</button>
        </> : !complete && (
          <button className="rounded-lg bg-teal-800 px-4 py-2 text-white font-bold disabled:opacity-50"
            disabled={!verified || offline || confirm} onClick={run}>
            {state.status === 'ready' ? t(prepared.batchCount === 1 ? 'admin.csvImporter.import_button_one' : 'admin.csvImporter.import_button_other',
              { count: operations.length, batches: prepared.batchCount }) : t('admin.csvImporter.resume')}
          </button>
        )}
        <button className={secondary} onClick={() => download(buildManifestCsv(manifest(plan, state)), 'manifest.csv')}>{t('admin.csvImporter.download_manifest_csv')}</button>
        <button className={secondary} onClick={() => download(report(), 'manifest.json')}>{t('admin.csvImporter.download_manifest_json')}</button>
        <button className={secondary} onClick={() => download(remainingCsv(plan, state), 'pending.csv')}>{t('admin.csvImporter.pending')}</button>
        {!running && <button className={secondary} onClick={() => setConfirm(!confirm)}>{t('admin.csvImporter.clear')}</button>}
      </div>
      {confirm && <div className="space-y-2">
        <p>{t('admin.csvImporter.forget')}</p>
        <button className={secondary} onClick={reset}>{t('admin.csvImporter.discard')}</button>
      </div>}
    </section>
  );
}
