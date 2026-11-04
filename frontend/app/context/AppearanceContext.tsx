'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from 'react';

type Theme = 'light' | 'dark';
type TextSize = 'small' | 'medium' | 'large';

interface AppearanceContextValue {
  theme: Theme;
  textSize: TextSize;
  setTheme: (t: Theme) => void;
  setTextSize: (s: TextSize) => void;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  theme: 'light',
  textSize: 'medium',
  setTheme: () => {},
  setTextSize: () => {},
});

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('light');
  const [textSize, setTextSizeState] = useState<TextSize>('medium');

  // Load from localStorage on mount
  useEffect(() => {
    const savedTheme = (localStorage.getItem('kobo-theme') as Theme) ?? 'light';
    const savedSize = (localStorage.getItem('kobo-textsize') as TextSize) ?? 'medium';
    setThemeState(savedTheme);
    setTextSizeState(savedSize);
    applyTheme(savedTheme);
    applyTextSize(savedSize);
  }, []);

  const setTheme = (t: Theme) => {
    setThemeState(t);
    localStorage.setItem('kobo-theme', t);
    applyTheme(t);
  };

  const setTextSize = (s: TextSize) => {
    setTextSizeState(s);
    localStorage.setItem('kobo-textsize', s);
    applyTextSize(s);
  };

  return (
    <AppearanceContext.Provider value={{ theme, textSize, setTheme, setTextSize }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  return useContext(AppearanceContext);
}

function applyTheme(theme: Theme) {
  const html = document.documentElement;
  if (theme === 'dark') {
    html.classList.add('dark');
  } else {
    html.classList.remove('dark');
  }
}

function applyTextSize(size: TextSize) {
  const html = document.documentElement;
  html.classList.remove('text-size-small', 'text-size-medium', 'text-size-large');
  html.classList.add(`text-size-${size}`);
}
