import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginFormData } from '../../schemas/auth.schema';
import { useLogin } from './useAuth';
import { useNavigate } from 'react-router-dom';
import { Loader2, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

export const LoginForm = () => {
  const navigate = useNavigate();
  const loginMutation = useLogin();
  const [showPassword, setShowPassword] = useState(false);
  
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    setError,
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginFormData) => {
    try {
      await loginMutation.mutateAsync(data);
      navigate('/stations');
    } catch (error: any) {
      if (error.response?.status === 401) {
        setError('root', { message: 'Invalid credentials' });
      } else {
        setError('root', { message: 'An unexpected error occurred' });
      }
    }
  };

  return (
    <div className="w-full max-w-md p-8 bg-surface border border-line rounded-[0px]">
      <div className="mb-8">
        <h1 className="text-xl font-semibold tracking-tight text-heading mb-2">System Login</h1>
        <p className="text-muted-foreground text-sm">Enter your credentials to access the VMS.</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <div className="space-y-2">
          <label className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Email</label>
          <input
            {...register('email')}
            type="email"
            className="w-full bg-canvas border border-line px-3 py-2 text-sm text-foreground focus:outline-none focus:border-brand transition-colors rounded-[2px]"
            placeholder="operator@altrex.vms"
          />
          {errors.email && <p className="text-critical-soft text-xs mt-1">{errors.email.message}</p>}
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Password</label>
          <div className="relative">
            <input
              {...register('password')}
              type={showPassword ? 'text' : 'password'}
              className="w-full bg-canvas border border-line px-3 py-2 pr-10 text-sm text-foreground focus:outline-none focus:border-brand transition-colors rounded-[2px]"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {errors.password && <p className="text-critical-soft text-xs mt-1">{errors.password.message}</p>}
        </div>

        {errors.root && (
          <div className="p-3 border border-critical-deep bg-critical-deep/10">
            <p className="text-critical-soft text-sm">{errors.root.message}</p>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full bg-brand hover:bg-brand/90 text-white font-semibold py-2 px-4 rounded-[2px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center h-10"
        >
          {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Authenticate'}
        </button>
      </form>

      {/* Card footer */}
      <div className="mt-8 pt-4 border-t border-line text-center flex flex-col gap-1">
        <p className="text-sm font-mono text-muted-foreground uppercase tracking-widest">
          © {new Date().getFullYear()} Altrex Digital Platform Pvt. Ltd.
        </p>
        <p className="text-sm text-muted-foreground">
          Video Management System · Secure Access
        </p>
      </div>
    </div>
  );
};
