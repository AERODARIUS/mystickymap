import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { Send, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { executeFraudDefense } from '../lib/fraudDefense';

type ContactStatus = 'idle' | 'sending' | 'sent' | 'invalid' | 'rate_limited' | 'error';

const FIELD_CLASS = 'w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2.5 text-base text-stone-900 outline-none focus-visible:outline-2 focus-visible:outline-teal-700 user-invalid:border-red-600';

interface ContactAreaProps {
  isOpen: boolean;
  onClose: () => void;
  restoreFocusTo?: HTMLElement | null;
}

export function ContactArea({ isOpen, onClose, restoreFocusTo }: ContactAreaProps) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const prevOpenRef = useRef(false);
  const [status, setStatus] = useState<ContactStatus>('idle');

  useLayoutEffect(() => {
    const dialogEl = dialog.current;
    if (!dialogEl) return;

    if (isOpen) {
      if (typeof dialogEl.showModal === 'function') {
        if (!dialogEl.open) {
          dialogEl.showModal();
        }
      } else {
        dialogEl.setAttribute('open', '');
      }
      nameField.current?.focus();
      prevOpenRef.current = true;
    } else {
      if (typeof dialogEl.close === 'function') {
        if (dialogEl.open) {
          dialogEl.close();
        }
      } else {
        dialogEl.removeAttribute('open');
      }
    }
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

  const handleClose = () => {
    const dialogEl = dialog.current;
    if (dialogEl) {
      if (typeof dialogEl.close === 'function' && dialogEl.open) {
        dialogEl.close();
      } else {
        dialogEl.removeAttribute('open');
      }
    }
    onClose();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const message = String(fields.get('message') ?? '').trim();
    if (!message) {
      setStatus('invalid');
      form.querySelector('textarea')?.focus();
      return;
    }

    sending.current = true;
    setStatus('sending');
    try {
      const fraudDefenseToken = await executeFraudDefense('CONTACT_FORM');
      const send = httpsCallable(getFunctions(), 'sendContactMessage', { timeout: 35_000 });
      await send({
        name: String(fields.get('name') ?? '').trim(),
        email: String(fields.get('email') ?? '').trim(),
        message,
        website: String(fields.get('website') ?? ''),
        ...(fraudDefenseToken ? { recaptchaToken: fraudDefenseToken } : {}),
      });
      form.reset();
      setStatus('sent');
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setStatus(code === 'functions/resource-exhausted' ? 'rate_limited' : code === 'functions/invalid-argument' ? 'invalid' : 'error');
    } finally {
      sending.current = false;
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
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
      onClick={(event) => {
        if (event.target === dialog.current) {
          handleClose();
        }
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[min(calc(100%_-_2rem),28rem)] max-w-none overflow-y-auto overscroll-contain rounded-3xl border border-teal-100 bg-white p-5 text-stone-900 shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[#081e2b]/60 sm:p-6"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 id={`${id}-title`} className="text-xl font-black text-[#081e2b]">{t('contact.title')}</h1>
        <button
          type="button"
          aria-label={t('contact.close')}
          onClick={handleClose}
          className="grid size-12 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <form method="post" aria-labelledby={`${id}-title`} onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-bold">{t('contact.name')}</label>
          <input ref={nameField} name="name" id={`${id}-name`} autoComplete="name" maxLength={100} readOnly={status === 'sending'} className={FIELD_CLASS} />
        </div>
        <div>
          <label htmlFor={`${id}-email`} className="mb-1 block text-sm font-bold">{t('contact.email')}</label>
          <input
            name="email"
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={254}
            required
            readOnly={status === 'sending'}
            className={FIELD_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${id}-message`} className="mb-1 block text-sm font-bold">{t('contact.message')}</label>
          <textarea name="message" id={`${id}-message`} rows={5} maxLength={3000} required readOnly={status === 'sending'} className={`${FIELD_CLASS} resize-y align-top`} />
        </div>
        <div hidden>
          <label htmlFor={`${id}-website`}>Website</label>
          <input name="website" id={`${id}-website`} tabIndex={-1} autoComplete="off" />
        </div>
        <div role="status">
          {status !== 'idle' && status !== 'sending' && (
            <p className={`text-sm font-medium ${status === 'sent' ? 'text-teal-800' : 'text-red-700'}`}>
              {t(`contact.${status}`)}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={status === 'sending'}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#081e2b] px-4 text-sm font-bold text-white hover:bg-[#0e2a38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60"
        >
          <Send className="size-4" aria-hidden="true" />
          {t(status === 'sending' ? 'contact.sending' : 'contact.send')}
        </button>
      </form>
    </dialog>
  );
}
