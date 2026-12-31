import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Plus,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Sparkles,
  Bot,
  Pin,
  PinOff,
  Trash2,
  Edit3,
  Check,
  X,
  Download,
  Archive,
  Mic,
  MicOff,
  Copy,
  RotateCcw,
  Wrench,
  Wallet,
  CheckSquare,
  Calendar,
  Bell,
  Code2,
  Brain,
  AlertTriangle,
  Infinity as InfinityIcon,
  MoreHorizontal,
  ArrowUp,
  Paperclip,
  FolderOpen,
  FileSpreadsheet,
  BarChart3,
  Cpu,
  Globe,
  Image as ImageIcon,
} from 'lucide-react';
import { api } from '../api';
import MarkdownRenderer from './MarkdownRenderer';

function WorkspaceChartPreview({ fileId, filename, onDownload }) {
  const [imgUrl, setImgUrl] = useState(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let active = true;
    let objUrl = null;
    api
      .fetchWorkspaceFileBlob(fileId, true)
      .then((blob) => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setImgUrl(objUrl);
      })
      .catch(() => {
        if (active) setErr(true);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [fileId]);

  if (err) return null;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/90 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/80 text-xs">
        <span className="inline-flex items-center gap-1.5 text-indigo-300 font-medium truncate">
          <ImageIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{filename}</span>
        </span>
        <button
          type="button"
          onClick={() => onDownload(fileId, filename)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] shrink-0"
        >
          <Download className="w-3 h-3" />
          Unduh PNG
        </button>
      </div>
      {imgUrl ? (
        <img src={imgUrl} alt={filename} className="w-full max-h-[420px] object-contain bg-slate-950" />
      ) : (
        <div className="h-36 flex items-center justify-center text-xs text-slate-500 animate-pulse">
          Memuat grafik visualisasi...
        </div>
      )}
    </div>
  );
}

const SLASH_COMMANDS = [
  { cmd: '/cari', label: 'Cari info / dataset di internet', template: 'Cari di internet tentang ', icon: Globe },
  { cmd: '/dataset', label: 'Unduh & inspeksi dataset dari URL', template: 'Unduh dan inspeksi dataset dari URL ini: ', icon: FileSpreadsheet },
  { cmd: '/bersihkan', label: 'Bersihkan dataset di workspace', template: 'Inspeksi lalu bersihkan dataset yang ada di workspace room ini', icon: Sparkles },
  { cmd: '/eda', label: 'EDA, statistik lanjut & grafik', template: 'Lakukan EDA lengkap, uji statistik korelasi, dan buatkan grafik visualisasi dari dataset di workspace', icon: BarChart3 },
  { cmd: '/modelai', label: 'Latih model AI (ML Pipeline)', template: 'Buatkan dan latih model AI terbaik untuk memprediksi kolom  pada dataset di workspace', icon: Cpu },
  { cmd: '/keuangan', label: 'Cek / catat keuangan', template: 'Rekap pengeluaran gw hari ini dan bulan ini dong', icon: Wallet },
  { cmd: '/tugas', label: 'Lihat daftar tugas aktif', template: 'Tampilkan semua daftar tugas gw yang masih pending', icon: CheckSquare },
  { cmd: '/jadwal', label: 'Cek agenda & jadwal', template: 'Apa saja jadwal dan agenda gw hari ini sampai besok?', icon: Calendar },
  { cmd: '/alarm', label: 'Pasang pengingat / alarm', template: 'Ingatkan gw dalam 30 menit lagi untuk ', icon: Bell },
  { cmd: '/memori', label: 'Lihat ingatan Jarvis', template: 'Apa saja fakta dan preferensi yang kamu ingat tentang gw?', icon: Brain },
  { cmd: '/ringkas', label: 'Set respon ringkas', action: 'DEPTH_SHORT', icon: Sparkles },
  { cmd: '/detail', label: 'Set respon detail', action: 'DEPTH_DETAILED', icon: Code2 },
  { cmd: '/baru', label: 'Mulai room chat baru', action: 'NEW_ROOM', icon: Plus },
];

const QUICK_CHIPS = [
  { label: 'Riset Internet', icon: Globe, prompt: 'Cari di internet link dataset publik (.csv) tentang ' },
  { label: 'EDA & Grafik', icon: BarChart3, prompt: 'Inspeksi dataset di workspace, bersihkan data, lakukan EDA + uji statistik, dan buat grafik visualisasinya.' },
  { label: 'Buat Model AI', icon: Cpu, prompt: 'Latih model AI terbaik dari dataset bersih di workspace, tampilkan metrik evaluasi dan simpan modelnya.' },
  { label: 'Keuangan', icon: Wallet, prompt: 'Rekap pengeluaran dan pemasukan gw bulan ini dong' },
  { label: 'Tugas', icon: CheckSquare, prompt: 'Cek daftar tugas gw yang masih aktif' },
  { label: 'Jadwal', icon: Calendar, prompt: 'Apa jadwal dan agenda gw hari ini?' },
];

