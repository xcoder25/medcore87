/**
 * MedCore OS Theme Store — Clinical Light <-> Dark Midnight Glass Command.
 * Persists in localStorage, syncs across tabs via BroadcastChannel, and sets
 * `data-theme` + `.os-theme-dark` on <html> so CSS tokens and React charts stay in lockstep.
 */
'use client';

import { useEffect, useState, useCallback } from 'react';

export type OsThemeMode = 'light' | 'dark';

export const OS_THEME_KEY = 'medcore_os_theme_v1';
const THEME_EVENT = 'medcore-os-theme-change';
const THEME_CHANNEL = 'medcore_os_theme';

export function getStoredTheme(): OsThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const v = localStorage.getItem(OS_THEME_KEY);
    return v === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyThemeToDom(mode: OsThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', mode);
  if (mode === 'dark') {
    root.classList.add('os-theme-dark');
  } else {
    root.classList.remove('os-theme-dark');
  }
}

export function setOsTheme(mode: OsThemeMode): OsThemeMode {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(OS_THEME_KEY, mode);
    } catch {
      /* ignore */
    }
    applyThemeToDom(mode);
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme: mode } }));
    try {
      const bc = new BroadcastChannel(THEME_CHANNEL);
      bc.postMessage({ theme: mode });
      bc.close();
    } catch {
      /* ignore */
    }
  }
  return mode;
}

export function toggleOsTheme(): OsThemeMode {
  const next: OsThemeMode = getStoredTheme() === 'dark' ? 'light' : 'dark';
  return setOsTheme(next);
}

export function useOsTheme() {
  const [theme, setThemeState] = useState<OsThemeMode>('light');

  useEffect(() => {
    const initial = getStoredTheme();
    setThemeState(initial);
    applyThemeToDom(initial);

    const onCustom = (e: Event) => {
      const next = (e as CustomEvent)?.detail?.theme;
      if (next === 'dark' || next === 'light') {
        setThemeState(next);
        applyThemeToDom(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === OS_THEME_KEY) {
        const next = getStoredTheme();
        setThemeState(next);
        applyThemeToDom(next);
      }
    };
    window.addEventListener(THEME_EVENT, onCustom);
    window.addEventListener('storage', onStorage);

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(THEME_CHANNEL);
      bc.onmessage = (ev) => {
        const next = ev.data?.theme;
        if (next === 'dark' || next === 'light') {
          setThemeState(next);
          applyThemeToDom(next);
        }
      };
    } catch {
      /* ignore */
    }

    return () => {
      window.removeEventListener(THEME_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      try {
        bc?.close();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const setTheme = useCallback((mode: OsThemeMode) => {
    setOsTheme(mode);
    setThemeState(mode);
  }, []);

  const toggleTheme = useCallback(() => {
    const next = toggleOsTheme();
    setThemeState(next);
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    setTheme,
    toggleTheme,
  };
}

export function useThemeMode(): OsThemeMode {
  return useOsTheme().theme;
}
