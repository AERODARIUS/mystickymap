import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, CircleHelp, Compass, Locate, LogIn, Map, Plus, Share2, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './WelcomeTour.css';

const STEP_ICONS = {
  welcome: Compass,
  views: Map,
  location: Locate,
  groups: SlidersHorizontal,
  shareFilters: Share2,
  help: CircleHelp,
  signIn: LogIn,
  create: Plus,
};

interface WelcomeTourProps {
  appContentRef: React.RefObject<HTMLDivElement | null>;
  isSignedIn: boolean;
  onDismiss: () => void;
}

export function WelcomeTour({ appContentRef, isSignedIn, onDismiss }: WelcomeTourProps) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [placement, setPlacement] = useState<{ rect: DOMRect; above: boolean } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const steps = ['welcome', 'views', 'location', 'groups', 'shareFilters', 'help', isSignedIn ? 'create' : 'signIn'] as const;
  const step = steps[index];
  const Icon = STEP_ICONS[step];
  const isLast = index === steps.length - 1;
  const supportsPopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    if (!supportsPopover || !overlay) return;
    overlay.showPopover();
    return () => overlay.hidePopover();
  }, [supportsPopover]);

  useLayoutEffect(() => {
    const app = appContentRef.current;
    const target = app?.querySelector<HTMLElement>(`[data-tour-target="${step}"]`);
    if (!app || !target) {
      setPlacement(null);
      return;
    }

    const updatePlacement = () => {
      const rect = target.getBoundingClientRect();
      setPlacement(rect.width && rect.height
        ? { rect, above: rect.top > app.clientHeight - rect.bottom }
        : null);
    };

    updatePlacement();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePlacement);
    observer?.observe(app);
    observer?.observe(target);
    window.addEventListener('resize', updatePlacement);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updatePlacement);
    };
  }, [appContentRef, step]);

  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  const dismiss = () => {
    onDismiss();
    window.requestAnimationFrame(() => {
      const app = appContentRef.current;
      const target = app?.querySelector<HTMLElement>(`[data-tour-target="${step}"]`)
        ?? app?.querySelector<HTMLElement>('[data-tour-target="views"]');
      target?.focus({ preventScroll: true });
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    }
    if (event.key === 'Tab' && event.shiftKey && event.target !== nextRef.current) {
      event.preventDefault();
      nextRef.current?.focus();
    }
    if (event.key === 'Tab' && !event.shiftKey && event.target === nextRef.current) {
      event.preventDefault();
      skipRef.current?.focus();
    }
  };

  const rect = placement?.rect;
  const style = rect ? {
    '--tour-x': `${rect.left + rect.width / 2}px`,
    '--tour-target-left': `${rect.left}px`,
    '--tour-target-top': `${rect.top}px`,
    '--tour-target-bottom': `${rect.bottom}px`,
    '--tour-target-width': `${rect.width}px`,
    '--tour-target-height': `${rect.height}px`,
  } as React.CSSProperties : undefined;

  return (
    <div
      ref={overlayRef}
      popover={supportsPopover ? 'manual' : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="welcome-tour"
      data-side={placement ? (placement.above ? 'above' : 'below') : undefined}
      onKeyDown={handleKeyDown}
      style={style}
    >
      {placement && <div className="welcome-tour-highlight" aria-hidden="true" />}
      <div className="welcome-tour-card">
        <div ref={contentRef} className="welcome-tour-content bg-white rounded-3xl border border-teal-100 p-5 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Icon className="size-5" aria-hidden="true" />
            </div>
            <div className="text-xs font-semibold text-stone-500">
              {t('tour.progress', { current: index + 1, total: steps.length })}
            </div>
          </div>
          <h2 ref={titleRef} tabIndex={-1} id={titleId} className="text-lg font-black leading-tight text-[#081e2b] outline-none">
            {t(`tour.${step}.title`)}
          </h2>
          <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-stone-600">
            {t(`tour.${step}.description`)}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <button
              ref={skipRef}
              type="button"
              onClick={dismiss}
              className="min-h-11 rounded-xl px-3 text-sm font-bold text-stone-600 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              {t('tour.skip')}
            </button>
            <button
              ref={nextRef}
              type="button"
              onClick={isLast ? dismiss : () => setIndex(current => current + 1)}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-[#081e2b] px-4 text-sm font-bold text-white hover:bg-[#0e2a38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              {t(isLast ? 'tour.done' : 'tour.next')}
              {!isLast && <ArrowRight className="size-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
