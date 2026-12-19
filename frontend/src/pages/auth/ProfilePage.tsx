import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  KeyRound,
  Link2,
  Mail,
  Save,
  Shield,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useAuth } from '@/context/AuthContext';
import { authService } from '@/services/auth.service';

const profileSchema = z.object({
  fullName: z.string().min(2, 'Name must be at least 2 characters').max(120),
  avatarUrl: z
    .string()
    .trim()
    .refine(
      (val) => !val || val.startsWith('https://') || val.startsWith('http://'),
      'Avatar URL must start with http:// or https://',
    )
    .optional(),
});

type ProfileValues = z.infer<typeof profileSchema>;

export const ProfilePage: React.FC = () => {
  const { user, updateProfile, refreshProfile } = useAuth();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sendingReset, setSendingReset] = useState(false);

  const {
    register: regProfile,
    handleSubmit: handleProfileSubmit,
    reset: resetProfileForm,
    formState: { errors: profileErrors, isSubmitting },
  } = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      fullName: user?.fullName ?? '',
      avatarUrl: user?.avatarUrl ?? '',
    },
  });

  useEffect(() => {
    if (user) {
      resetProfileForm({
        fullName: user.fullName,
        avatarUrl: user.avatarUrl ?? '',
      });
    }
  }, [user, resetProfileForm]);

  if (!user) {
    return null;
  }

  const onSaveProfile = async (values: ProfileValues) => {
    setSaveError(null);
    try {
      await updateProfile({
        fullName: values.fullName.trim(),
        avatarUrl: values.avatarUrl?.trim() ? values.avatarUrl.trim() : null,
      });
      await refreshProfile();
      toast.success('Profile saved to Supabase PostgreSQL');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save profile updates.';
      setSaveError(message);
      toast.error(message);
    }
  };

  const onRequestPasswordRecovery = async () => {
    setSendingReset(true);
    try {
      const res = await authService.requestPasswordReset(user.email);
      toast.success(res.message);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to request password recovery email.';
      toast.error(message);
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Profile & Security"
        description="Manage your authenticated VoltGuard AI profile backed by Supabase Auth & PostgreSQL RLS."
        breadcrumbs={[{ label: 'Profile' }]}
        badge={<StatusBadge status={user.status} />}
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Avatar & Summary Card */}
        <div className="vg-card p-6 lg:col-span-4">
          <div className="flex flex-col items-center text-center">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.fullName}
                className="h-20 w-20 rounded-2xl border border-slate-700 object-cover shadow-lg"
              />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 via-cyan-500 to-violet-500 text-2xl font-bold text-white shadow-lg">
                {user.avatarInitials}
              </div>
            )}
            <h2 className="mt-4 text-lg font-bold text-slate-50">{user.fullName}</h2>
            <p className="text-xs text-slate-400">{user.email}</p>
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-medium text-blue-300">
              <Shield className="h-3.5 w-3.5" />
              {user.role}
            </div>
          </div>

          <div className="mt-6 space-y-3 border-t border-slate-800 pt-5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Database Role</span>
              <span className="font-mono text-cyan-300">{user.backendRole ?? 'viewer'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">User UUID</span>
              <span className="truncate font-mono text-[11px] text-slate-300" title={user.id}>
                {user.id}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Last Updated</span>
              <span className="text-slate-200">{user.lastActive}</span>
            </div>
          </div>

          <div className="mt-5 border-t border-slate-800 pt-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Role Permissions
            </p>
            <div className="flex flex-wrap gap-1.5">
              {user.permissions.map((perm) => (
                <span
                  key={perm}
                  className="rounded-md border border-slate-700/80 bg-[#0A111F] px-2 py-0.5 font-mono text-[11px] text-slate-300"
                >
                  {perm}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Forms */}
        <div className="space-y-6 lg:col-span-8">
          <form onSubmit={handleProfileSubmit(onSaveProfile)} className="vg-card space-y-4 p-6">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <UserCheck className="h-4 w-4 text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-100">Edit Profile Information</h3>
            </div>

            {saveError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Full Name</label>
                <input type="text" {...regProfile('fullName')} className="vg-input" />
                {profileErrors.fullName && (
                  <p className="mt-1 text-xs text-red-400">{profileErrors.fullName.message}</p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Verified Email (Read-only)
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="email"
                    value={user.email}
                    readOnly
                    disabled
                    className="vg-input cursor-not-allowed pl-10 opacity-70"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Avatar URL (Optional)
              </label>
              <div className="relative">
                <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="url"
                  {...regProfile('avatarUrl')}
                  placeholder="https://example.com/avatar.png"
                  className="vg-input pl-10"
                />
              </div>
              {profileErrors.avatarUrl && (
                <p className="mt-1 text-xs text-red-400">{profileErrors.avatarUrl.message}</p>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <p className="text-[11px] text-slate-400">
                Role assignments ({user.backendRole ?? 'viewer'}) are enforced by PostgreSQL RLS and
                can only be modified by an administrator.
              </p>
              <button type="submit" disabled={isSubmitting} className="vg-btn-primary shrink-0">
                <Save className="h-4 w-4" />
                {isSubmitting ? 'Saving...' : 'Save Profile Changes'}
              </button>
            </div>
          </form>

          <div className="vg-card space-y-4 p-6">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <KeyRound className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-100">Password & Session Security</h3>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              Passwords are never stored in the application database and are managed exclusively by
              Supabase Auth. Request a verified password recovery email for{' '}
              <span className="font-medium text-slate-200">{user.email}</span> to update your
              credentials securely.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={sendingReset}
                onClick={() => void onRequestPasswordRecovery()}
                className="vg-btn-secondary"
              >
                <Mail className="h-4 w-4 text-cyan-400" />
                {sendingReset ? 'Sending Recovery Link...' : 'Send Password Recovery Email'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
