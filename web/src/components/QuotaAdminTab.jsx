import React, { useState, useEffect, useCallback } from 'react';
import {
  Cpu,
  Users,
  MessageSquare,
  Infinity as InfinityIcon,
  RefreshCw,
  RotateCcw,
  Edit3,
  Check,
  X,
  Shield,
  TrendingUp,
} from 'lucide-react';
import { api } from '../api';

export default function QuotaAdminTab({ user }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [tokenLimitInput, setTokenLimitInput] = useState('20000');
  const [msgLimitInput, setMsgLimitInput] = useState('40');
  const [unlimitedInput, setUnlimitedInput] = useState(false);
  const [savingId, setSavingId] = useState(null);

  const loadQuotas = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.getAdminQuotas();
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQuotas();
  }, [loadQuotas]);

  const startEdit = (u) => {
    setEditingUser(u.id);
    setTokenLimitInput(String(u.dailyTokenLimit ?? data?.defaults?.dailyTokenLimit ?? 20000));
    setMsgLimitInput(String(u.dailyMessageLimit ?? data?.defaults?.dailyMessageLimit ?? 40));
    setUnlimitedInput(Boolean(u.isUnlimited));
  };

  const handleSave = async (u) => {
    try {
      setSavingId(u.id);
      await api.updateUserQuota(u.id, {
        daily_token_limit: parseInt(tokenLimitInput, 10) || 20000,
        daily_message_limit: parseInt(msgLimitInput, 10) || 40,
        is_unlimited: unlimitedInput,
      });
      setEditingUser(null);
      await loadQuotas();
    } catch (err) {
      alert(`Gagal menyimpan kuota: ${err.message}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleResetToday = async (u) => {
    if (!confirm(`Reset pemakaian token hari ini untuk ${u.displayName || u.id}?`)) return;
    try {
      setSavingId(u.id);
      await api.resetUserQuotaToday(u.id);
      await loadQuotas();
    } catch (err) {
      alert(`Gagal mereset pemakaian: ${err.message}`);
    } finally {
      setSavingId(null);
    }
  };

  const fmt = (n) => Number(n || 0).toLocaleString('id-ID');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-400" />
            <span>Manajemen Kuota Token AI</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Pantau konsumsi token Gemini & atur batas harian per user (OWNER & ADMIN otomatis bebas limit)
          </p>
        </div>

        <button
          onClick={loadQuotas}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Summary KPI Cards */}
      {data?.summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Token Hari Ini (WIB)</span>
              <Cpu className="w-4 h-4 text-indigo-400" />
            </div>
            <p className="text-2xl font-bold text-white">{fmt(data.summary.totalTokensToday)}</p>
            <p className="text-[11px] text-slate-500 mt-1">Tanggal: {data.usageDate}</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Pesan Chat Hari Ini</span>
              <MessageSquare className="w-4 h-4 text-violet-400" />
            </div>
            <p className="text-2xl font-bold text-white">{fmt(data.summary.totalMessagesToday)}</p>
            <p className="text-[11px] text-slate-500 mt-1">Reset otomatis 00:00 WIB</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Total 7 Hari Terakhir</span>
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="text-2xl font-bold text-white">{fmt(data.summary.totalTokens7d)}</p>
            <p className="text-[11px] text-slate-500 mt-1">Seluruh pengguna: {fmt(data.summary.totalTokensAllTime)}</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>Default Limit USER</span>
              <Users className="w-4 h-4 text-amber-400" />
            </div>
            <p className="text-2xl font-bold text-white">{fmt(data.defaults?.dailyTokenLimit)}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Maks {fmt(data.defaults?.dailyMessageLimit)} pesan/hari · User aktif: {data.summary.activeUsersCount}
            </p>
          </div>
        </div>
      )}

      {/* User Table */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-3.5 px-4">Pengguna</th>
                <th className="py-3.5 px-4">Role</th>
                <th className="py-3.5 px-4">Pakai Hari Ini</th>
                <th className="py-3.5 px-4">Batas Harian</th>
                <th className="py-3.5 px-4">7 Hari</th>
                <th className="py-3.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(data?.users || []).map((u) => {
                const isEditing = editingUser === u.id;
                return (
                  <tr key={u.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-white">{u.displayName || u.id}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {u.callsign ? `@${u.callsign} · ` : ''}{u.id}
                      </div>
                      {Array.isArray(u.linkedChannels) && u.linkedChannels.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {u.linkedChannels.map((ch) => (
                            <span
                              key={ch}
                              className="px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-[10px] font-medium text-slate-300"
                            >
                              {ch}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          u.isPrivilegedRole
                            ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {u.isPrivilegedRole && <Shield className="w-3 h-3" />}
                        {u.role}
                      </span>
                    </td>

                    <td className="py-3 px-4 min-w-[180px]">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-slate-200 font-medium">{fmt(u.todayTokens)} tok</span>
                        <span className="text-slate-500">{u.todayMessages} msg</span>
                      </div>
                      {!u.isUnlimited && (
                        <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              u.percentUsed >= 90 ? 'bg-rose-500' : u.percentUsed >= 65 ? 'bg-amber-400' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${u.percentUsed}%` }}
                          />
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      {isEditing ? (
                        <div className="flex flex-col gap-1.5 max-w-[200px]">
                          <label className="flex items-center gap-1.5 text-xs text-slate-300">
                            <input
                              type="checkbox"
                              checked={unlimitedInput}
                              onChange={(e) => setUnlimitedInput(e.target.checked)}
                              className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                            />
                            Unlimited
                          </label>
                          {!unlimitedInput && (
                            <div className="flex gap-1.5">
                              <input
                                type="number"
                                value={tokenLimitInput}
                                onChange={(e) => setTokenLimitInput(e.target.value)}
                                className="w-24 px-2 py-1 text-xs rounded bg-slate-950 border border-slate-700 text-white"
                                placeholder="Token"
                              />
                              <input
                                type="number"
                                value={msgLimitInput}
                                onChange={(e) => setMsgLimitInput(e.target.value)}
                                className="w-16 px-2 py-1 text-xs rounded bg-slate-950 border border-slate-700 text-white"
                                placeholder="Msg"
                              />
                            </div>
                          )}
                        </div>
                      ) : u.isUnlimited ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                          <InfinityIcon className="w-4 h-4" />
                          Bebas ({u.isPrivilegedRole ? u.role : 'VIP'})
                        </span>
                      ) : (
                        <div className="text-xs text-slate-300">
                          <div>{fmt(u.dailyTokenLimit)} token</div>
                          <div className="text-[11px] text-slate-500">{fmt(u.dailyMessageLimit)} pesan/hari</div>
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-400">
                      <div>{fmt(u.tokens7d)} tok</div>
                      <div className="text-[11px] text-slate-500">{u.messages7d} msg</div>
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <button
                              onClick={() => handleSave(u)}
                              disabled={savingId === u.id}
                              className="p-1.5 rounded-lg bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 border border-emerald-500/30"
                              title="Simpan"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingUser(null)}
                              className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white border border-slate-700"
                              title="Batal"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <>
                            {!u.isPrivilegedRole && (
                              <button
                                onClick={() => startEdit(u)}
                                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-indigo-300 hover:bg-slate-700 border border-slate-700"
                                title="Atur Kuota User"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {u.todayTokens > 0 && (
                              <button
                                onClick={() => handleResetToday(u)}
                                disabled={savingId === u.id}
                                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-amber-300 hover:bg-slate-700 border border-slate-700"
                                title="Reset Pemakaian Hari Ini"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && (!data?.users || data.users.length === 0) && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                    Belum ada data pengguna.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
