import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchAppearance, saveAppearance } from './api';
import type { Theme } from './types';

const THEME_KEY = 'local-bookshelf-theme';

const THEMES: Theme[] = ['light', 'dark', 'sepia', 'midnight', 'ocean', 'forest', 'rose', 'contrast'];

function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as string[]).includes(value);
}

function initialTheme(): Theme {
  try {
    const cached = localStorage.getItem(THEME_KEY);
    if (isTheme(cached)) return cached;
    const previous = JSON.parse(localStorage.getItem('evals-reader-settings') || '{}')?.theme;
    if (isTheme(previous)) return previous;
  } catch {
    // The app also works when browser storage is unavailable.
  }
  return 'light';
}

const AppearanceContext = createContext<{
  theme: Theme;
  choose: (value: Theme) => void;
  error: string;
}>({ theme: 'light', choose: () => {}, error: '' });

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(initialTheme);
  const [error, setError] = useState('');
  const version = useRef(0);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const saving = useRef(false);

  useLayoutEffect(() => {
    document.documentElement.dataset.bookshelfTheme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Server preferences still work without browser storage.
    }
  }, [theme]);

  useEffect(() => {
    let mounted = true;
    async function refresh() {
      if (saving.current) return;
      const current = ++version.current;
      try {
        const saved = await fetchAppearance();
        if (mounted && current === version.current && isTheme(saved)) setTheme(saved);
      } catch {
        // Keep the local preference if the server is temporarily unavailable.
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const choose = useCallback((value: Theme) => {
    const current = ++version.current;
    saving.current = true;
    setTheme(value);
    setError('');
    pending.current = pending.current.then(async () => {
      if (current !== version.current) return;
      try {
        await saveAppearance(value);
      } catch {
        if (current === version.current) setError('The theme changed here, but it could not be saved to the bookshelf.');
      } finally {
        if (current === version.current) saving.current = false;
      }
    });
  }, []);

  return <AppearanceContext.Provider value={{ theme, choose, error }}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