const PLUS_SHORTCUTS = [
  { label: 'Riset & Unduh Dataset', prefix: 'Cari di internet dan unduh dataset CSV tentang ', icon: Globe },
  { label: 'Bersihkan Dataset + EDA', prefix: 'Inspeksi, bersihkan missing/duplikat, lalu lakukan EDA & visualisasi dari file ', icon: BarChart3 },
  { label: 'Latih Model AI (.joblib)', prefix: 'Latih model AI untuk memprediksi kolom  menggunakan dataset ', icon: Cpu },
  { label: 'Catat Pengeluaran', prefix: 'Catat pengeluaran Rp  untuk ', icon: Wallet },
  { label: 'Tambah Tugas Baru', prefix: 'Tambahkan tugas baru: ', icon: CheckSquare },
  { label: 'Pasang Pengingat', prefix: 'Ingatkan gw jam  untuk ', icon: Bell },
];

function getWibGreeting() {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  const h = parseInt(hourStr, 10) || 12;
  if (h >= 4 && h < 11) return 'Selamat pagi';
  if (h >= 11 && h < 15) return 'Selamat siang';
  if (h >= 15 && h < 19) return 'Selamat sore';
  return 'Selamat malam';
}

function groupRoomsByTime(rooms) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;
  const weekStart = todayStart - 7 * 86400000;

  const groups = {
    pinned: [],
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };

  for (const r of rooms) {
    if (r.is_pinned) {
      groups.pinned.push(r);
      continue;
    }
    const ts = new Date(r.last_message_at || r.updated_at || r.created_at).getTime();
    if (ts >= todayStart) groups.today.push(r);
    else if (ts >= yesterdayStart) groups.yesterday.push(r);
    else if (ts >= weekStart) groups.week.push(r);
    else groups.older.push(r);
  }

  return [
    { key: 'pinned', label: 'Disematkan', items: groups.pinned },
    { key: 'today', label: 'Hari Ini', items: groups.today },
    { key: 'yesterday', label: 'Kemarin', items: groups.yesterday },
    { key: 'week', label: '7 Hari Terakhir', items: groups.week },
    { key: 'older', label: 'Lebih Lama', items: groups.older },
  ].filter((g) => g.items.length > 0);
}

function formatCountdown(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  return `${hrs}j ${mins}m`;
}

function formatCompactNum(n) {
  const num = Number(n || 0);
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(num);
}

