import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Mail, CheckCircle2, Sun, Moon, CalendarDays, ClipboardCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { apiRequest } from '../utils/api.js';
import { WorkspaceCore3D, TiltGlassCard } from './Glass3D.jsx';

export default function AuthPortal() {
  const { login, acceptInvite, theme, toggleTheme } = useAuth();
  const { notify } = useToast();

  const [mode, setMode] = useState('login'); // login | forgot | reset | invite | verified
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [previewResetToken, setPreviewResetToken] = useState('');

  const [inviteToken, setInviteToken] = useState('');
  const [inviteInfo, setInviteInfo] = useState(null);
  const [inviteForm, setInviteForm] = useState({
    name: '',
    username: '',
    password: '',
    phone: '',
    location: '',
    bio: '',
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get('inviteToken');
    const rst = params.get('resetToken');
    const vrf = params.get('verifyToken');

    if (inv) {
      setInviteToken(inv);
      setMode('invite');
      apiRequest(`/api/auth/invite/${inv}`)
        .then((res) => {
          setInviteInfo(res.invitation);
          setInviteForm((prev) => ({ ...prev, name: res.invitation.name || '' }));
        })
        .catch((err) => notify(err.message, 'error'));
    } else if (rst) {
      setResetToken(rst);
      setMode('reset');
    } else if (vrf) {
      apiRequest(`/api/auth/verify-email/${vrf}`)
        .then(() => {
          setMode('verified');
          notify('Email verified! You can sign in now.', 'success');
        })
        .catch((err) => notify(err.message, 'error'));
    }
  }, [notify]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(email, password);
      notify('Welcome back to TaskUpCard.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      notify(res.message, 'success');
      if (res.previewResetToken) {
        setPreviewResetToken(res.previewResetToken);
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, password: newPassword }),
      });
      notify(res.message, 'success');
      window.history.replaceState({}, '', '/');
      setMode('login');
      setNewPassword('');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await acceptInvite({ token: inviteToken, ...inviteForm });
      window.history.replaceState({}, '', '/');
      notify('Account activated! Welcome to TaskUpCard.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen text-slate-900 dark:text-slate-100 flex flex-col relative overflow-hidden">
      {/* Ambient floating glass orbs */}
      <div className="ambient-orb absolute -top-24 -left-24 w-96 h-96 rounded-full bg-emerald-500/20 blur-3xl" />
      <div className="ambient-orb absolute top-1/3 -right-24 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl" style={{ animationDelay: '3s' }} />

      <header className="glass-chrome relative z-10 flex items-center justify-between px-6 py-4 border-b">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-display font-black text-sm">
            TC
          </div>
          <div>
            <span className="font-display font-extrabold text-lg tracking-tight whitespace-nowrap block leading-none">
              TaskUpCard
            </span>
            <span className="text-[10px] font-mono tracking-widest text-emerald-600 dark:text-emerald-400">
              TRAINING & DELIVERY OS
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2.5 rounded-xl glass-pill text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <main className="flex-1 relative z-10 flex items-center justify-center px-4 sm:px-8 py-8">
        <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-8 items-center">
          {/* Workspace preview */}
          <div className="lg:col-span-6 space-y-6 hidden lg:block">
            <TiltGlassCard className="rounded-3xl p-7 space-y-6" maxTilt={4}>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full glass-pill text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-300">
                  <Sparkles className="w-3.5 h-3.5" /> TASKUPCARD WORKSPACE
                </span>
              </div>

              <div className="flex items-center justify-center py-2">
                <WorkspaceCore3D size={230} />
              </div>

              <div className="space-y-2">
                <h2 className="font-display text-2xl font-black tracking-tight">
                  Schedules, Tasks &amp; Weekly Slot Reports in One Glass Pane.
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Import Excel timetables automatically, let freelancers plan &amp; report daily training sessions, and track deliverables across teams in real time.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl glass-pill p-3.5 space-y-1">
                  <CalendarDays className="w-4 h-4 text-emerald-500" />
                  <div className="text-xs font-bold">Excel Auto-Sync</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Section timetables mapped to every trainer&apos;s calendar
                  </div>
                </div>
                <div className="rounded-2xl glass-pill p-3.5 space-y-1">
                  <ClipboardCheck className="w-4 h-4 text-cyan-500" />
                  <div className="text-xs font-bold">Slot-by-slot reporting</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Plan of Execution and actual class reports with CSV metrics
                  </div>
                </div>
              </div>
            </TiltGlassCard>
          </div>

          {/* Right Auth Card */}
          <div className="lg:col-span-6 flex justify-center">
            <div className="w-full max-w-md glass-modal rounded-3xl p-7 sm:p-9">
              <div className="text-center mb-7">
                <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-display font-black text-base mx-auto">
                  TC
                </div>
                <h1 className="mt-4 font-display text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                  Sign in to TaskUpCard
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Access your training calendar, slot reports, weekly reports &amp; task board
                </p>
              </div>

              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-5">
                  <div className="space-y-1.5">
                    <label htmlFor="login-email" className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company.com"
                        className="w-full pl-10 pr-3 py-2.5 text-sm border"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="login-password" className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => setMode('forgot')}
                        className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-10 py-2.5 text-sm border"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm"
                  >
                    {submitting ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>
              )}

              {mode === 'forgot' && (
                <form onSubmit={handleForgot} className="space-y-5">
                  <div className="text-center">
                    <h2 className="font-display text-lg font-bold">Reset Password</h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Enter your account email to receive a reset link.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold">Account Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full px-3.5 py-2.5 text-sm border"
                    />
                  </div>

                  {previewResetToken && (
                    <div className="p-3 rounded-xl glass-pill text-xs space-y-2">
                      <p className="font-semibold text-emerald-600 dark:text-emerald-300">
                        Reset token generated:
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setResetToken(previewResetToken);
                          setMode('reset');
                        }}
                        className="font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        Proceed to Reset Password
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className="px-4 py-2.5 rounded-xl glass-pill text-sm font-semibold"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm"
                    >
                      {submitting ? 'Sending...' : 'Send Reset Link'}
                    </button>
                  </div>
                </form>
              )}

              {mode === 'reset' && (
                <form onSubmit={handleReset} className="space-y-5">
                  <div className="text-center">
                    <h2 className="font-display text-lg font-bold">Set New Password</h2>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold">New Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full px-3.5 py-2.5 text-sm border"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm"
                  >
                    {submitting ? 'Updating...' : 'Update Password'}
                  </button>
                </form>
              )}

              {mode === 'invite' && (
                <form onSubmit={handleAcceptInvite} className="space-y-4">
                  <div className="text-center">
                    <h2 className="font-display text-lg font-bold">Activate Account</h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {inviteInfo
                        ? `${inviteInfo.role_label} · ${inviteInfo.email}`
                        : 'Complete your profile to continue.'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold">Full Name</label>
                    <input
                      type="text"
                      required
                      value={inviteForm.name}
                      onChange={(e) => setInviteForm({ ...inviteForm, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold">Phone</label>
                      <input
                        type="text"
                        value={inviteForm.phone}
                        onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })}
                        className="w-full px-3 py-2 text-sm border"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold">Location</label>
                      <input
                        type="text"
                        value={inviteForm.location}
                        onChange={(e) => setInviteForm({ ...inviteForm, location: e.target.value })}
                        className="w-full px-3 py-2 text-sm border"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold">Create Password (min 8 chars)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={inviteForm.password}
                      onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
                      className="w-full px-3 py-2 text-sm border"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm"
                  >
                    {submitting ? 'Activating...' : 'Activate & Sign In'}
                  </button>
                </form>
              )}

              {mode === 'verified' && (
                <div className="text-center space-y-4 py-4">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                  <h2 className="font-display text-lg font-bold">Email Verified</h2>
                  <button
                    type="button"
                    onClick={() => {
                      window.history.replaceState({}, '', '/');
                      setMode('login');
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm"
                  >
                    Continue to Sign In
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
