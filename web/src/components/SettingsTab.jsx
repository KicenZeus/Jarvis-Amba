import { useState, useEffect, useCallback } from 'react';
import {
  Settings,
  UserCheck,
  Sparkles,
  Bell,
  Smartphone,
  Link2,
  ShieldCheck,
  MessageCircle,
  Hash,
  Copy,
  Check,
  RefreshCw,
  Send,
  KeyRound,
  AlertCircle,
  Clock,
  Wallet,
  Unlink,
} from 'lucide-react';
import { api } from '../api';
import PersonalityTab from './PersonalityTab';
import DevicesTab from './DevicesTab';

const SUB_TABS = [
  { id: 'account', label: 'Profil & Penautan Akun', icon: UserCheck },
  { id: 'persona', label: 'Persona AI', icon: Sparkles },
  { id: 'notifications', label: 'Notifikasi & Keamanan', icon: Bell },
  { id: 'devices', label: 'Perangkat & Sesi', icon: Smartphone },
];

const POLICY_OPTIONS = [
  {
    value: 'AUTO_IF_CONFIDENT',
    label: 'Otomatis jika yakin',
    desc: 'Catat transaksi otomatis bila AI yakin, sisanya masuk ke tab Approval.',
  },
  {
    value: 'CONFIRM_ALWAYS',
    label: 'Selalu konfirmasi dulu',
    desc: 'Semua deteksi transaksi otomatis ditahan di Approval sampai disetujui.',
  },
  {
    value: 'DISABLED',
    label: 'Nonaktifkan auto-capture',
    desc: 'Hanya catat transaksi lewat perintah manual di chat atau dashboard.',
  },
];

const EVENT_LABELS = {
  REMINDER: 'Pengingat / Alarm',
  DAILY_BRIEFING: 'Briefing Pagi Harian',
  DAILY_RECAP: 'Rekap Keuangan & Tugas Malam',
};

