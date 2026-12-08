import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ResolvedReleaseAnnouncement, getAnnouncementChanges } from '../release';

interface ReleaseNotesDialogProps {
  isOpen: boolean;
  resolvedAnnouncement: ResolvedReleaseAnnouncement;
  onClose: () => void;
  restoreFocusTo?: HTMLElement | null;
}

export function ReleaseNotesDialog({
  isOpen,
  resolvedAnnouncement,
  onClose,
  restoreFocusTo,
}: ReleaseNotesDialogProps) {
  const { t, i18n } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const prevOpenRef = useRef(false);

  const activeLanguage = i18n.resolvedLanguage || i18n.language;
  const changes =
    resolvedAnnouncement.status === 'active'
      ? getAnnouncementChanges(resolvedAnnouncement.announcement, activeLanguage)
      : null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute('open', '');
    }

    doneButtonRef.current?.focus({ preventScroll: true });
    prevOpenRef.current = true;

    return () => {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (prevOpenRef.current && !isOpen) {
      prevOpenRef.current = false;
      if (restoreFocusTo && restoreFocusTo.isConnected) {
        window.requestAnimationFrame(() => {
          if (restoreFocusTo.isConnected) {
            restoreFocusTo.focus({ preventScroll: true });
          }
        });
      }
    }
  }, [isOpen, restoreFocusTo]);

  if (!isOpen) return null;

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          handleClose();
        }
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-auto overscroll-contain rounded-3xl border border-teal-100 bg-white p-6 text-stone-900 shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-stone-900/60"
    >
      <h1 id={titleId} className="text-xl font-black text-[#081e2b]">
        {t('release.title')}
      </h1>
      {changes ? (
        <ul className="my-4 list-disc space-y-2 ps-5 text-sm leading-relaxed text-stone-700 marker:text-teal-700">
          {changes.map((change, idx) => (
            <li key={`${idx}-${change}`}>{change}</li>
          ))}
        </ul>
      ) : (
        <p className="my-4 text-sm leading-relaxed text-stone-600">
          {t('release.empty', 'There are no new announcements right now.')}
        </p>
      )}
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          handleClose();
        }}
      >
        <button
          ref={doneButtonRef}
          type="submit"
          autoFocus
          onClick={(event) => {
            event.preventDefault();
            handleClose();
          }}
          className="min-h-11 w-full rounded-xl bg-[#081e2b] px-4 text-sm font-bold text-white hover:bg-[#0e2a38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {t('release.done')}
        </button>
      </form>
    </dialog>
  );
}
