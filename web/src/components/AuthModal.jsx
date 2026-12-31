import React, { useState, useEffect } from 'react';
import { supabase, isSupabaseConfigured } from '../supabaseClient';
import { Bot, Lock, Mail, ArrowRight, ShieldCheck, KeyRound, RefreshCw } from 'lucide-react';

function formatAuthError(msg) {
  const raw = String(msg || '');
  const lower = raw.toLowerCase();
  if (lower.includes('rate limit')) {
    return 'Batas pengiriman email tercapai sementara (email rate limit exceeded). Tunggu beberapa menit sebelum mencoba lagi, atau pastikan Custom SMTP sudah aktif di Supabase.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email Anda belum dikonfirmasi. Cek folder Inbox/Spam, atau klik "Kirim Ulang Email Konfirmasi" di bawah.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Email atau password salah. Periksa kembali atau gunakan "Lupa password?".';
  }
  if (lower.includes('user already registered')) {
    return 'Email ini sudah terdaftar. Silakan masuk (Login) atau gunakan "Lupa password?".';
  }
  return raw || 'Gagal melakukan autentikasi';
}

export default function AuthModal({ onAuthenticated }) {
  const [mode, setMode] = useState('login'); // 'login' | 'signup' | 'forgot'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [infoMessage, setInfoMessage] = useState(null);
  const [canResend, setCanResend] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendCount, setResendCount] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((prev) => prev - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setErrorMessage(null);
    setInfoMessage(null);
    setCanResend(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    setLoading(true);

    if (!isSupabaseConfigured || !supabase) {
      setErrorMessage('Konfigurasi Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) belum diatur.');
      setLoading(false);
      return;
    }

    const redirectTo = window.location.origin;

    try {
      if (mode === 'login') {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password: password.trim(),
        });
        if (error) throw error;
        if (data.session) {
          onAuthenticated(data.session.access_token, data.user);
        }
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password: password.trim(),
          options: {
            emailRedirectTo: redirectTo,
          },
        });
        if (error) throw error;
        if (data.session) {
          onAuthenticated(data.session.access_token, data.user);
        } else {
          setInfoMessage('Pendaftaran berhasil! Silakan periksa inbox/spam email konfirmasi Anda.');
          setCanResend(true);
          setResendCooldown(60);
        }
      } else if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo,
        });
        if (error) throw error;
        setInfoMessage('Tautan reset password telah dikirim ke email Anda. Periksa Inbox/Spam.');
      }
    } catch (err) {
      const msg = err?.message || '';
      if (msg.toLowerCase().includes('email not confirmed')) {
        setCanResend(true);
      }
      setErrorMessage(formatAuthError(msg));
    } finally {
      setLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!email.trim() || resendCooldown > 0 || resendCount >= 5) return;
    setErrorMessage(null);
    setLoading(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: {
          emailRedirectTo: window.location.origin,
        },
      });
      if (error) throw error;
      setResendCount((prev) => prev + 1);
      setResendCooldown(60);
      setInfoMessage('Email konfirmasi telah dikirim ulang. Silakan cek Inbox/Spam Anda.');
    } catch (err) {
      setErrorMessage(formatAuthError(err?.message));
    } finally {
      setLoading(false);
    }
  };

  // Login Cepat untuk Mode Pengembang / Owner
  const handleDeveloperBypass = () => {
    // Generate valid simulated JWT structure: header.payload.sig
    const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=/g, '');
    const payload = btoa(JSON.stringify({
      sub: '713137141072396370', // Owner Canonical ID
      email: 'owner@jarvis.internal',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 86400 * 30, // 30 hari
    })).replace(/=/g, '');
    const mockJwt = `${header}.${payload}.dev_local_signature`;

    onAuthenticated(mockJwt, {
      id: '713137141072396370',
      email: 'owner@jarvis.internal',
      role: 'OWNER',
      displayName: 'KicenZeus (Owner)',
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 sm:p-8 shadow-2xl relative overflow-hidden">
        {/* Glow accent */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Header */}
        <div className="text-center mb-6">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shadow-lg shadow-indigo-500/25 mb-3">
            <Bot className="w-8 h-8 text-white" />
          </div>
          <h2 className="text-xl font-bold text-white tracking-tight">JARVIS V3 Dashboard</h2>
          <p className="text-xs text-slate-400 mt-1">Masuk dengan Supabase Auth untuk mengakses pusat kendali</p>
        </div>

        {/* Tab Toggle */}
        <div className="flex bg-slate-950/80 p-1 rounded-xl mb-5 border border-slate-800">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              mode === 'login' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Masuk (Login)
          </button>
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              mode === 'signup' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Daftar Akun Baru
          </button>
        </div>

        {/* Alerts */}
        {errorMessage && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {errorMessage}
          </div>
        )}
        {infoMessage && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
            {infoMessage}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@domain.com"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          {mode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-300">Password</label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300"
                  >
                    Lupa password?
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-medium py-2.5 px-4 rounded-xl text-sm transition-colors flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 disabled:opacity-50"
          >
            {loading ? (
              <span className="animate-pulse">Memproses...</span>
            ) : (
              <>
                <span>
                  {mode === 'login'
                    ? 'Masuk ke Dashboard'
                    : mode === 'signup'
                      ? 'Buat Akun'
                      : 'Kirim Link Reset Password'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {mode === 'forgot' && (
          <button
            type="button"
            onClick={() => switchMode('login')}
            className="mt-3 w-full text-center text-xs text-slate-400 hover:text-slate-200"
          >
            Kembali ke halaman Login
          </button>
        )}

        {canResend && email.trim() && (
          <div className="mt-3 pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={handleResendConfirmation}
              disabled={loading || resendCooldown > 0 || resendCount >= 5}
              className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-indigo-300 flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {resendCount >= 5
                ? 'Batas kirim ulang sesi ini tercapai (5x)'
                : resendCooldown > 0
                  ? `Kirim ulang email konfirmasi (${resendCooldown}d)`
                  : 'Kirim Ulang Email Konfirmasi'}
            </button>
          </div>
        )}

        {/* Divider & Dev Bypass (HANYA tampil saat mode development lokal) */}
        {import.meta.env.DEV && (
          <div className="mt-6 pt-5 border-t border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
              <span>Akses Cepat Pengembang</span>
              <span className="flex items-center gap-1 text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" /> Owner Mode
              </span>
            </div>
            <button
              type="button"
              onClick={handleDeveloperBypass}
              className="w-full bg-slate-800 hover:bg-slate-700/80 text-slate-200 text-xs font-medium py-2 px-3 rounded-xl border border-slate-700 flex items-center justify-center gap-2 transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
              <span>Masuk Langsung sebagai Owner (KicenZeus)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

