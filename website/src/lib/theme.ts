const KEY = 'lumen.portal.theme';
export type Theme = 'light' | 'dark';

function apply(theme: Theme): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.classList.toggle('dark', theme === 'dark');
}

/** Called once before React mounts so there is no flash of the wrong palette. */
export function initTheme(): Theme {
  const stored = readStored();
  const theme = stored ?? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  apply(theme);
  return theme;
}

function readStored(): Theme | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw === 'dark' || raw === 'light' ? raw : null;
  } catch {
    return null;
  }
}

export function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function setTheme(theme: Theme): void {
  apply(theme);
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    /* private browsing: the session still gets the theme, it just is not remembered */
  }
}

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}
