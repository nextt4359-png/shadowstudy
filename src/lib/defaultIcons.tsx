import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';

interface IconRendererProps {
  src: string;
  alt: string;
  className?: string;
}

export const DefaultBrandEmblem: React.FC<{ className?: string }> = ({ className = 'w-full h-full' }) => (
  <svg viewBox="0 0 120 120" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="goldCoinGrad" cx="38%" cy="28%" r="76%">
        <stop offset="0%" stopColor="#FFF0B8" />
        <stop offset="42%" stopColor="#F2BE49" />
        <stop offset="85%" stopColor="#CA8A17" />
        <stop offset="100%" stopColor="#8F5C09" />
      </radialGradient>
      <linearGradient id="goldInnerRing" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFF7D6" stopOpacity="0.7" />
        <stop offset="100%" stopColor="#5C3B07" stopOpacity="0.4" />
      </linearGradient>
    </defs>
    <circle cx="60" cy="60" r="58" fill="url(#goldCoinGrad)" stroke="#4A2E04" strokeWidth="2.5" />
    <circle cx="60" cy="60" r="51.5" stroke="url(#goldInnerRing)" strokeWidth="1.5" />

    {/* Clean Open Book Emblem */}
    <path
      d="M32 76C41 71 50 71 60 76C70 71 79 71 88 76V46C79 41 70 41 60 46C50 41 41 41 32 46V76Z"
      fill="#2D1B03"
      fillOpacity="0.16"
      stroke="#231402"
      strokeWidth="3.2"
      strokeLinejoin="round"
    />
    <line x1="60" y1="46" x2="60" y2="76" stroke="#231402" strokeWidth="3" strokeLinecap="round" />
    <path d="M40 55H52M40 62H50M68 55H80M70 62H80" stroke="#231402" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);

export const PresetAppThumbnail: React.FC<{ preset: string; name: string }> = ({ preset, name }) => {
  switch (preset) {
    case 'preset:next-topper':
      return (
        <div className="w-full h-full bg-[#071315] flex items-center justify-center p-2">
          <svg viewBox="0 0 80 80" className="w-full h-full" fill="none">
            <defs>
              <radialGradient id="ntGlow" cx="50%" cy="50%" r="55%">
                <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#071315" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect x="4" y="4" width="72" height="72" rx="16" fill="#0B1E22" />
            <circle cx="40" cy="40" r="30" fill="url(#ntGlow)" />
            <path d="M23 23L42 40L23 57" stroke="#2DD4BF" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M39 23L58 40L39 57" stroke="#38BDF8" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      );
    case 'preset:vidyagram':
      return (
        <div className="w-full h-full bg-[#09090B] flex items-center justify-center p-1.5">
          <svg viewBox="0 0 80 80" className="w-full h-full" fill="none">
            <defs>
              <radialGradient id="vgSun" cx="50%" cy="38%" r="48%">
                <stop offset="0%" stopColor="#FDE047" stopOpacity="0.25" />
                <stop offset="100%" stopColor="#09090B" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="40" cy="40" r="34" fill="url(#vgSun)" stroke="#EAB308" strokeWidth="2.2" />
            <circle cx="40" cy="40" r="27" stroke="#FACC15" strokeWidth="1" strokeDasharray="2.5 3" strokeOpacity="0.55" />
            <path d="M40 19V24M29 24L32.5 27.5M51 24L47.5 27.5M23.5 35H28M52 35H56.5" stroke="#FACC15" strokeWidth="2" strokeLinecap="round" />
            <path
              d="M24 51C29 47.5 35 47.5 40 51C45 47.5 51 47.5 56 51V39C51 35.5 45 35.5 40 39C35 35.5 29 35.5 24 39V51Z"
              fill="#EAB308"
              fillOpacity="0.22"
              stroke="#FDE047"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <line x1="40" y1="39" x2="40" y2="51" stroke="#FDE047" strokeWidth="1.8" />
            <text x="40" y="63" textAnchor="middle" fill="#FDE047" fontSize="6" fontWeight="700" letterSpacing="0.9">
              VIDYAGRAM
            </text>
          </svg>
        </div>
      );
    case 'preset:mission-jeet':
      return (
        <div className="w-full h-full bg-[#0D0D11] flex items-center justify-center p-1.5">
          <svg viewBox="0 0 80 80" className="w-full h-full" fill="none">
            <circle cx="40" cy="40" r="33" fill="#16161C" stroke="#EF4444" strokeWidth="2.2" />
            <circle cx="40" cy="40" r="28" stroke="#FFFFFF" strokeOpacity="0.08" strokeWidth="1" />
            <rect x="15" y="24" width="50" height="15" rx="4.5" fill="#DC2626" />
            <text x="40" y="34.5" textAnchor="middle" fill="#FFFFFF" fontSize="9.2" fontWeight="800" fontFamily="sans-serif">
              Mission
            </text>
            <text x="40" y="55.5" textAnchor="middle" fill="#FACC15" fontSize="14.5" fontWeight="900" fontFamily="sans-serif" letterSpacing="0.6">
              JEET
            </text>
          </svg>
        </div>
      );
    case 'preset:sf':
      return (
        <div className="w-full h-full bg-gradient-to-br from-[#FDE047] via-[#FACC15] to-[#EAB308] flex flex-col items-center justify-center p-2 relative overflow-hidden">
          <div className="absolute -top-2.5 -left-2.5 w-8 h-8 rounded-full border-2 border-sky-600/55" />
          <div className="absolute -bottom-2.5 -right-2.5 w-7 h-7 rounded-full border-2 border-sky-700/55" />
          <span className="text-[#09090B] font-extrabold text-xl tracking-tight leading-none">S &amp; F</span>
          <span className="text-[#09090B]/80 font-bold text-[7px] uppercase tracking-wider mt-1">Science &amp; Fun</span>
        </div>
      );
    default:
      return (
        <div className="w-full h-full bg-gradient-to-br from-amber-500/20 via-zinc-900 to-zinc-950 flex flex-col items-center justify-center p-2 text-amber-400">
          <BookOpen className="w-7 h-7 mb-1" />
          <span className="text-[10px] font-semibold text-zinc-200 truncate max-w-full px-1">{name}</span>
        </div>
      );
  }
};

export const AppThumbnail: React.FC<IconRendererProps> = ({ src, alt, className = 'w-full h-full object-cover' }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  if (src === 'preset:brand-logo' || src === 'preset:study-bee') {
    return <DefaultBrandEmblem className="w-full h-full" />;
  }

  if (src.startsWith('preset:')) {
    return <PresetAppThumbnail preset={src} name={alt} />;
  }

  if (!src || imgError) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-amber-500/20 via-zinc-900 to-zinc-950 flex flex-col items-center justify-center p-2 text-amber-400">
        <BookOpen className="w-7 h-7" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={className}
    />
  );
};
