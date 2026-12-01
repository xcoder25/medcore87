'use client';

import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useOsTheme } from '../../lib/themeStore';

interface Props {
  compact?: boolean;
  className?: string;
}

export const ThemeSwitcher: React.FC<Props> = ({ compact = false, className }) => {
  const { isDark, toggleTheme } = useOsTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={className}
      aria-label={isDark ? 'Switch to Clinical Light theme' : 'Switch to Midnight Glass Dark theme'}
      title={isDark ? 'Switch to Clinical Light Mode' : 'Switch to Dark Midnight Glass Mode'}
      data-testid="os-theme-switcher"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 7,
        padding: compact ? '5px 8px' : '5px 12px 5px 7px',
        borderRadius: 999,
        border: isDark ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid #CBD5E1',
        background: isDark
          ? 'linear-gradient(135deg, rgba(14, 28, 56, 0.96) 0%, rgba(30, 58, 138, 0.72) 100%)'
          : 'linear-gradient(135deg, #FFFFFF 0%, #F1F5F9 100%)',
        color: isDark ? '#E0F2FE' : '#1E293B',
        fontSize: 11.5,
        fontWeight: 700,
        cursor: 'pointer',
        boxShadow: isDark
          ? '0 0 18px rgba(56, 189, 248, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
          : '0 2px 6px rgba(15, 23, 42, 0.06)',
        transition: 'all 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        style={{
          width: 22,
          height: 22,
          borderRadius: 999,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: isDark ? 'rgba(251, 191, 36, 0.18)' : 'rgba(79, 70, 229, 0.12)',
          border: isDark ? '1px solid rgba(251, 191, 36, 0.35)' : '1px solid rgba(79, 70, 229, 0.2)',
        }}
      >
        {isDark ? <Sun size={13} color="#FBBF24" /> : <Moon size={13} color="#4F46E5" />}
      </span>
      {!compact && <span>{isDark ? 'Midnight' : 'Dark'}</span>}
    </button>
  );
};

export default ThemeSwitcher;
