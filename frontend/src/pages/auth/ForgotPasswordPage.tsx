import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { AuthShell } from './AuthShell';
import { authService } from '@/services/auth.service';

const forgotSchema = z.object({
  email: z.string().email('Enter a valid email address'),
});

type ForgotValues = z.infer<typeof forgotSchema>;

export const ForgotPasswordPage: React.FC = () => {
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
  });

  const onSubmit = async (values: ForgotValues) => {
    setSubmitError(null);
    try {
      const res = await authService.requestPasswordReset(values.email);
      setSubmittedMsg(res.message);
      toast.success('Password recovery request submitted');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to send password recovery email.';
      setSubmitError(message);
      toast.error(message);
    }
  };

  return (
    <AuthShell
      title="Reset Your Password"
      subtitle="Enter your registered email address to request a Supabase password recovery link."
    >
      {submittedMsg ? (
        <div className="space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Recovery Email Sent</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{submittedMsg}</p>
            </div>
          </div>
          <Link to="/login" className="vg-btn-primary w-full">
            Return to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{submitError}</span>
            </div>
          )}

          <div>
            <label htmlFor="fp-email" className="mb-1.5 block text-xs font-medium text-slate-300">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="fp-email"
                type="email"
                {...register('email')}
                placeholder="analyst@voltguard.ai"
                className="vg-input pl-10"
              />
            </div>
            {errors.email && <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>}
          </div>

          <button type="submit" disabled={isSubmitting} className="vg-btn-primary w-full py-2.5">
            {isSubmitting ? 'Sending request...' : 'Send Reset Instructions'}
          </button>

          <Link
            to="/login"
            className="inline-flex w-full items-center justify-center gap-1.5 pt-2 text-xs font-medium text-slate-400 hover:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
};
