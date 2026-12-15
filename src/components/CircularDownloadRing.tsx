import React from 'react';

interface CircularDownloadRingProps {
  progress: number;
  size?: number;
  accent?: 'emerald' | 'amber' | 'sky';
  className?: string;
}

export const CircularDownloadRing: React.FC<CircularDownloadRingProps> = ({
  progress,
  size = 24,
  accent = 'emerald',
  className = '',
}) => {
  const clamped = Math.min(100, Math.max(0, Math.round(progress)));
  const strokeWidth = 3.2;
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const trackColor =
    accent === 'amber'
      ? 'rgba(251, 191, 36, 0.22)'
      : accent === 'sky'
        ? 'rgba(56, 189, 248, 0.22)'
        : 'rgba(25, 195, 125, 0.24)';

  const strokeColor =
    accent === 'amber' ? '#fbbf24' : accent === 'sky' ? '#38bdf8' : '#19c37d';

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        className="-rotate-90 block"
      >
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 140ms linear' }}
        />
      </svg>
      {clamped === 0 && (
        <span
          className="absolute w-1.5 h-1.5 rounded-full animate-ping"
          style={{ backgroundColor: strokeColor }}
        />
      )}
    </span>
  );
};
