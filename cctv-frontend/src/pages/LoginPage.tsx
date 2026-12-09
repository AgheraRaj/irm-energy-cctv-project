import { LoginForm } from '../features/auth/LoginForm';
import { AltrexLogo } from '../components/AltrexLogo';
import { ThemeToggle } from '../components/ThemeToggle';

export default function LoginPage() {
  return (
    <div className="relative min-h-screen w-full bg-canvas flex flex-col items-center justify-center p-4">
      <ThemeToggle className="absolute top-4 right-4" />
      <div className="mb-8 text-center flex flex-col items-center">
        <AltrexLogo className="h-10 object-contain mb-2" />
        <p className="text-muted-foreground font-mono text-xs mt-1 uppercase tracking-widest">Video Management System</p>
      </div>
      <LoginForm />
    </div>
  );
}
