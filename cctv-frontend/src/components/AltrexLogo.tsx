import { useThemeStore } from '../store/useThemeStore';

export const AltrexLogo = ({ className }: { className?: string }) => {
  const theme = useThemeStore((s) => s.theme);
  const src = theme === 'light' ? '/AltrexLogo-light-mode.png' : '/AltrexLogo-dark-mode.png';

  return <img src={src} alt="Altrex" className={className} />;
};
