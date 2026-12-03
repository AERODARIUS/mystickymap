import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { release } from '../release';

const RELEASE_STORAGE_KEY = 'spotheon_seen_release';

function shouldShowReleaseNotes(returningVisitor: boolean) {
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[storageName];
      const previousVersion = Number(storage.getItem(RELEASE_STORAGE_KEY));
      if (previousVersion >= release.version) return false;

      storage.setItem(RELEASE_STORAGE_KEY, String(release.version));
      return previousVersion > 0 || returningVisitor;
    } catch {
      // Use session storage when the browser restricts persistent storage.
    }
  }

  return false;
}

export function ReleaseNotesDialog({ returningVisitor }: { returningVisitor: boolean }) {
  const { t, i18n } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const checked = useRef(false);
  const language = i18n.resolvedLanguage?.split('-')[0] as keyof typeof release.changes | undefined;
  const changes = language ? release.changes[language] ?? release.changes.en : release.changes.en;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof dialog.showModal !== 'function') return;

    const showWhenVisible = () => {
      if (checked.current || document.visibilityState !== 'visible') return;

      checked.current = true;
      if (shouldShowReleaseNotes(returningVisitor)) dialog.showModal();
    };

    showWhenVisible();
    document.addEventListener('visibilitychange', showWhenVisible);
    return () => document.removeEventListener('visibilitychange', showWhenVisible);
  }, [returningVisitor]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-auto overscroll-contain rounded-3xl border border-teal-100 bg-white p-6 text-stone-900 shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-stone-900/60"
    >
      <h1 id={titleId} className="text-xl font-black text-[#081e2b]">{t('release.title')}</h1>
      <ul className="my-4 list-disc space-y-2 ps-5 text-sm leading-relaxed text-stone-700 marker:text-teal-700">
        {changes.map((change) => <li key={change}>{change}</li>)}
      </ul>
      <form method="dialog">
        <button
          autoFocus
          className="min-h-11 w-full rounded-xl bg-[#081e2b] px-4 text-sm font-bold text-white hover:bg-[#0e2a38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {t('release.done')}
        </button>
      </form>
    </dialog>
  );
}
