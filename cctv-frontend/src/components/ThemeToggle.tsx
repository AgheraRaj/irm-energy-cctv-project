import { Sun, Moon } from 'lucide-react';
import { useThemeStore } from '../store/useThemeStore';
import { cn } from '../lib/utils';

export const ThemeToggle = ({ className }: { className?: string }) => {
  const { theme, toggleTheme } = useThemeStore();
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={cn(
        'p-2 text-muted-foreground hover:text-heading hover:bg-surface-elevated rounded-[2px] transition-colors',
        className
      )}
      title={label}
      aria-label={label}
    >
      {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
};
