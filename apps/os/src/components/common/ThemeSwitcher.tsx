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
        gap: 6,
        padding: compact ? '6px 9px' : '6px 12px',
        borderRadius: 999,
        border: isDark ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid #CBD5E1',
        background: isDark
          ? 'linear-gradient(135deg, rgba(15,23,42,0.92) 0%, rgba(30,58,138,0.65) 100%)'
          : '#F8FAFC',
        color: isDark ? '#7DD3FC' : '#334155',
        fontSize: 11.5,
        fontWeight: 700,
        cursor: 'pointer',
        boxShadow: isDark ? '0 0 14px rgba(56, 189, 248, 0.22)' : '0 1px 2px rgba(15,23,42,0.04)',
        transition: 'all 0.2s ease',
        whiteSpace: 'nowrap',
      }}
    >
      {isDark ? <Sun size={14} color="#FBBF24" /> : <Moon size={14} color="#4F46E5" />}
      {!compact && <span>{isDark ? 'Light' : 'Dark'}</span>}
    </button>
  );
};

export default ThemeSwitcher;
