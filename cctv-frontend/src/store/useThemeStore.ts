import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'dark' | 'light';

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

// Kept separate from the session store so logging out never resets the preference.
// index.html reads the same key before first paint to avoid a theme flash.
export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set({ theme: get().theme === 'dark' ? 'light' : 'dark' }),
    }),
    {
      name: 'altrex-theme',
    }
  )
);

let transitionTimer: ReturnType<typeof setTimeout> | undefined;

const applyTheme = (theme: Theme, animate: boolean) => {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;

  if (animate) {
    root.classList.add('theme-transition');
    clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), 250);
  }
  root.dataset.theme = theme;
};

applyTheme(useThemeStore.getState().theme, false);
useThemeStore.subscribe((state) => applyTheme(state.theme, true));
