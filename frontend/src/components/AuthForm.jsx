import { useState } from 'react';
import {
  Mic,
  Mail,
  Lock,
  User,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Eye,
  EyeOff,
  Sparkles,
  Radio,
  Activity,
  Copy,
  Check,
} from 'lucide-react';
import { login, register, resetPassword } from '../api';

const AuthForm = ({ onAuthSuccess }) => {
  const [isLogin, setIsLogin] = useState(true);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [tempPassword, setTempPassword] = useState('');
  const [copiedTemp, setCopiedTemp] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [formData, setFormData] = useState({ full_name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (isResettingPassword) {
        const data = await resetPassword(formData.email);
        setTempPassword(data.temporary_password);
      } else {
        const data = isLogin
          ? await login(formData.email, formData.password)
          : await register(formData.full_name, formData.email, formData.password);

        if (data.access_token) {
          localStorage.setItem('token', data.access_token);
          onAuthSuccess(data.user);
        }
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'An error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const copyTempPassword = () => {
    if (!tempPassword) return;
    navigator.clipboard.writeText(tempPassword);
    setCopiedTemp(true);
    setTimeout(() => setCopiedTemp(false), 2000);
  };

  return (
    <div className="min-h-[100dvh] v-shell-bg flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      {/* Ambient acoustic glow */}
      <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-blue-500/15 blur-[110px] pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-teal-400/15 blur-[110px] pointer-events-none" />

      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl v-surface overflow-hidden relative z-10 animate-fade-in">
        {/* Left Brand Showcase (Desktop) */}
        <div className="hidden lg:flex lg:col-span-6 flex-col justify-between p-10 bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 text-white relative overflow-hidden">
          <div
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              backgroundImage:
                'radial-gradient(rgba(56, 189, 248, 0.35) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          />
          <div className="absolute -bottom-20 -right-16 w-72 h-72 rounded-full bg-cyan-500/20 blur-[90px] pointer-events-none" />

          {/* Brand Header */}
          <div className="relative z-10 flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 via-cyan-500 to-teal-400 flex items-center justify-center shadow-lg shadow-cyan-500/25">
              <Mic className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-display text-lg font-semibold tracking-tight block leading-none">
                Voice AI
              </span>
              <span className="text-[11px] uppercase tracking-[0.2em] text-cyan-300/80 font-medium mt-1 block">
                Orchestrator
              </span>
            </div>
          </div>

          {/* Core Value Prop */}
          <div className="relative z-10 my-auto py-8 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-medium text-cyan-200">
              <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
              Multi-Tenant Autonomous Voice Pipeline
            </div>

            <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight text-white">
              Qualify leads automatically with live voice agents.
            </h2>

            <p className="text-sm text-slate-300 leading-relaxed max-w-md">
              Launch outbound Vapi phone campaigns, test prompts via browser WebRTC, and route every conversation through a 5-node forensic LangGraph evaluation engine.
            </p>

            {/* Acoustic Telemetry Preview Card */}
            <div className="rounded-2xl bg-white/5 border border-white/10 p-4 backdrop-blur-md space-y-3">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <div className="flex items-end gap-0.5 h-4">
                    <span className="w-1 h-2 bg-cyan-400 rounded-full voice-bar" />
                    <span
                      className="w-1 h-4 bg-teal-300 rounded-full voice-bar"
                      style={{ animationDelay: '0.15s' }}
                    />
                    <span
                      className="w-1 h-3 bg-blue-400 rounded-full voice-bar"
                      style={{ animationDelay: '0.3s' }}
                    />
                    <span
                      className="w-1 h-4 bg-cyan-300 rounded-full voice-bar"
                      style={{ animationDelay: '0.45s' }}
                    />
                  </div>
                  <span className="font-medium text-slate-200">Live LangGraph Evaluation</span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 font-medium text-[11px]">
                  88% Confidence
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-300">
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/5">
                  <span className="text-slate-400 block">Sentiment</span>
                  <span className="font-semibold text-emerald-300 mt-0.5 block">POSITIVE</span>
                </div>
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/5">
                  <span className="text-slate-400 block">Confidence Gate</span>
                  <span className="font-semibold text-cyan-300 mt-0.5 block">&ge; 0.60 Auto</span>
                </div>
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/5">
                  <span className="text-slate-400 block">Realtime Sync</span>
                  <span className="font-semibold text-blue-300 mt-0.5 block">WebSocket</span>
                </div>
              </div>
            </div>
          </div>

          {/* Footer metadata */}
          <div className="relative z-10 flex items-center justify-between text-xs text-slate-400 border-t border-white/10 pt-5">
            <span className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              LangGraph + Groq LPU
            </span>
            <span className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-teal-400" />
              Vapi PSTN &amp; WebRTC
            </span>
          </div>
        </div>

        {/* Right Interactive Form */}
        <div className="lg:col-span-6 p-6 sm:p-10 v-surface-elevated flex flex-col justify-center">
          <div className="lg:hidden flex items-center gap-2.5 mb-6">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-teal-500 flex items-center justify-center shadow-md shadow-blue-500/20">
              <Mic className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-display text-base font-semibold v-text-primary block leading-none">
                Voice AI
              </span>
              <span className="text-[10px] uppercase tracking-widest v-text-muted font-medium mt-1 block">
                Orchestrator
              </span>
            </div>
          </div>

          <div className="mb-7">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold v-text-primary tracking-tight">
              {isResettingPassword
                ? 'Reset Password'
                : isLogin
                ? 'Welcome back'
                : 'Create workspace'}
            </h1>
            <p className="text-xs sm:text-sm v-text-secondary mt-1.5 leading-relaxed">
              {isResettingPassword
                ? 'Enter your registered email to generate a temporary recovery password.'
                : isLogin
                ? 'Sign in to orchestrate outbound campaigns and monitor live voice evaluations.'
                : 'Register your operator account to start managing multi-tenant voice agents.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-3.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl flex items-start gap-2.5 border border-rose-500/20 animate-fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="text-xs sm:text-sm font-medium">{error}</span>
            </div>
          )}

          {tempPassword && (
            <div className="mb-5 p-4 bg-emerald-500/10 rounded-2xl flex flex-col items-center gap-2 border border-emerald-500/25 animate-fade-in text-center">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-600">
                <CheckCircle2 className="w-4 h-4" />
                Temporary Password Generated
              </div>
              <div className="flex items-center gap-2 v-input px-3.5 py-2 rounded-xl shadow-inner">
                <span className="text-lg font-mono font-semibold tracking-widest select-all">
                  {tempPassword}
                </span>
                <button
                  type="button"
                  onClick={copyTempPassword}
                  className="p-1.5 rounded-lg hover:bg-emerald-500/10 text-emerald-600 transition-colors"
                  title="Copy password"
                >
                  {copiedTemp ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] v-text-secondary">
                Copy this password or jump straight to Sign In with it pre-filled.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFormData((prev) => ({ ...prev, password: tempPassword }));
                  setIsResettingPassword(false);
                  setIsLogin(true);
                  setError('');
                }}
                className="mt-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
              >
                Use Temp Password &amp; Sign In
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!isLogin && !isResettingPassword && (
              <div>
                <label className="block text-xs font-medium v-text-secondary mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted" />
                  <input
                    type="text"
                    name="full_name"
                    placeholder="Alex Rivera"
                    required
                    value={formData.full_name}
                    onChange={handleChange}
                    className="w-full pl-10 pr-4 py-2.5 v-input rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium v-text-secondary mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted" />
                <input
                  type="email"
                  name="email"
                  placeholder="name@company.com"
                  required
                  value={formData.email}
                  onChange={handleChange}
                  className="w-full pl-10 pr-4 py-2.5 v-input rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all"
                />
              </div>
            </div>

            {!isResettingPassword && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium v-text-secondary">
                    Password
                  </label>
                  {isLogin && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsResettingPassword(true);
                        setError('');
                        setTempPassword('');
                      }}
                      className="text-xs font-medium text-blue-600 hover:text-blue-500 hover:underline transition-colors"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 v-text-muted" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    placeholder="••••••••"
                    required
                    value={formData.password}
                    onChange={handleChange}
                    className="w-full pl-10 pr-10 py-2.5 v-input rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 v-text-muted hover:text-blue-500 transition-colors"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-2 bg-gradient-to-r from-blue-600 via-cyan-600 to-teal-500 hover:from-blue-700 hover:to-teal-600 text-white rounded-xl text-sm font-semibold shadow-lg shadow-blue-500/20 transition-all active:scale-[0.99] flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Authenticating...</span>
                </>
              ) : isResettingPassword ? (
                'Generate Recovery Password'
              ) : isLogin ? (
                'Sign In to Studio'
              ) : (
                'Create Account'
              )}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t v-border text-center text-xs sm:text-sm v-text-secondary">
            {isResettingPassword ? (
              <>
                Remembered your password?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setIsResettingPassword(false);
                    setError('');
                    setTempPassword('');
                    setIsLogin(true);
                  }}
                  className="font-semibold text-blue-600 hover:underline"
                >
                  Back to Sign In
                </button>
              </>
            ) : (
              <>
                {isLogin ? "Don't have an account? " : 'Already have an account? '}
                <button
                  type="button"
                  onClick={() => {
                    setIsLogin(!isLogin);
                    setError('');
                  }}
                  className="font-semibold text-blue-600 hover:underline"
                >
                  {isLogin ? 'Create one' : 'Sign in'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthForm;
