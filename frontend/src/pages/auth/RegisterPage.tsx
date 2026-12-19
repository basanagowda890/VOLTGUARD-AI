import React, { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { AuthShell } from './AuthShell';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/utils/cn';

const registerSchema = z
  .object({
    fullName: z.string().min(2, 'Full name is required'),
    email: z.string().email('Enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: 'You must accept the platform policy and terms' }),
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type RegisterFormValues = z.infer<typeof registerSchema>;

function evaluatePasswordStrength(password: string): { score: number; label: string; color: string } {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[A-Z]/.test(password)) score += 1;
  if (/[0-9]/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 1) return { score, label: 'Weak', color: 'bg-red-500' };
  if (score === 2) return { score, label: 'Fair', color: 'bg-amber-500' };
  if (score === 3) return { score, label: 'Good', color: 'bg-cyan-500' };
  return { score, label: 'Strong', color: 'bg-emerald-500' };
}

export const RegisterPage: React.FC = () => {
  const navigate = useNavigate();
  const { register: registerUser, isAuthenticated, loading } = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);

  const {
    register,
    watch,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
  });

  const passwordVal = watch('password') || '';
  const strength = useMemo(() => evaluatePasswordStrength(passwordVal), [passwordVal]);

  if (!loading && isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (values: RegisterFormValues) => {
    setRegisterError(null);
    try {
      const result = await registerUser({
        fullName: values.fullName,
        email: values.email,
        password: values.password,
      });

      if (result.requiresEmailConfirmation || !result.session) {
        setConfirmationMessage(result.message);
        toast.success('Account created. Email verification required before signing in.');
        return;
      }

      toast.success('Account created and signed in via Supabase Auth');
      navigate('/', { replace: true });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Registration failed. Please try again.';
      setRegisterError(message);
      toast.error(message);
    }
  };

  return (
    <AuthShell
      title="Create an Operator Account"
      subtitle="Register with Supabase Auth to access VoltGuard AI."
    >
      {confirmationMessage ? (
        <div className="space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Verify Your Email</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{confirmationMessage}</p>
            </div>
          </div>
          <Link to="/login" className="vg-btn-primary w-full">
            Proceed to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {registerError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{registerError}</span>
            </div>
          )}

          <div>
            <label htmlFor="reg-name" className="mb-1.5 block text-xs font-medium text-slate-300">
              Full Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="reg-name"
                type="text"
                autoComplete="name"
                {...register('fullName')}
                placeholder="Dr. Elena Vance"
                className="vg-input pl-10"
              />
            </div>
            {errors.fullName && (
              <p className="mt-1 text-xs text-red-400">{errors.fullName.message}</p>
            )}
          </div>

          <div>
            <label htmlFor="reg-email" className="mb-1.5 block text-xs font-medium text-slate-300">
              Work Email
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                {...register('email')}
                placeholder="name@utility-grid.org"
                className="vg-input pl-10"
              />
            </div>
            {errors.email && <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>}
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-[#0A111F]/80 px-3 py-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            <div className="text-[11px] leading-relaxed text-slate-400">
              <span className="font-semibold text-slate-200">Default Role: Viewer.</span> For
              security, privilege escalation is disabled during self-registration; an administrator
              can assign analyst or investigator roles later.
            </div>
          </div>

          <div>
            <label htmlFor="reg-password" className="mb-1.5 block text-xs font-medium text-slate-300">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                {...register('password')}
                placeholder="Minimum 8 chars, 1 uppercase, 1 number"
                className="vg-input pl-10 pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {passwordVal.length > 0 && (
              <div className="mt-2 space-y-1">
                <div className="grid grid-cols-4 gap-1.5">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={cn(
                        'h-1.5 rounded-full transition-colors',
                        strength.score >= step ? strength.color : 'bg-slate-800',
                      )}
                    />
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">
                  Password strength: <span className="font-semibold text-slate-200">{strength.label}</span>
                </p>
              </div>
            )}
            {errors.password && (
              <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>
            )}
          </div>

          <div>
            <label htmlFor="reg-confirm" className="mb-1.5 block text-xs font-medium text-slate-300">
              Confirm Password
            </label>
            <input
              id="reg-confirm"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              {...register('confirmPassword')}
              placeholder="Re-enter password"
              className="vg-input"
            />
            {errors.confirmPassword && (
              <p className="mt-1 text-xs text-red-400">{errors.confirmPassword.message}</p>
            )}
          </div>

          <div>
            <label className="inline-flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
              <input
                type="checkbox"
                {...register('acceptTerms')}
                className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-[#0A111F] text-blue-500 focus:ring-blue-500/30"
              />
              <span>
                I acknowledge the VoltGuard AI Acceptable Use Policy and understand predictions are
                advisory signals requiring verification.
              </span>
            </label>
            {errors.acceptTerms && (
              <p className="mt-1 text-xs text-red-400">{errors.acceptTerms.message}</p>
            )}
          </div>

          <button type="submit" disabled={isSubmitting} className="vg-btn-primary w-full py-2.5">
            {isSubmitting ? 'Creating account...' : 'Create Account'}
            <ArrowRight className="h-4 w-4" />
          </button>

          <p className="pt-2 text-center text-xs text-slate-400">
            Already registered?{' '}
            <Link to="/login" className="font-semibold text-cyan-400 hover:text-cyan-300">
              Sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
};
