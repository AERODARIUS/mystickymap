import { useEffect, useState } from 'react';
import { Box, QrCode } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './StartupScreen.css';

interface StartupProps {
  stage?: 'app' | 'map' | 'location' | 'link';
  onSkip?: () => void;
}

export function StartupScreen({ stage = 'app', onSkip }: StartupProps) {
  const { t } = useTranslation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 12000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="spotheon-startup" data-testid="startup-screen">
      <svg viewBox="0 0 400 282" aria-hidden="true" className="startup-scene">
        <defs>
          <linearGradient id="launch-land" x2="0" y2="1">
            <stop stopColor="#136963"/><stop offset="1" stopColor="#092e40"/>
          </linearGradient>
          <linearGradient id="launch-pin" x2="0.45" y2="1">
            <stop stopColor="#86ffe0"/><stop offset=".5" stopColor="#15d6b8"/><stop offset="1" stopColor="#00a88f"/>
          </linearGradient>
          <pattern id="launch-blocks" width="46" height="36" patternUnits="userSpaceOnUse">
            <path d="M0 0H46V36H0Z M18 0V36M18 16H46" fill="none" stroke="#72ebd8" strokeOpacity=".22"/>
            <rect x="21" y="19" width="21" height="13" rx="2" fill="#76fadd" opacity=".09"/>
          </pattern>
          <path id="launch-frame" d="M-27 -15V-22Q-27 -27 -22 -27H-15M15 -27H22Q27 -27 27 -22V-15M27 15V22Q27 27 22 27H15M-15 27H-22Q-27 27 -27 22V15"
            fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
        </defs>
        <g transform="translate(200 168) scale(1 .53) rotate(45)">
          <rect x="-126" y="-126" width="252" height="252" rx="18" fill="#061d2d" stroke="#13706d" transform="translate(11 11)"/>
          <rect x="-126" y="-126" width="252" height="252" rx="18" fill="url(#launch-land)" stroke="#40c6ac" strokeWidth="2"/>
          <rect x="-126" y="-126" width="252" height="252" rx="18" fill="url(#launch-blocks)"/>
          <path d="M-126 36H126M-46 -126V126M92 -126V126M-126 -72H126" stroke="#70d3c2" opacity=".3" strokeWidth="4"/>
          <path d="M-75 75H-46V36H0V0H46V-75H75" fill="none" stroke="#9affdd" strokeWidth="4" strokeDasharray="7 6" className="startup-route"/>
          <circle r="33" fill="#10eac4" opacity=".25"/>
          <circle r="33" stroke="#5effdf" strokeWidth="2" fill="none" className="startup-pulse"/>
          <circle r="10" fill="#a4ffea"/>
        </g>
        <path d="M94 111V168M306 111V168" stroke="#8effe7" strokeDasharray="3 4"/>
        <g transform="translate(94 80)" color="#a6f4ff">
          <use href="#launch-frame"/>
          <Box x="-18" y="-18" width="36" height="36" strokeWidth="1.5" className="startup-cube"/>
        </g>
        <g transform="translate(306 80)" color="#ffdb93">
          <use href="#launch-frame"/>
          <QrCode x="-20" y="-20" width="40" height="40"/>
          <path d="M-24 0H24" stroke="#fff6da" strokeWidth="2" className="startup-scan"/>
        </g>
        <g transform="translate(150 58)" className="startup-beacon">
          <path fill="url(#launch-pin)" fillRule="evenodd"
            d="M50 88S82 56 82 36a32 32 0 1 0-64 0c0 20 32 52 32 52ZM50 50s12-12 12-20a12 12 0 1 0-24 0c0 8 12 20 12 20Z"/>
        </g>
      </svg>
      <h1 className="text-3xl font-black tracking-[.12em] uppercase">{t('startup.brand')}</h1>
      <div role="status" className="mt-4 text-sm text-teal-100">
        {slow ? t('startup.slow') : t(`startup.${stage}`)}
      </div>
      <div className="startup-progress" aria-hidden="true" />
      {(onSkip || slow) && (
        <button type="button" className="mt-5 rounded-full px-5 py-3 text-sm font-semibold text-white bg-white/10 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-teal-300"
          onClick={onSkip ?? (() => window.location.reload())}>
          {onSkip ? t('startup.skip') : t('startup.retry')}
        </button>
      )}
    </div>
  );
}