export default function ChatTab({ user, onDataMutated, onNavigate }) {
  const [rooms, setRooms] = useState([]);
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [activeRoom, setActiveRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [quota, setQuota] = useState(null);

  // UI & Sidebar States
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Composer States
  const [inputText, setInputText] = useState('');
  const [chatMode, setChatMode] = useState('CHAT'); // 'CHAT' | 'TOOLS'
  const [responseDepth, setResponseDepth] = useState('NORMAL'); // 'SHORT' | 'NORMAL' | 'DETAILED'
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [listening, setListening] = useState(false);

  // Room action & Workspace states
  const [menuRoomId, setMenuRoomId] = useState(null);
  const [renamingRoomId, setRenamingRoomId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [workspaceFiles, setWorkspaceFiles] = useState([]);
  const [showWorkspaceDrawer, setShowWorkspaceDrawer] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const recognitionRef = useRef(null);
  const fileInputRef = useRef(null);

  const isPrivileged = ['OWNER', 'ADMIN'].includes(String(user?.role || '').toUpperCase());
  const displayName = user?.callsign || user?.displayName || user?.email?.split('@')[0] || 'Kawan';

  const loadRoomsAndQuota = useCallback(async () => {
    try {
      setLoadingRooms(true);
      const [roomsRes, quotaRes] = await Promise.allSettled([
        api.getChatRooms({ q: searchQuery.trim(), archived: String(showArchived) }),
        api.getChatQuota(),
      ]);
      if (roomsRes.status === 'fulfilled') {
        setRooms(roomsRes.value?.rooms || []);
      }
      if (quotaRes.status === 'fulfilled' && quotaRes.value?.quota) {
        setQuota(quotaRes.value.quota);
      }
    } catch (_) {
    } finally {
      setLoadingRooms(false);
    }
  }, [searchQuery, showArchived]);

  const loadWorkspaceFiles = useCallback(async (roomId = activeRoomId) => {
    try {
      const res = await api.listWorkspaceFiles(roomId);
      setWorkspaceFiles(res.files || []);
    } catch (_) {}
  }, [activeRoomId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadRoomsAndQuota();
      loadWorkspaceFiles(activeRoomId);
    }, 150);
    return () => clearTimeout(timer);
  }, [loadRoomsAndQuota, loadWorkspaceFiles, activeRoomId]);

  const openRoom = useCallback(async (roomId) => {
    if (!roomId) {
      setActiveRoomId(null);
      setActiveRoom(null);
      setMessages([]);
      setErrorBanner(null);
      return;
    }
    try {
      setActiveRoomId(roomId);
      setLoadingMessages(true);
      setErrorBanner(null);
      const res = await api.getRoomMessages(roomId);
      setActiveRoom(res.room || null);
      if (res.room?.mode) setChatMode(res.room.mode);
      if (res.room?.response_depth) setResponseDepth(res.room.response_depth);
      setMessages(res.messages || []);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }, [inputText]);

  const handleNewChat = () => {
    setActiveRoomId(null);
    setActiveRoom(null);
    setMessages([]);
    setErrorBanner(null);
    setShowPlusMenu(false);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
    setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handleSendMessage = async (overrideText = null) => {
    const text = (overrideText !== null ? overrideText : inputText).trim();
    if (!text || sending) return;

    setErrorBanner(null);
    setShowPlusMenu(false);

    // Handle local slash actions
    if (text === '/baru') {
      setInputText('');
      handleNewChat();
      return;
    }
    if (text === '/ringkas') {
      setResponseDepth('SHORT');
      setInputText('');
      return;
    }
    if (text === '/detail') {
      setResponseDepth('DETAILED');
      setInputText('');
      return;
    }

    const tempId = `temp_${Date.now()}`;
    const optimisticTurn = {
      id: tempId,
      user_message: text,
      ai_reply: null,
      created_at: new Date().toISOString(),
      pending: true,
    };

    if (overrideText === null) setInputText('');
    setMessages((prev) => [...prev, optimisticTurn]);
    setSending(true);

    try {
      const res = await api.sendChatMessage({
        message: text,
        room_id: activeRoomId,
        channel: 'WEB',
        mode: chatMode,
        response_depth: responseDepth,
      });

      if (res.quota) setQuota(res.quota);

      if (res.room && !activeRoomId) {
        setActiveRoomId(res.room.id);
        setActiveRoom(res.room);
      } else if (res.room) {
        setActiveRoom(res.room);
      }

      const savedMsg = res.message || {
        id: `msg_${Date.now()}`,
        user_message: text,
        ai_reply: res.reply,
        total_tokens: res.usage?.totalTokens || 0,
        tool_name: res.tool?.name || null,
        metadata: {
          toolSuccess: res.tool?.success,
          toolTrace: res.toolTrace || [],
          artifacts: res.artifacts || [],
        },
        created_at: res.timestamp || new Date().toISOString(),
      };

      setMessages((prev) => prev.map((m) => (m.id === tempId ? savedMsg : m)));
      loadRoomsAndQuota();
      loadWorkspaceFiles(res.room?.id || activeRoomId);

      if (res.tool?.success) {
        onDataMutated?.();
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setErrorBanner(err.message || 'Gagal menghubungi Jarvis AI');
      if (err.status === 429) {
        api.getChatQuota().then((q) => q?.quota && setQuota(q.quota)).catch(() => {});
      }
      if (overrideText === null) setInputText(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Slash command filtering
  const slashSuggestions = useMemo(() => {
    if (!inputText.startsWith('/')) return [];
    const q = inputText.split(/\s+/)[0].toLowerCase();
    return SLASH_COMMANDS.filter((item) => item.cmd.startsWith(q));
  }, [inputText]);

  const applySlashCommand = (item) => {
    if (item.action === 'NEW_ROOM') {
      setInputText('');
      handleNewChat();
    } else if (item.action === 'DEPTH_SHORT') {
      setResponseDepth('SHORT');
      setInputText('');
    } else if (item.action === 'DEPTH_DETAILED') {
      setResponseDepth('DETAILED');
      setInputText('');
    } else if (item.template) {
      setInputText(item.template);
      textareaRef.current?.focus();
    }
  };

  // Voice Input via Web Speech API
  const toggleVoiceInput = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setErrorBanner('Browser ini belum mendukung pengenalan suara langsung (gunakan Chrome / Edge).');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechRecognition();
    rec.lang = 'id-ID';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
      setListening(false);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  // Room Management Handlers
  const handleTogglePin = async (room) => {
    setMenuRoomId(null);
    await api.updateChatRoom(room.id, { is_pinned: !room.is_pinned }).catch(() => {});
    loadRoomsAndQuota();
  };

  const handleToggleArchive = async (room) => {
    setMenuRoomId(null);
    await api.updateChatRoom(room.id, { is_archived: !room.is_archived }).catch(() => {});
    if (activeRoomId === room.id) handleNewChat();
    loadRoomsAndQuota();
  };

  const handleStartRename = (room) => {
    setMenuRoomId(null);
    setRenamingRoomId(room.id);
    setRenameValue(room.title);
  };

  const handleConfirmRename = async (roomId) => {
    const clean = renameValue.trim();
    if (!clean) return;
    await api.updateChatRoom(roomId, { title: clean }).catch(() => {});
    setRenamingRoomId(null);
    if (activeRoom?.id === roomId) {
      setActiveRoom((prev) => (prev ? { ...prev, title: clean } : prev));
    }
    loadRoomsAndQuota();
  };

  const handleDeleteRoom = async (roomId) => {
    setMenuRoomId(null);
    if (!confirm('Hapus room percakapan ini?')) return;
    await api.deleteChatRoom(roomId).catch(() => {});
    if (activeRoomId === roomId) handleNewChat();
    loadRoomsAndQuota();
  };

  const handleExportRoomMarkdown = () => {
    if (!activeRoom || messages.length === 0) return;
    const lines = [
      `# ${activeRoom.title}`,
      `> Diekspor dari Jarvis V3.1 · ${new Date().toLocaleString('id-ID')}`,
      '',
    ];
    messages.forEach((m) => {
      lines.push(`### 👤 ${displayName}`);
      lines.push(m.user_message || '');
      lines.push('');
      if (m.ai_reply) {
        lines.push(`### 🤖 Jarvis`);
        lines.push(m.ai_reply);
        lines.push('');
      }
      lines.push('---');
      lines.push('');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeRoom.title || 'jarvis-chat').replace(/[^a-zA-Z0-9_-]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyMessage = (id, text) => {
    navigator.clipboard?.writeText(text || '');
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 1600);
  };

  const handleDownloadWorkspaceFile = async (fileId, filename) => {
    try {
      const blob = await api.fetchWorkspaceFileBlob(fileId, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'file';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err.message || 'Gagal mengunduh file workspace.');
    }
  };

  const handleDeleteWorkspaceFile = async (fileId) => {
    try {
      await api.deleteWorkspaceFile(fileId);
      await loadWorkspaceFiles(activeRoomId);
    } catch (err) {
      setErrorBanner(err.message || 'Gagal menghapus file workspace.');
    }
  };

  const handleUploadDataset = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setUploadingFile(true);
    setErrorBanner(null);
    try {
      let targetRoomId = activeRoomId;
      if (!targetRoomId) {
        const roomRes = await api.createChatRoom({
          title: `Analisis: ${file.name}`,
          mode: chatMode,
          response_depth: responseDepth,
        });
        if (roomRes.room) {
          targetRoomId = roomRes.room.id;
          setActiveRoomId(roomRes.room.id);
          setActiveRoom(roomRes.room);
          loadRoomsAndQuota();
        }
      }
      const upRes = await api.uploadWorkspaceFile(file, targetRoomId);
      await loadWorkspaceFiles(targetRoomId);
      setShowWorkspaceDrawer(true);
      if (!inputText.trim() && upRes?.file?.filename) {
        setInputText(`Inspeksi dataset "${upRes.file.filename}", bersihkan datanya jika perlu, lalu lakukan EDA & visualisasi.`);
        textareaRef.current?.focus();
      }
    } catch (err) {
      setErrorBanner(err.message || 'Gagal mengunggah dataset.');
    } finally {
      setUploadingFile(false);
    }
  };

  const isQuotaBlocked = Boolean(
    quota && !quota.isUnlimited && (quota.remainingTokens <= 0 || quota.remainingMessages <= 0)
  );

  const groupedRooms = useMemo(() => groupRoomsByTime(rooms), [rooms]);

  // Composer Box Component (shared cleanly between Empty Hero & Active Thread)
  const renderComposer = (isCenteredHero = false) => (
    <div className={`relative w-full ${isCenteredHero ? 'max-w-2xl mx-auto' : 'max-w-3xl mx-auto'}`}>
      {/* Slash Command Autocomplete Popover */}
      {slashSuggestions.length > 0 && (
        <div className="absolute bottom-full left-0 right-0 mb-2 bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden z-30">
          <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-400 border-b border-slate-800 bg-slate-950/60">
            Perintah Cepat (/)
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/50">
            {slashSuggestions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={() => applySlashCommand(item)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-indigo-600/15 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-indigo-400" />
                    <span className="text-xs font-mono font-semibold text-indigo-300">{item.cmd}</span>
                    <span className="text-xs text-slate-300">{item.label}</span>
                  </div>
                  <span className="text-[10px] text-slate-500">Pilih</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* '+' Quick Shortcuts Menu */}
      {showPlusMenu && (
        <div className="absolute bottom-full left-0 mb-2 w-64 bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl p-1.5 z-30">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Sisipkan Template Aksi
          </div>
          {PLUS_SHORTCUTS.map((sc) => {
            const Icon = sc.icon;
            return (
              <button
                key={sc.label}
                type="button"
                onClick={() => {
                  setInputText(sc.prefix);
                  setShowPlusMenu(false);
                  textareaRef.current?.focus();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-slate-200 hover:bg-indigo-600/20 hover:text-white transition-colors"
              >
                <Icon className="w-4 h-4 text-indigo-400" />
                <span>{sc.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Rounded Input Card (Claude-style structure + Jarvis Indigo accent) */}
      <div
        className={`rounded-2xl border transition-all bg-slate-900/95 shadow-xl ${
          isQuotaBlocked
            ? 'border-rose-500/40 opacity-80'
            : 'border-slate-700/80 focus-within:border-indigo-500/70 focus-within:ring-1 focus-within:ring-indigo-500/30'
        }`}
      >
        <textarea
          ref={textareaRef}
          rows={isCenteredHero ? 2 : 1}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sending || isQuotaBlocked}
          placeholder={
            isQuotaBlocked
              ? 'Kuota token harian habis. Reset otomatis pukul 00:00 WIB...'
              : 'Ketik / untuk melihat perintah cepat, atau tanya Jarvis apa saja...'
          }
          className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 px-4 pt-3.5 pb-2 resize-none focus:outline-none max-h-44"
        />

        {/* Bottom Controls Bar inside Composer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-1.5">
            {/* + Button */}
            <button
              type="button"
              onClick={() => setShowPlusMenu((v) => !v)}
              title="Template Aksi Cepat"
              className={`p-1.5 rounded-lg border transition-colors ${
                showPlusMenu
                  ? 'bg-indigo-600/25 border-indigo-500/40 text-indigo-300'
                  : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-white hover:border-slate-700'
              }`}
            >
              <Plus className="w-4 h-4" />
            </button>

            {/* Upload Dataset Button */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.xlsx,.xls,.json,.parquet,.txt,.md"
              onChange={handleUploadDataset}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingFile}
              onClick={() => fileInputRef.current?.click()}
              title="Upload Dataset (CSV, Excel, JSON, Parquet)"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-800 bg-slate-950/70 text-slate-300 hover:text-white hover:border-indigo-500/50 text-[11px] font-medium transition-colors disabled:opacity-50"
            >
              <Paperclip className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{uploadingFile ? 'Uploading...' : 'Dataset'}</span>
            </button>

            {/* Chat / Tools Segmented Pill */}
            <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[11px]">
              <button
                type="button"
                onClick={() => setChatMode('CHAT')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  chatMode === 'CHAT' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Chat
              </button>
              <button
                type="button"
                onClick={() => setChatMode('TOOLS')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors flex items-center gap-1 ${
                  chatMode === 'TOOLS' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Wrench className="w-3 h-3" />
                <span>Tools</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Depth Selector */}
            <select
              value={responseDepth}
              onChange={(e) => setResponseDepth(e.target.value)}
              title="Kedalaman Jawaban"
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="SHORT">Flash · Ringkas</option>
              <option value="NORMAL">Flash · Standar</option>
              <option value="DETAILED">Flash · Detail</option>
            </select>

            {/* Voice Mic */}
            <button
              type="button"
              onClick={toggleVoiceInput}
              title={listening ? 'Hentikan rekam suara' : 'Dikte Suara (Bahasa Indonesia)'}
              className={`p-1.5 rounded-lg transition-colors ${
                listening
                  ? 'bg-rose-500/20 text-rose-400 animate-pulse border border-rose-500/40'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {/* Send Button */}
            <button
              type="button"
              onClick={() => handleSendMessage()}
              disabled={!inputText.trim() || sending || isQuotaBlocked}
              title="Kirim Pesan (Enter)"
              className={`p-2 rounded-xl transition-all ${
                inputText.trim() && !sending && !isQuotaBlocked
                  ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/25'
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
              }`}
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative flex flex-1 min-h-0 h-[calc(100vh-4.1rem)] bg-slate-950 overflow-hidden">
      {/* Mobile Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-30 lg:hidden"
        />
      )}

      {/* ===================================================================== */}
      {/* LEFT SIDEBAR — KHUSUS HALAMAN CHATBOT (Claude-style + Jarvis Indigo) */}
      {/* ===================================================================== */}
      <aside
        className={`${
          sidebarOpen ? 'translate-x-0 w-72' : '-translate-x-full lg:translate-x-0 lg:w-0 lg:border-r-0'
        } fixed lg:relative inset-y-0 left-0 z-40 lg:z-10 flex flex-col bg-slate-900/95 border-r border-slate-800/90 transition-all duration-200 overflow-hidden shrink-0`}
      >
        <div className="w-72 flex flex-col h-full">
          {/* Sidebar Header */}
          <div className="flex items-center justify-between px-3.5 py-3 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-white" />
              </div>
              <span className="font-semibold text-sm text-white">Jarvis Chat</span>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="Tutup Sidebar"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Actions: + Chat baru & Search */}
          <div className="p-3 space-y-2 border-b border-slate-800/60">
            <button
              type="button"
              onClick={handleNewChat}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-200 text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4 text-indigo-400" />
              <span>Chat baru</span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari room chat..."
                className="w-full bg-slate-950/80 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] pt-0.5">
              <span className="font-semibold text-slate-400 uppercase tracking-wider text-[10px]">
                {showArchived ? 'Room Diarsipkan' : 'Daftar Room Chat'}
              </span>
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  showArchived ? 'bg-amber-500/20 text-amber-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <Archive className="w-3 h-3" />
                <span>{showArchived ? 'Aktif' : 'Arsip'}</span>
              </button>
            </div>
          </div>

          {/* Scrollable Room List */}
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4">
            {loadingRooms && rooms.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500 animate-pulse">
                Memuat room percakapan...
              </div>
            ) : groupedRooms.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500">
                {searchQuery ? 'Tidak ada room yang cocok.' : 'Belum ada riwayat chat. Mulai obrolan baru!'}
              </div>
            ) : (
              groupedRooms.map((group) => (
                <div key={group.key} className="space-y-1">
                  <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {group.label}
                  </div>
                  {group.items.map((room) => {
                    const isActive = activeRoomId === room.id;
                    const isRenaming = renamingRoomId === room.id;
                    const isMenuOpen = menuRoomId === room.id;

                    return (
                      <div key={room.id} className="relative group">
                        {isRenaming ? (
                          <div className="flex items-center gap-1 px-2 py-1 bg-slate-950 rounded-xl border border-indigo-500/60">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => e.key === 'Enter' && handleConfirmRename(room.id)}
                              autoFocus
                              className="flex-1 bg-transparent text-xs text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleConfirmRename(room.id)}
                              className="p-1 text-emerald-400 hover:text-emerald-300"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingRoomId(null)}
                              className="p-1 text-slate-400 hover:text-white"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => openRoom(room.id)}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-colors ${
                              isActive
                                ? 'bg-indigo-600/20 text-white border border-indigo-500/30'
                                : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {room.is_pinned && <Pin className="w-3 h-3 text-indigo-400 shrink-0" />}
                              <span className="text-xs truncate">{room.title}</span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuRoomId(isMenuOpen ? null : room.id);
                              }}
                              className={`p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-700/80 transition-opacity ${
                                isMenuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {isMenuOpen && (
                          <div className="absolute right-2 top-9 w-40 bg-slate-950 border border-slate-700 rounded-xl shadow-2xl p-1 z-30 text-xs">
                            <button
                              type="button"
                              onClick={() => handleStartRename(room)}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-slate-400" />
                              <span>Ubah Judul</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTogglePin(room)}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-slate-800"
                            >
                              {room.is_pinned ? <PinOff className="w-3.5 h-3.5 text-amber-400" /> : <Pin className="w-3.5 h-3.5 text-indigo-400" />}
                              <span>{room.is_pinned ? 'Lepas Sematan' : 'Sematkan'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleArchive(room)}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-slate-800"
                            >
                              <Archive className="w-3.5 h-3.5 text-slate-400" />
                              <span>{room.is_archived ? 'Pulihkan' : 'Arsipkan'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRoom(room.id)}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Sidebar Bottom Quota Card */}
          <div className="p-3 border-t border-slate-800/80 bg-slate-950/50">
            <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-xs font-bold text-indigo-300 shrink-0">
                    {displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{displayName}</p>
                    <p className="text-[10px] text-slate-400">
                      {quota?.isUnlimited || isPrivileged ? `${user?.role || 'OWNER'} · Unlimited` : 'Standard · Free Tier'}
                    </p>
                  </div>
                </div>
                {isPrivileged && onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('quotas')}
                    className="text-[10px] px-2 py-0.5 rounded-md bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600/30"
                  >
                    Kelola
                  </button>
                )}
              </div>

              {quota && (
                quota.isUnlimited ? (
                  <div className="flex items-center justify-between text-[11px] text-emerald-400 pt-0.5">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <InfinityIcon className="w-3.5 h-3.5" />
                      Bebas Batas Token
                    </span>
                    <span className="text-slate-500">{formatCompactNum(quota.usedTokens)} dipakai</span>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">
                        {formatCompactNum(quota.usedTokens)} / {formatCompactNum(quota.dailyTokenLimit)} tok
                      </span>
                      <span className="text-slate-500">{quota.percentUsed}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          quota.percentUsed >= 90 ? 'bg-rose-500' : quota.percentUsed >= 65 ? 'bg-amber-400' : 'bg-indigo-500'
                        }`}
                        style={{ width: `${quota.percentUsed}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>{quota.usedMessages}/{quota.dailyMessageLimit} pesan</span>
                      <span>Reset {formatCountdown(quota.secondsUntilReset)}</span>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* ===================================================================== */}
      {/* MAIN CHAT WORKSPACE */}
      {/* ===================================================================== */}
      <section className="flex-1 flex flex-col min-w-0 bg-slate-950 relative">
        {/* Top Sub-Header inside Chat Workspace */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-900 bg-slate-950/80 backdrop-blur">
          <div className="flex items-center gap-2.5 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                title="Buka Sidebar Room"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title="Daftar Room"
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>

            <h1 className="text-sm font-semibold text-slate-200 truncate">
              {activeRoom ? activeRoom.title : 'Percakapan Baru'}
            </h1>
            {activeRoom && (
              <span className="hidden sm:inline-block text-[11px] px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-400">
                {formatCompactNum(activeRoom.total_tokens_used)} tok
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWorkspaceDrawer((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors ${
                showWorkspaceDrawer
                  ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-300'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
              }`}
              title="Lihat File Dataset, Grafik & Model AI di Workspace"
            >
              <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Workspace</span>
              {workspaceFiles.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold">
                  {workspaceFiles.length}
                </span>
              )}
            </button>

            {quota && (
              <button
                type="button"
                onClick={() => isPrivileged && onNavigate?.('quotas')}
                className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  quota.isUnlimited
                    ? 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30'
                    : isQuotaBlocked
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : 'bg-slate-900 text-slate-300 border-slate-800'
                }`}
              >
                {quota.isUnlimited ? (
                  <>
                    <InfinityIcon className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{quota.role} · Unlimited</span>
                  </>
                ) : (
                  <span>
                    Sisa: {Number(quota.remainingTokens || 0).toLocaleString('id-ID')} tok
                  </span>
                )}
              </button>
            )}

            {activeRoom && messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportRoomMarkdown}
                title="Ekspor percakapan ke Markdown (.md)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export .md</span>
              </button>
            )}
          </div>
        </div>

        {/* Error / Quota Alert */}
        {errorBanner && (
          <div className="mx-4 mt-3 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
            <button type="button" onClick={() => setErrorBanner(null)} className="text-rose-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Collapsible Workspace Files Panel */}
        {showWorkspaceDrawer && (
          <div className="mx-4 mt-3 p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-white flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-indigo-400" />
                <span>File Workspace ({workspaceFiles.length})</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-600/30"
                >
                  + Upload Dataset
                </button>
                <button
                  type="button"
                  onClick={() => setShowWorkspaceDrawer(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {workspaceFiles.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada dataset, grafik, atau model AI di room ini. Upload dataset atau minta Jarvis mengunduhnya dari internet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto">
                {workspaceFiles.map((wf) => (
                  <div
                    key={wf.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-200 truncate">{wf.filename}</div>
                      <div className="text-[10px] text-slate-500">
                        {wf.category} · {Math.max(1, Math.round((wf.size_bytes || 0) / 1024))} KB · {wf.storage_provider}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadWorkspaceFile(wf.id, wf.filename)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                        title="Unduh"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteWorkspaceFile(wf.id)}
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                        title="Hapus"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Chat Body: Empty Hero State OR Active Messages */}
        {!activeRoomId && messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center px-4 py-8 overflow-y-auto">
            <div className="w-full max-w-2xl space-y-6">
              {/* Quota Tier Pill */}
              <div className="flex justify-center">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs text-slate-300">
                  <span className="w-2 h-2 rounded-full bg-indigo-400" />
                  <span>
                    {quota?.isUnlimited || isPrivileged
                      ? `${user?.role || 'OWNER'} · Akses AI Tanpa Batas`
                      : `Paket Free · Kuota ${Number(quota?.remainingTokens ?? 20000).toLocaleString('id-ID')} token hari ini`}
                  </span>
                </div>
              </div>

              {/* Greeting Title */}
              <div className="flex items-center justify-center gap-3 text-center">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                  <Sparkles className="w-5 h-5 text-white" />
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  {getWibGreeting()}, {displayName}
                </h2>
              </div>

              {/* Centered Composer */}
              {renderComposer(true)}

              {/* Quick Suggestion Chips */}
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {QUICK_CHIPS.map((chip) => {
                  const Icon = chip.icon;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        if (chip.prompt.endsWith(': ')) {
                          setInputText(chip.prompt);
                          textareaRef.current?.focus();
                        } else {
                          handleSendMessage(chip.prompt);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-300 hover:text-white transition-all"
                    >
                      <Icon className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{chip.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Active Messages Thread */}
            <div className="flex-1 overflow-y-auto px-4 py-6">
              <div className="max-w-3xl mx-auto space-y-6">
                {loadingMessages ? (
                  <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
                    Memuat riwayat percakapan...
                  </div>
                ) : (
                  messages.map((m) => (
                    <div key={m.id} className="space-y-4">
                      {/* User Bubble */}
                      <div className="flex justify-end">
                        <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-tr-sm bg-indigo-600/20 border border-indigo-500/30 px-4 py-3 text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                          {m.user_message}
                        </div>
                      </div>

                      {/* Jarvis Reply */}
                      {m.pending ? (
                        <div className="flex items-start gap-3">
                          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shrink-0">
                            <Bot className="w-4 h-4 text-white animate-pulse" />
                          </div>
                          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl px-4 py-3 text-xs text-slate-400 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping" />
                            <span>Jarvis sedang berpikir & memeriksa data...</span>
                          </div>
                        </div>
                      ) : (
                        m.ai_reply && (
                          <div className="flex items-start gap-3 group">
                            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shrink-0 mt-0.5 shadow-md shadow-indigo-500/20">
                              <Bot className="w-4 h-4 text-white" />
                            </div>
                            <div className="flex-1 min-w-0 space-y-2">
                              {Array.isArray(m.metadata?.toolTrace) && m.metadata.toolTrace.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {m.metadata.toolTrace.map((tr, idx) => (
                                    <span
                                      key={`${tr.name}-${idx}`}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                                        tr.success
                                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                          : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                      }`}
                                    >
                                      <Wrench className="w-3 h-3" />
                                      <span>{tr.name}</span>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                m.tool_name && (
                                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                                    <Wrench className="w-3 h-3" />
                                    <span>Aksi dieksekusi: {m.tool_name}</span>
                                  </div>
                                )
                              )}

                              <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl rounded-tl-sm px-4 py-3">
                                <MarkdownRenderer content={m.ai_reply} />
                              </div>

                              {Array.isArray(m.metadata?.artifacts) && m.metadata.artifacts.length > 0 && (
                                <div className="space-y-2.5 pt-1">
                                  {m.metadata.artifacts
                                    .filter((art) => art.file_id && (art.category === 'chart' || String(art.filename || '').toLowerCase().endsWith('.png')))
                                    .map((art) => (
                                      <WorkspaceChartPreview
                                        key={`chart-${art.file_id}`}
                                        fileId={art.file_id}
                                        filename={art.filename}
                                        onDownload={handleDownloadWorkspaceFile}
                                      />
                                    ))}
                                  <div className="flex flex-wrap gap-2">
                                    {m.metadata.artifacts
                                      .filter((art) => art.file_id && art.category !== 'chart' && !String(art.filename || '').toLowerCase().endsWith('.png'))
                                      .map((art) => (
                                        <button
                                          key={`file-${art.file_id}`}
                                          type="button"
                                          onClick={() => handleDownloadWorkspaceFile(art.file_id, art.filename)}
                                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 transition-colors"
                                        >
                                          <Download className="w-3.5 h-3.5 text-indigo-400" />
                                          <span className="font-mono">{art.filename}</span>
                                          <span className="text-[10px] text-slate-400">
                                            ({art.category}, {Math.max(1, Math.round((art.size_bytes || 0) / 1024))} KB)
                                          </span>
                                        </button>
                                      ))}
                                  </div>
                                </div>
                              )}

                              <div className="flex items-center gap-3 px-1 text-[11px] text-slate-500 opacity-80 group-hover:opacity-100 transition-opacity">
                                <span>
                                  {new Date(m.created_at).toLocaleTimeString('id-ID', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                                {m.total_tokens > 0 && <span>· {m.total_tokens} tok</span>}
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(m.id, m.ai_reply)}
                                  className="inline-flex items-center gap-1 hover:text-indigo-300 transition-colors"
                                >
                                  {copiedMsgId === m.id ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-400" />
                                      <span className="text-emerald-400">Disalin</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      <span>Salin</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSendMessage(m.user_message)}
                                  disabled={sending || isQuotaBlocked}
                                  className="inline-flex items-center gap-1 hover:text-indigo-300 transition-colors disabled:opacity-40"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Ulangi</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* Bottom Fixed Composer */}
            <div className="px-4 pb-4 pt-2 border-t border-slate-900 bg-slate-950/90 backdrop-blur">
              {isQuotaBlocked && (
                <div className="max-w-3xl mx-auto mb-2 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center justify-between">
                  <span>
                    Batas kuota harian ({quota?.dailyTokenLimit?.toLocaleString('id-ID')} token) telah tercapai.
                  </span>
                  <span className="font-mono">Reset dalam {formatCountdown(quota?.secondsUntilReset)}</span>
                </div>
              )}
              {renderComposer(false)}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
