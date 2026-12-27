// Two choices kept in this browser: the colours, and whether amounts are hidden.
import { useSyncExternalStore } from 'react';

export type Theme = 'system' | 'light' | 'dark';
export interface Prefs { theme: Theme; hidden: boolean }

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const save = (key: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch { /* private window: the choice lasts until the page is closed */ }
};
const saved = read('theme');
let now: Prefs = { theme: saved === 'light' || saved === 'dark' ? saved : 'system', hidden: read('hidden') === '1' };
const heard = new Set<() => void>();
const set = (next: Partial<Prefs>) => {
  now = { ...now, ...next };
  for (const f of heard) f();
};

export const prefs = () => now;
export const usePrefs = () => useSyncExternalStore((f) => (heard.add(f), () => void heard.delete(f)), prefs);
export function setTheme(theme: Theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme; // theme.js does the same before the first paint
  save('theme', theme === 'system' ? null : theme);
  set({ theme });
}
export function setHidden(hidden: boolean) {
  save('hidden', hidden ? '1' : null);
  set({ hidden });
}
export const isDark = (theme: Theme) => theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