export default function SettingsTab({ user, onRefresh, onAccountLinked }) {
  const [activeSubTab, setActiveSubTab] = useState('account');

  // Account Linking state
  const [linkedChannels, setLinkedChannels] = useState([]);
  const [loadingChannels, setLoadingChannels] = useState(false);

  // Outbound OTP flow
  const [otpChannel, setOtpChannel] = useState('DISCORD');
  const [externalIdInput, setExternalIdInput] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpExpiresAt, setOtpExpiresAt] = useState(null);
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);

  // Inbound !link flow
  const [inboundChannel, setInboundChannel] = useState('WHATSAPP');
  const [inboundCode, setInboundCode] = useState('');
  const [inboundCommand, setInboundCommand] = useState('');
  const [inboundExpiresAt, setInboundExpiresAt] = useState(null);
  const [inboundBusy, setInboundBusy] = useState(false);
  const [unlinkingKey, setUnlinkingKey] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  // Notifications & Auto-capture state
  const [notifPrefs, setNotifPrefs] = useState([]);
  const [supportedEvents, setSupportedEvents] = useState(['REMINDER', 'DAILY_BRIEFING', 'DAILY_RECAP']);
  const [supportedChannels, setSupportedChannels] = useState(['DISCORD', 'WHATSAPP']);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('06:00');
  const [autoCapturePolicy, setAutoCapturePolicy] = useState('AUTO_IF_CONFIDENT');
  const [loadingNotifs, setLoadingNotifs] = useState(false);
  const [savingNotifs, setSavingNotifs] = useState(false);

  // Feedback banner
  const [feedback, setFeedback] = useState(null);

  const showFeedback = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const loadLinkedChannels = useCallback(async () => {
    setLoadingChannels(true);
    try {
      const res = await api.getLinkedChannels();
      setLinkedChannels(res.channels || []);
    } catch (err) {
      showFeedback('error', err.message || 'Gagal memuat daftar kanal tertaut.');
    } finally {
      setLoadingChannels(false);
    }
  }, []);

  const loadNotifAndPolicy = useCallback(async () => {
    setLoadingNotifs(true);
    try {
      const [notifRes, prefRes] = await Promise.all([
        api.getNotificationPreferences(),
        api.getPreferences(),
      ]);
      setNotifPrefs(notifRes.preferences || []);
      if (notifRes.supported_events?.length) setSupportedEvents(notifRes.supported_events);
      if (notifRes.supported_channels?.length) setSupportedChannels(notifRes.supported_channels);
      if (notifRes.quiet_hours) {
        setQuietStart(notifRes.quiet_hours.start || '22:00');
        setQuietEnd(notifRes.quiet_hours.end || '06:00');
      }
      const globalPref = prefRes?.preferences?.GLOBAL || prefRes?.global;
      if (globalPref?.auto_capture_policy) {
        setAutoCapturePolicy(globalPref.auto_capture_policy);
      }
    } catch (err) {
      showFeedback('error', err.message || 'Gagal memuat pengaturan notifikasi.');
    } finally {
      setLoadingNotifs(false);
    }
  }, []);

  useEffect(() => {
    if (activeSubTab === 'account') {
      loadLinkedChannels();
    } else if (activeSubTab === 'notifications') {
      loadNotifAndPolicy();
    }
  }, [activeSubTab, loadLinkedChannels, loadNotifAndPolicy]);

  const handleCopy = async (key, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      showFeedback('error', 'Gagal menyalin teks ke clipboard.');
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    if (!externalIdInput.trim()) {
      showFeedback('error', 'Masukkan Discord User ID atau Nomor WhatsApp terlebih dahulu.');
      return;
    }
    setOtpBusy(true);
    setFeedback(null);
    try {
      const res = await api.requestOutboundLinkOtp(otpChannel, externalIdInput.trim());
      setOtpRequested(true);
      setOtpExpiresAt(res.expires_at || null);
      setOtpCodeInput('');
      showFeedback('success', res.message || 'Kode OTP 6 digit telah dikirim oleh Jarvis.');
    } catch (err) {
      showFeedback('error', err.message || 'Gagal mengirim OTP verifikasi.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!otpCodeInput.trim()) {
      showFeedback('error', 'Masukkan kode OTP 6 digit yang dikirim oleh bot.');
      return;
    }
    setOtpBusy(true);
    setFeedback(null);
    try {
      const res = await api.verifyOutboundLinkOtp(otpCodeInput.trim());
      setOtpRequested(false);
      setOtpCodeInput('');
      setExternalIdInput('');
      await loadLinkedChannels();
      if (onAccountLinked) await onAccountLinked();
      if (onRefresh) await onRefresh();
      showFeedback(
        'success',
        `Berhasil menautkan ${res.channel_type}! Role aktif Anda sekarang: ${res.role || user?.role || 'MEMBER'}.`
      );
    } catch (err) {
      showFeedback('error', err.message || 'Kode OTP tidak valid atau sudah kedaluwarsa.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleGenerateInboundCode = async () => {
    setInboundBusy(true);
    setFeedback(null);
    try {
      const res = await api.generateInboundLinkCode(inboundChannel);
      setInboundCode(res.code || '');
      setInboundCommand(res.command || `!link ${res.code}`);
      setInboundExpiresAt(res.expires_at || null);
      showFeedback('success', `Kode !link untuk ${inboundChannel} dibuat. Berlaku 10 menit.`);
    } catch (err) {
      showFeedback('error', err.message || 'Gagal membuat kode !link.');
    } finally {
      setInboundBusy(false);
    }
  };

  const handleUnlinkChannel = async (channelType, externalId) => {
    const label = externalId ? `${channelType} (${externalId})` : channelType;
    if (!window.confirm(`Cabut penautan ${label} dari akun Web ini?`)) return;
    const key = `${channelType}-${externalId || 'all'}`;
    setUnlinkingKey(key);
    setFeedback(null);
    try {
      const res = await api.unlinkChannel(channelType, externalId);
      setOtpRequested(false);
      setInboundCode('');
      setInboundCommand('');
      await loadLinkedChannels();
      if (onAccountLinked) await onAccountLinked();
      if (onRefresh) await onRefresh();
      showFeedback('success', res.message || `Penautan ${label} berhasil dicabut.`);
    } catch (err) {
      showFeedback('error', err.message || 'Gagal mencabut penautan kanal.');
    } finally {
      setUnlinkingKey('');
    }
  };

  const linkedDiscord = linkedChannels.find((c) => c.channel_type === 'DISCORD');
  const linkedWhatsapp = linkedChannels.find((c) => c.channel_type === 'WHATSAPP');
  const isOtpChannelLinked =
    (otpChannel === 'DISCORD' && Boolean(linkedDiscord)) ||
    (otpChannel === 'WHATSAPP' && Boolean(linkedWhatsapp));
  const isInboundChannelLinked =
    (inboundChannel === 'DISCORD' && Boolean(linkedDiscord)) ||
    (inboundChannel === 'WHATSAPP' && Boolean(linkedWhatsapp));

  const isChannelEnabled = (eventType, channelType) => {
    const found = notifPrefs.find(
      (p) => p.event_type === eventType && p.channel_type === channelType
    );
    return found ? Boolean(found.enabled) : true;
  };

  const handleToggleNotif = async (eventType, channelType) => {
    const nextEnabled = !isChannelEnabled(eventType, channelType);
    setSavingNotifs(true);
    try {
      await api.setNotificationPreference({
        event_type: eventType,
        channel_type: channelType,
        enabled: nextEnabled,
      });
      await loadNotifAndPolicy();
    } catch (err) {
      showFeedback('error', err.message || 'Gagal mengubah preferensi notifikasi.');
    } finally {
      setSavingNotifs(false);
    }
  };

  const handleSaveQuietHours = async (e) => {
    e.preventDefault();
    setSavingNotifs(true);
    try {
      await api.updateQuietHours({
        quiet_hours_start: quietStart,
        quiet_hours_end: quietEnd,
      });
      showFeedback('success', 'Quiet Hours berhasil disimpan.');
    } catch (err) {
      showFeedback('error', err.message || 'Gagal menyimpan Quiet Hours.');
    } finally {
      setSavingNotifs(false);
    }
  };

  const handlePolicyChange = async (policy) => {
    setAutoCapturePolicy(policy);
    setSavingNotifs(true);
    try {
      await api.updateGlobalPreferences({ auto_capture_policy: policy });
      showFeedback('success', 'Kebijakan auto-capture keuangan berhasil diperbarui.');
    } catch (err) {
      showFeedback('error', err.message || 'Gagal menyimpan kebijakan auto-capture.');
    } finally {
      setSavingNotifs(false);
    }
  };

  const roleBadgeClass =
    user?.role === 'OWNER'
      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
      : user?.role === 'ADMIN'
        ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
        : 'bg-slate-700/60 text-slate-300 border-slate-600/60';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-indigo-400" />
            Pengaturan Jarvis
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Kelola penautan akun Discord & WhatsApp, persona AI, jadwal notifikasi, dan perangkat aktif.
          </p>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {SUB_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveSubTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
                  : 'bg-slate-900/60 text-slate-400 hover:text-white hover:bg-slate-800 border border-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Global Feedback */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-sm ${
            feedback.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <Check className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Sub-tab 1: Profil & Penautan Akun */}
      {activeSubTab === 'account' && (
        <div className="space-y-6">
          {/* Identity Card */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-lg font-semibold text-white">Identitas Akun Web</h2>
                  <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${roleBadgeClass}`}>
                    {user?.role || 'MEMBER'}
                  </span>
                </div>
                <p className="text-sm text-slate-400">
                  Email: <span className="text-slate-200">{user?.email || '-'}</span>
                </p>
                <div className="flex items-center gap-2 text-xs text-slate-400 pt-1">
                  <span>Canonical User ID:</span>
                  <code className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-indigo-300 font-mono">
                    {user?.id || '-'}
                  </code>
                  {user?.id && (
                    <button
                      onClick={() => handleCopy('userid', user.id)}
                      className="text-slate-400 hover:text-white p-1"
                      title="Salin User ID"
                    >
                      {copiedKey === 'userid' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              <button
                onClick={() => {
                  loadLinkedChannels();
                  if (onAccountLinked) onAccountLinked();
                }}
                disabled={loadingChannels}
                className="self-start flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingChannels ? 'animate-spin' : ''}`} />
                Refresh Status
              </button>
            </div>

            {/* Linked Channels */}
            <div className="mt-5 pt-4 border-t border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                Kanal yang Sudah Tertaut
              </h3>
              {linkedChannels.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Belum ada akun Discord atau WhatsApp yang tertaut ke akun Web ini.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {linkedChannels.map((ch) => {
                    const extId = ch.external_user_id || ch.external_id;
                    const canUnlink = ch.channel_type === 'DISCORD' || ch.channel_type === 'WHATSAPP';
                    const key = `${ch.channel_type}-${extId || 'all'}`;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950/70 border border-slate-800"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400 shrink-0">
                            {ch.channel_type === 'DISCORD' ? (
                              <Hash className="w-4 h-4" />
                            ) : (
                              <MessageCircle className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-white flex items-center gap-2">
                              <span>{ch.channel_type}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                                Terverifikasi
                              </span>
                            </div>
                            <div className="text-xs text-slate-400 font-mono truncate">{extId}</div>
                          </div>
                        </div>
                        {canUnlink && (
                          <button
                            type="button"
                            onClick={() => handleUnlinkChannel(ch.channel_type, extId)}
                            disabled={unlinkingKey === key}
                            className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-medium transition-colors disabled:opacity-50"
                            title={`Cabut penautan ${ch.channel_type}`}
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            {unlinkingKey === key ? 'Mencabut...' : 'Cabut'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Two Verification Flows */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Flow A: Outbound ID + OTP Verification */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Metode 1: Verifikasi ID + OTP (Direkomendasikan)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Masukkan Discord User ID atau Nomor WhatsApp Anda. Jarvis akan mengirim OTP 6 digit ke DM/chat Anda untuk memastikan Anda pemilik aslinya.
                  </p>
                </div>
              </div>

              <form onSubmit={handleRequestOtp} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Pilih Platform
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {['DISCORD', 'WHATSAPP'].map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => {
                          setOtpChannel(ch);
                          setOtpRequested(false);
                        }}
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all ${
                          otpChannel === ch
                            ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {ch === 'DISCORD' ? 'Discord (User ID)' : 'WhatsApp (Nomor HP)'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {otpChannel === 'DISCORD'
                      ? 'Discord User ID (17-20 digit angka)'
                      : 'Nomor WhatsApp (misal 0812xxx atau 62812xxx)'}
                  </label>
                  {isOtpChannelLinked ? (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
                      Akun {otpChannel} Anda sudah tertaut dengan{' '}
                      <span className="font-mono font-semibold">
                        {(otpChannel === 'DISCORD'
                          ? linkedDiscord?.external_user_id || linkedDiscord?.external_id
                          : linkedWhatsapp?.external_user_id || linkedWhatsapp?.external_id) || '-'}
                      </span>
                      . Klik <strong>Cabut</strong> di atas terlebih dahulu jika ingin menautkan akun {otpChannel} lain.
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={externalIdInput}
                        onChange={(e) => setExternalIdInput(e.target.value)}
                        placeholder={
                          otpChannel === 'DISCORD' ? 'Contoh: 528917462819340288' : 'Contoh: 081234567890'
                        }
                        className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="submit"
                        disabled={otpBusy}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
                      >
                        <Send className="w-4 h-4" />
                        {otpBusy && !otpRequested ? 'Mengirim...' : 'Kirim OTP'}
                      </button>
                    </div>
                  )}
                </div>
              </form>

              {otpRequested && (
                <form
                  onSubmit={handleVerifyOtp}
                  className="pt-3 border-t border-slate-800 space-y-3"
                >
                  <div className="flex items-center justify-between text-xs text-indigo-300">
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      Masukkan 6 digit OTP dari {otpChannel === 'DISCORD' ? 'DM Discord' : 'WhatsApp'}
                    </span>
                    {otpExpiresAt && (
                      <span className="text-slate-400">
                        Exp: {new Date(otpExpiresAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCodeInput}
                      onChange={(e) => setOtpCodeInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="6 digit OTP"
                      className="flex-1 bg-slate-950 border border-indigo-500/40 rounded-xl px-3.5 py-2 text-sm tracking-widest font-mono text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400"
                    />
                    <button
                      type="submit"
                      disabled={otpBusy || otpCodeInput.length < 6}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
                    >
                      {otpBusy ? 'Memverifikasi...' : 'Verifikasi'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Flow B: Inbound !link Code */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400">
                  <Link2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Metode 2: Kirim Perintah !link dari Chat
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Cocok jika DM Discord Anda tertutup atau ingin menautkan langsung dari chat bot WhatsApp / Discord.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {['WHATSAPP', 'DISCORD'].map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => {
                        setInboundChannel(ch);
                        setInboundCode('');
                        setInboundCommand('');
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all ${
                        inboundChannel === ch
                          ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                          : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {ch === 'WHATSAPP' ? 'Via WhatsApp' : 'Via Discord'}
                    </button>
                  ))}
                </div>

                {isInboundChannelLinked ? (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
                    Akun {inboundChannel} sudah tertaut. Cabut penautan {inboundChannel} di atas terlebih dahulu untuk membuat kode baru.
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleGenerateInboundCode}
                    disabled={inboundBusy}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-medium transition-colors"
                  >
                    {inboundBusy ? 'Membuat Kode...' : `Buat Kode !link untuk ${inboundChannel}`}
                  </button>
                )}

                {inboundCode && (
                  <div className="p-4 rounded-xl bg-slate-950 border border-indigo-500/30 space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Kirim pesan ini ke Jarvis di {inboundChannel}:</span>
                      {inboundExpiresAt && (
                        <span>
                          Exp: {new Date(inboundExpiresAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-2 rounded-lg border border-slate-800">
                      <code className="text-base font-mono font-bold text-indigo-300">
                        {inboundCommand}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy('inbound', inboundCommand)}
                        className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-md bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600/30"
                      >
                        {copiedKey === 'inbound' ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> Disalin
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" /> Salin
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sub-tab 2: Persona AI */}
      {activeSubTab === 'persona' && <PersonalityTab user={user} />}

      {/* Sub-tab 3: Notifikasi & Keamanan */}
      {activeSubTab === 'notifications' && (
        <div className="space-y-6">
          {loadingNotifs ? (
            <div className="p-8 text-center text-slate-400 text-sm">
              Memuat pengaturan notifikasi & keamanan...
            </div>
          ) : (
            <>
              {/* Quiet Hours */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Clock className="w-5 h-5 text-indigo-400" />
                  <div>
                    <h2 className="text-base font-semibold text-white">Quiet Hours (Jam Tenang)</h2>
                    <p className="text-xs text-slate-400">
                      Tunda notifikasi non-darurat pada rentang jam istirahat Anda.
                    </p>
                  </div>
                </div>
                <form onSubmit={handleSaveQuietHours} className="flex flex-wrap items-end gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Mulai</label>
                    <input
                      type="time"
                      value={quietStart}
                      onChange={(e) => setQuietStart(e.target.value)}
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Selesai</label>
                    <input
                      type="time"
                      value={quietEnd}
                      onChange={(e) => setQuietEnd(e.target.value)}
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingNotifs}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
                  >
                    Simpan Jam Tenang
                  </button>
                </form>
              </div>

              {/* Channel Matrix */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Bell className="w-5 h-5 text-indigo-400" />
                  <div>
                    <h2 className="text-base font-semibold text-white">Preferensi Kanal Notifikasi</h2>
                    <p className="text-xs text-slate-400">
                      Pilih ke mana Jarvis mengirim pengingat, briefing pagi, dan rekap harian.
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-slate-800 text-xs text-slate-400 uppercase">
                        <th className="py-2.5 pr-4">Jenis Event</th>
                        {supportedChannels.map((ch) => (
                          <th key={ch} className="py-2.5 px-4 text-center">
                            {ch}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {supportedEvents.map((ev) => (
                        <tr key={ev}>
                          <td className="py-3 pr-4 text-slate-200 font-medium">
                            {EVENT_LABELS[ev] || ev}
                          </td>
                          {supportedChannels.map((ch) => {
                            const active = isChannelEnabled(ev, ch);
                            return (
                              <td key={ch} className="py-3 px-4 text-center">
                                <button
                                  type="button"
                                  disabled={savingNotifs}
                                  onClick={() => handleToggleNotif(ev, ch)}
                                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                                    active
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                      : 'bg-slate-800 border-slate-700 text-slate-400'
                                  }`}
                                >
                                  {active ? 'Aktif' : 'Mati'}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Auto-Capture Policy */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Wallet className="w-5 h-5 text-indigo-400" />
                  <div>
                    <h2 className="text-base font-semibold text-white">Kebijakan Auto-Capture Keuangan</h2>
                    <p className="text-xs text-slate-400">
                      Atur bagaimana Jarvis menangani deteksi transaksi otomatis dari notifikasi m-banking / e-wallet.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {POLICY_OPTIONS.map((opt) => {
                    const selected = autoCapturePolicy === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={savingNotifs}
                        onClick={() => handlePolicyChange(opt.value)}
                        className={`text-left p-4 rounded-xl border transition-all ${
                          selected
                            ? 'bg-indigo-600/15 border-indigo-500 text-white'
                            : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-sm font-semibold">{opt.label}</div>
                        <p className="text-xs text-slate-400 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Sub-tab 4: Perangkat & Sesi */}
      {activeSubTab === 'devices' && <DevicesTab onRefresh={onRefresh} />}
    </div>
  );
}
