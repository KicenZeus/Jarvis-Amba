/**
 * Direct Gemini AI Service with Native Function Calling / Tools
 * Memastikan Jarvis tetap cerdas membalas chat DAN terintegrasi penuh ke database Supabase
 * meskipun n8n mati.
 *
 * Fitur Lengkap Terintegrasi Database:
 * 1. Keuangan / Pengeluaran & Pemasukan (financial_transactions)
 * 2. Pengingat / Alarm (reminders)
 * 3. Jadwal & Agenda Acara (schedules)
 * 4. Tugas & To-Do List (tasks)
 * 5. Memori & Fakta Pengguna (memories)
 * 6. Profil & Panggilan Callsign (users.callsign)
 * 7. Catatan Pribadi (notes)
 */

const db = require('./db');
const { normalizePriority, getPriorityBadge } = require('./scheduleService');
const {
    resolveUserPersonality,
    buildPersonalitySystemInstruction,
} = require('./personalityService');
const storageService = require('./storageService');
const {
    DATA_AGENT_TOOLS_DECLARATIONS,
    AGENT_TOOL_NAMES,
    executeAgentTool,
} = require('./agentToolEngine');

/**
 * Parsing waktu fleksibel (ISO string, HH:mm, atau relatif) ke objek Date (Akurat WIB UTC+7)
 */
function parseDateTimeWIB(timeStr) {
    if (!timeStr) return null;
    const str = String(timeStr).trim();

    // 1. Format ISO lengkap dengan offset timezone (+07:00 atau Z)
    if (/T.*(\+|-|Z)/i.test(str)) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d;
    }

    // 2. Format ISO / date time tanpa timezone (contoh: 2026-11-06T17:00:00 atau 2026-11-06 17:00) -> asumsikan WIB (UTC+7)
    const isoNoTz = str.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (isoNoTz) {
        const Y = parseInt(isoNoTz[1], 10);
        const M = parseInt(isoNoTz[2], 10);
        const D = parseInt(isoNoTz[3], 10);
        const h = parseInt(isoNoTz[4], 10);
        const m = parseInt(isoNoTz[5], 10);
        const s = parseInt(isoNoTz[6] || '0', 10);
        return new Date(Date.UTC(Y, M - 1, D, h - 7, m, s));
    }

    // 3. Format relatif ke depan (contoh: '10 menit lagi', '2 jam lagi', '30 detik lagi', '1 hari lagi')
    const relMatch = str.match(/^(?:dalam\s+)?(\d+)\s*(menit|mnt|m|minutes?|min|jam|j|hours?|h|hari|hri|days?|d|detik|dtk|seconds?|s)(?:\s*(?:lagi|kemudian|ke\s*depan))?$/i);
    if (relMatch) {
        const val = parseInt(relMatch[1], 10);
        const unit = relMatch[2].toLowerCase();
        let ms = 0;
        if (/^(menit|mnt|m|minutes?|min)$/.test(unit)) ms = val * 60 * 1000;
        else if (/^(jam|j|hours?|h)$/.test(unit)) ms = val * 60 * 60 * 1000;
        else if (/^(hari|hri|days?|d)$/.test(unit)) ms = val * 24 * 60 * 60 * 1000;
        else if (/^(detik|dtk|seconds?|s)$/.test(unit)) ms = val * 1000;
        return new Date(Date.now() + ms);
    }

    // 4. Kata 'besok' atau 'lusa' dengan jam (contoh: 'besok jam 08:00', 'besok 08.00', 'lusa pukul 14:00')
    const dayRelMatch = str.match(/^(besok|lusa)(?:\s+(?:jam|pukul)?)?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/i);
    if (dayRelMatch) {
        const dayOffset = dayRelMatch[1].toLowerCase() === 'lusa' ? 2 : 1;
        const h = parseInt(dayRelMatch[2], 10);
        const m = parseInt(dayRelMatch[3], 10);
        const s = parseInt(dayRelMatch[4] || '0', 10);

        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jakarta',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour12: false,
        }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});

        const Y = parseInt(parts.year, 10);
        const M = parseInt(parts.month, 10);
        const D = parseInt(parts.day, 10);
        return new Date(Date.UTC(Y, M - 1, D + dayOffset, h - 7, m, s));
    }

    // 5. Format jam saja (contoh: 17:00, 17.00, jam 17:00, pukul 08.30)
    const timeMatch = str.match(/^(?:(?:jam|pukul)\s+)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/i);
    if (timeMatch) {
        const h = parseInt(timeMatch[1], 10);
        const m = parseInt(timeMatch[2], 10);
        const s = parseInt(timeMatch[3] || '0', 10);

        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jakarta',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});

        const Y = parseInt(parts.year, 10);
        const M = parseInt(parts.month, 10);
        const D = parseInt(parts.day, 10);

        let targetUtc = new Date(Date.UTC(Y, M - 1, D, h - 7, m, s));
        const nowUtc = new Date();

        // Jika jam tersebut sudah lewat lebih dari 1 menit hari ini, jadwalkan untuk besok
        if (targetUtc.getTime() <= nowUtc.getTime() - 60000) {
            targetUtc = new Date(Date.UTC(Y, M - 1, D + 1, h - 7, m, s));
        }
        return targetUtc;
    }

    const fallback = new Date(str);
    return isNaN(fallback.getTime()) ? null : fallback;
}

function formatWIBShort(dateObj) {
    if (!dateObj) return '';
    return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(dateObj)) + ' WIB';
}

function formatRupiah(amount) {
    const num = Math.round(Number(amount) || 0);
    return 'Rp ' + num.toLocaleString('id-ID');
}

const TOOLS_DECLARATIONS = [
    // --- 1. KEUANGAN (FINANCIAL TRANSACTIONS) ---
    {
        name: 'record_transaction',
        description: 'Mencatat transaksi keuangan (pengeluaran atau pemasukan) pengguna ke database. Gunakan saat pengguna menyebutkan pengeluaran (misal: "beli kopi 25rb", "bayar tagihan listrik 150rb", "pengeluaran 50000 buat makan") atau pemasukan (misal: "dapat gaji 5jt", "terima transfer 200rb").',
        parameters: {
            type: 'OBJECT',
            properties: {
                kind: {
                    type: 'STRING',
                    enum: ['expense', 'income'],
                    description: 'Jenis transaksi: "expense" untuk pengeluaran/belanja/bayar, "income" untuk pemasukan/gaji/transfer masuk.',
                },
                amount: {
                    type: 'NUMBER',
                    description: 'Nominal uang dalam angka murni rupiah (contoh: 25000, 50000, 1500000). Konversikan "rb" -> 000, "jt" -> 000000.',
                },
                description: {
                    type: 'STRING',
                    description: 'Keterangan barang/keperluan transaksi (contoh: "Makan siang bakso", "Beli bensin Pertamax", "Gaji bulanan").',
                },
                category: {
                    type: 'STRING',
                    enum: ['makanan', 'transportasi', 'belanja', 'hiburan', 'tagihan', 'kesehatan', 'pendidikan', 'pendapatan', 'gaji', 'transfer', 'lainnya'],
                    description: 'Kategori transaksi (default: "makanan" jika makanan/minuman, "transportasi" jika bensin/ojek, "tagihan" jika listrik/pulsa, dll.)',
                },
                payment_method: {
                    type: 'STRING',
                    description: 'Metode pembayaran jika disebutkan (contoh: "Cash", "BCA", "Mandiri", "BRI", "GoPay", "OVO", "ShopeePay"). Default: "Cash".',
                },
                occurred_at: {
                    type: 'STRING',
                    description: 'Waktu transaksi jika disebutkan secara khusus (format ISO 8601 atau jam). Kosongkan jika transaksi terjadi hari ini/sekarang.',
                },
            },
            required: ['kind', 'amount', 'description'],
        },
    },
    {
        name: 'get_finances',
        description: 'Melihat rangkuman dan riwayat transaksi keuangan (pengeluaran dan/atau pemasukan) pengguna dari database. Gunakan saat pengguna bertanya pengeluarannya ("berapa pengeluaran gw hari ini?", "cek pengeluaran", "rekap keuangan minggu ini", "ada transaksi apa aja?", "tampilkan pengeluaran terbesar").',
        parameters: {
            type: 'OBJECT',
            properties: {
                period: {
                    type: 'STRING',
                    enum: ['today', 'yesterday', 'this_week', 'this_month', 'all'],
                    description: 'Periode waktu yang ingin dicek: "today" (hari ini), "yesterday" (kemarin), "this_week" (minggu ini), "this_month" (bulan ini), atau "all" (semua). Default: "today".',
                },
                kind: {
                    type: 'STRING',
                    enum: ['all', 'expense', 'income'],
                    description: 'Jenis transaksi yang ingin dicek: "all" (semua), "expense" (hanya pengeluaran), "income" (hanya pemasukan). Default: "all".',
                },
                category: {
                    type: 'STRING',
                    description: 'Filter kategori tertentu jika diminta pengguna (contoh: "makanan", "transportasi", "belanja", "gaji").',
                },
                order_by: {
                    type: 'STRING',
                    enum: ['recent', 'largest'],
                    description: 'Urutan hasil transaksi: "recent" (paling baru) atau "largest" (nominal transaksi terbesar). Default: "recent".',
                },
                limit: {
                    type: 'INTEGER',
                    description: 'Jumlah maksimal daftar transaksi terbaru yang ditampilkan (default: 10)',
                },
            },
        },
    },
    {
        name: 'delete_transaction',
        description: 'Menghapus atau membatalkan catatan transaksi keuangan pengguna yang salah catat.',
        parameters: {
            type: 'OBJECT',
            properties: {
                transaction_id: { type: 'INTEGER', description: 'ID transaksi jika diketahui pengguna' },
                query: { type: 'STRING', description: 'Kata kunci keterangan transaksi yang ingin dihapus (contoh: "bakso", "kopi")' },
            },
        },
    },

    // --- 2. PENGINGAT (REMINDERS) ---
    {
        name: 'create_reminder',
        description: 'Membuat alarm pengingat waktu tertentu (reminder) yang akan mencolek/mengirim chat ke user pada jam tersebut. Gunakan HANYA saat pengguna meminta diingatkan pada waktu tertentu.',
        parameters: {
            type: 'OBJECT',
            properties: {
                title: {
                    type: 'STRING',
                    description: 'Kalimat pengingat yang lengkap, hangat, dan natural sesuai gaya sapaan user (contoh: "Bos, udah jam 17:00 nih waktunya beli kopi! ☕")',
                },
                remind_at: {
                    type: 'STRING',
                    description: 'Waktu pengingat dalam format ISO 8601 dengan offset timezone +07:00 (contoh: "2026-11-06T17:00:00+07:00" atau jam "17:00")',
                },
                priority: {
                    type: 'STRING',
                    enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
                    description: 'Tingkat kepentingan pengingat (default: MEDIUM)',
                },
                delivery_mode: {
                    type: 'STRING',
                    enum: ['CHAT', 'ALARM', 'CHAT_AND_ALARM'],
                    description: 'Mode pengiriman: CHAT (pesan teks), ALARM (dering alarm fisik HP via Android AlarmClock), CHAT_AND_ALARM (keduanya). Default: CHAT.',
                },
                target_channels: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Kanal spesifik pengiriman (opsional, contoh: ["WHATSAPP", "ANDROID", "DISCORD"]).',
                },
            },
            required: ['title', 'remind_at'],
        },
    },
    {
        name: 'get_reminders',
        description: 'Melihat daftar pengingat / alarm aktif milik pengguna yang belum dikirim (pending). Gunakan saat pengguna bertanya apa saja pengingatnya, ada alarm apa, dll.',
        parameters: {
            type: 'OBJECT',
            properties: {
                limit: { type: 'INTEGER', description: 'Jumlah maksimal pengingat (default: 10)' },
            },
        },
    },
    {
        name: 'delete_reminder',
        description: 'Menghapus atau membatalkan pengingat / alarm pengguna. Gunakan saat pengguna meminta membatalkan atau menghapus pengingat tertentu.',
        parameters: {
            type: 'OBJECT',
            properties: {
                reminder_id: { type: 'INTEGER', description: 'ID pengingat (jika diketahui pengguna)' },
                query: { type: 'STRING', description: 'Kata kunci judul pengingat yang ingin dibatalkan (contoh: "kopi", "makan")' },
            },
        },
    },

    // --- 3. JADWAL & AGENDA (SCHEDULES) ---
    {
        name: 'create_schedule',
        description: 'Mencatat jadwal/agenda/acara kegiatan terikat waktu (seperti rapat, apel pagi, kuliah, pertemuan). Berbeda dengan tugas (task) atau pengingat (reminder).',
        parameters: {
            type: 'OBJECT',
            properties: {
                title: { type: 'STRING', description: 'Nama acara / agenda kegiatan' },
                start_time: { type: 'STRING', description: 'Waktu mulai dalam format ISO 8601 (+07:00) atau jam "09:00"' },
                end_time: { type: 'STRING', description: 'Waktu selesai (opsional) dalam format ISO 8601 (+07:00)' },
                location: { type: 'STRING', description: 'Lokasi acara (opsional)' },
                priority: { type: 'STRING', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
            },
            required: ['title', 'start_time'],
        },
    },
    {
        name: 'get_schedules',
        description: 'Melihat daftar jadwal atau agenda kegiatan pengguna. Gunakan saat pengguna bertanya apa agenda hari ini, jadwal besok, jadwal rapat, dll.',
        parameters: {
            type: 'OBJECT',
            properties: {
                limit: { type: 'INTEGER', description: 'Jumlah maksimal jadwal (default: 10)' },
            },
        },
    },
    {
        name: 'cancel_schedule',
        description: 'Membatalkan atau menghapus jadwal agenda kegiatan dari database.',
        parameters: {
            type: 'OBJECT',
            properties: {
                schedule_id: { type: 'INTEGER', description: 'ID jadwal jika diketahui' },
                query: { type: 'STRING', description: 'Kata kunci nama agenda kegiatan yang ingin dibatalkan' },
            },
        },
    },

    // --- 4. TUGAS & TO-DO (TASKS) ---
    {
        name: 'create_task',
        description: 'Mencatat tugas atau to-do list pekerjaan yang harus diselesaikan (checklist pekerjaan). Berbeda dengan jadwal (acara) atau pengingat (alarm).',
        parameters: {
            type: 'OBJECT',
            properties: {
                title: { type: 'STRING', description: 'Nama tugas / hal yang harus dikerjakan' },
                description: { type: 'STRING', description: 'Rincian tugas (opsional)' },
                due_at: { type: 'STRING', description: 'Tenggat waktu pengerjaan (opsional) dalam format ISO 8601 (+07:00)' },
                priority: { type: 'STRING', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
            },
            required: ['title'],
        },
    },
    {
        name: 'get_tasks',
        description: 'Melihat daftar tugas atau to-do list pekerjaan pengguna yang belum selesai. Gunakan saat pengguna bertanya daftar tugas, apa kerjaan saya, checklist to-do, dll.',
        parameters: {
            type: 'OBJECT',
            properties: {
                limit: { type: 'INTEGER', description: 'Jumlah maksimal tugas (default: 15)' },
            },
        },
    },
    {
        name: 'complete_task',
        description: 'Menandai satu atau semua tugas / to-do list sebagai selesai (completed). Gunakan saat pengguna memberitahu bahwa tugas tertentu atau semua tugas sudah beres/selesai.',
        parameters: {
            type: 'OBJECT',
            properties: {
                task_id: { type: 'INTEGER', description: 'ID tugas (jika diketahui pengguna)' },
                task_ids: {
                    type: 'ARRAY',
                    items: { type: 'INTEGER' },
                    description: 'Daftar beberapa ID tugas yang ingin ditandai selesai sekaligus',
                },
                query: { type: 'STRING', description: 'Kata kunci nama tugas yang telah diselesaikan' },
                all: { type: 'BOOLEAN', description: 'Set true jika pengguna meminta menyelesaikan/menandai selesai SEMUA tugas aktif' },
            },
        },
    },
    {
        name: 'delete_task',
        description: 'Menghapus satu atau semua to-do list / tugas dari database. Gunakan saat pengguna ingin membatalkan atau menghapus tugas (termasuk "hapus semua tugas").',
        parameters: {
            type: 'OBJECT',
            properties: {
                task_id: { type: 'INTEGER', description: 'ID tugas jika diketahui' },
                task_ids: {
                    type: 'ARRAY',
                    items: { type: 'INTEGER' },
                    description: 'Daftar beberapa ID tugas yang ingin dihapus sekaligus',
                },
                query: { type: 'STRING', description: 'Kata kunci judul tugas yang ingin dihapus' },
                all: { type: 'BOOLEAN', description: 'Set true jika pengguna meminta menghapus SEMUA tugas (misal: "hapus semua tugas", "hapus dua-duanya", "bersihkan todo")' },
            },
        },
    },

    // --- 5. MEMORI & FAKTA PENGGUNA (MEMORIES) ---
    {
        name: 'save_memory',
        description: 'Menyimpan fakta, preferensi, pantangan, atau informasi penting tentang pengguna ke dalam database memori permanen. Gunakan saat pengguna meminta mengingat sesuatu (contoh: "ingat ya amba kalau gue alergi udang", "ukuran sepatu gw 42", "pacar gw namanya Salsa", "gw suka kopi tubruk").',
        parameters: {
            type: 'OBJECT',
            properties: {
                key: {
                    type: 'STRING',
                    description: 'Kata kunci/topik informasi (contoh: "alergi", "ukuran_sepatu", "nama_pacar", "kopi_favorit", "hobi"). Huruf kecil tanpa spasi (gunakan underscore).',
                },
                value: {
                    type: 'STRING',
                    description: 'Fakta atau isi informasi lengkap yang perlu diingat (contoh: "Alergi makanan laut terutama udang").',
                },
                type: {
                    type: 'STRING',
                    enum: ['PREFERENCE', 'PROFILE', 'HABIT', 'PROJECT', 'OTHER'],
                    description: 'Kategori memori (default: PREFERENCE)',
                },
            },
            required: ['key', 'value'],
        },
    },
    {
        name: 'get_memories',
        description: 'Melihat seluruh daftar ingatan / memori yang tersimpan tentang pengguna. Gunakan saat pengguna bertanya apa saja yang kamu ingat tentang dirinya ("apa yang kamu ingat tentang gue?", "ingatan apa aja yang lu tahu?", "apa fakta tentang gw?").',
        parameters: {
            type: 'OBJECT',
            properties: {
                limit: { type: 'INTEGER', description: 'Jumlah maksimal ingatan yang ditampilkan (default: 15)' },
            },
        },
    },
    {
        name: 'forget_memory',
        description: 'Menghapus atau melupakan ingatan tertentu dari database memori pengguna. Gunakan saat pengguna meminta melupakan suatu fakta ("lupakan kalau gw suka bakso", "hapus ingatan tentang X").',
        parameters: {
            type: 'OBJECT',
            properties: {
                query: { type: 'STRING', description: 'Kata kunci memori yang ingin dilupakan (contoh: "alergi", "kopi")' },
            },
            required: ['query'],
        },
    },

    // --- 6. PANGGILAN / CALLSIGN (USERS) ---
    {
        name: 'set_user_callsign',
        description: 'Mengubah nama panggilan khusus (callsign) pengguna di database profil. Gunakan saat pengguna meminta dipanggil dengan nama tertentu (contoh: "panggil gw Bos", "panggil saya Komandan", "ganti panggilan jadi Kicen", "panggil aku Mas").',
        parameters: {
            type: 'OBJECT',
            properties: {
                callsign: {
                    type: 'STRING',
                    description: 'Nama panggilan baru yang diinginkan pengguna (contoh: "Bos", "Komandan", "Kapten", "Kicen").',
                },
            },
            required: ['callsign'],
        },
    },

    // --- 7. CATATAN PRIBADI (NOTES) ---
    {
        name: 'record_note',
        description: 'Menyimpan catatan penting, ide, tulisan, atau rangkuman pengguna ke dalam tabel notes database. Gunakan saat pengguna meminta mencatat ide atau hal panjang (contoh: "catat ini ya...", "bikin catatan: daftar belanja mingguan...", "catat ide bisnis...").',
        parameters: {
            type: 'OBJECT',
            properties: {
                title: { type: 'STRING', description: 'Judul catatan' },
                content: { type: 'STRING', description: 'Isi lengkap catatan' },
                category: { type: 'STRING', description: 'Kategori catatan (default: "general")' },
            },
            required: ['title', 'content'],
        },
    },
    {
        name: 'get_notes',
        description: 'Melihat daftar catatan pribadi pengguna dari database. Gunakan saat pengguna bertanya atau mencari catatannya ("lihat catatan gw", "apa aja catatan gw", "ada catatan apa tentang bisnis?").',
        parameters: {
            type: 'OBJECT',
            properties: {
                query: { type: 'STRING', description: 'Kata kunci pencarian judul atau isi catatan (opsional)' },
                limit: { type: 'INTEGER', description: 'Jumlah maksimal catatan (default: 10)' },
            },
        },
    },
    {
        name: 'delete_note',
        description: 'Menghapus catatan tertentu milik pengguna dari database.',
        parameters: {
            type: 'OBJECT',
            properties: {
                note_id: { type: 'INTEGER', description: 'ID catatan jika diketahui' },
                query: { type: 'STRING', description: 'Kata kunci judul catatan yang ingin dihapus' },
            },
        },
    },
];

function extractUsageMetadata(apiData, fallbackInputText = '', fallbackOutputText = '') {
    const meta = apiData?.usageMetadata || {};
    const promptTokens = Number.isFinite(meta.promptTokenCount)
        ? meta.promptTokenCount
        : Math.max(1, Math.ceil(String(fallbackInputText || '').length / 4));
    const completionTokens = Number.isFinite(meta.candidatesTokenCount)
        ? meta.candidatesTokenCount
        : Math.max(1, Math.ceil(String(fallbackOutputText || '').length / 4));
    const totalTokens = Number.isFinite(meta.totalTokenCount)
        ? meta.totalTokenCount
        : (promptTokens + completionTokens);
    return { promptTokens, completionTokens, totalTokens };
}

function resolveMaxOutputTokens(depth = 'NORMAL') {
    const d = String(depth || 'NORMAL').toUpperCase();
    if (d === 'SHORT' || d === 'RINGKAS') return 450;
    if (d === 'DETAILED' || d === 'DETAIL') return 2048;
    return 1024;
}

/**
 * Menghasilkan balasan Direct Gemini AI beserta metadata token & tool execution
 */
async function generateDirectGeminiReplyWithMeta({
    userMessage,
    userId = null,
    roomId = null,
    channelId = null,
    channelType = null,
    userName = 'Kawan',
    callsign = null,
    userRole = 'USER',
    memories = [],
    history = [],
    wantsVoice = false,
    personality = null,
    responseDepth = 'NORMAL',
    enableTools = true,
}) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY tidak dikonfigurasi di environment variable.');
    }

    const effectiveUserId = userId || '713137141072396370';
    const phoneTarget = channelId ? String(channelId).replace(/^wa_/, '') : effectiveUserId;

    // Normalisasi / deteksi channel_type jika tidak diberikan eksplisit
    let effectiveChannelType = channelType;
    if (!effectiveChannelType) {
        if (channelId && String(channelId).startsWith('wa_')) {
            effectiveChannelType = 'WHATSAPP';
        } else if (channelId && String(channelId).startsWith('web_')) {
            effectiveChannelType = 'WEB';
        } else if (channelId && (String(channelId).startsWith('android_') || String(channelId).startsWith('mobile_'))) {
            effectiveChannelType = 'ANDROID';
        } else if (channelId) {
            effectiveChannelType = 'DISCORD';
        } else {
            effectiveChannelType = 'GLOBAL';
        }
    }

    // Resolusi preferensi kepribadian (Channel Override > Global > Defaults)
    let resolvedPersonality = personality;
    if (!resolvedPersonality) {
        try {
            resolvedPersonality = await resolveUserPersonality(effectiveUserId, effectiveChannelType);
        } catch (_) {
            resolvedPersonality = {
                response_style: 'CASUAL',
                response_length: 'NORMAL',
                tone: 'Tenang',
                humor_level: 'BALANCED',
                language: 'id-ID',
                channel_type: effectiveChannelType,
            };
        }
    }

    // Auto-fetch callsign & active memories dari Supabase jika belum terisi
    if (userId) {
        try {
            if (!callsign && resolvedPersonality?.callsign) {
                callsign = resolvedPersonality.callsign;
            } else if (!callsign) {
                const uRes = await db.query(
                    'SELECT callsign, display_name FROM users WHERE id = $1 OR discord_user_id = $1 LIMIT 1',
                    [effectiveUserId]
                );
                if (uRes.rows[0]?.callsign) {
                    callsign = uRes.rows[0].callsign;
                }
            }

            if (!memories || memories.length === 0) {
                const mRes = await db.query(
                    `SELECT type, key, value 
                     FROM memories 
                     WHERE (user_id = $1 OR user_id = $2) AND status = 'ACTIVE' 
                     ORDER BY importance DESC, updated_at DESC LIMIT 8;`,
                    [effectiveUserId, phoneTarget]
                );
                memories = mRes.rows;
            }
        } catch (_) {}
    }

    if (callsign) {
        resolvedPersonality.callsign = callsign;
    }
    const personalityBlock = buildPersonalitySystemInstruction(resolvedPersonality);

    const preferredGreeting = callsign || userName;
    let memoryBlock = '';
    if (Array.isArray(memories) && memories.length > 0) {
        memoryBlock = '\n\n[Ingatan/Memori Kamu tentang Pengguna Ini]:\n' +
            memories.map((m, i) => `${i + 1}. [${m.type || m.category || 'INFO'}] ${m.key ? `${m.key}: ` : ''}${m.value || m.fact || m.content}`).join('\n');
    }

    let workspaceBlock = '';
    if (roomId || effectiveUserId) {
        try {
            const wsFiles = await storageService.listWorkspaceFiles(effectiveUserId, roomId);
            if (wsFiles.length > 0) {
                workspaceBlock = '\n\n[File Aktif di Workspace Room Ini]:\n' +
                    wsFiles.slice(0, 12).map((f) => `- ${f.filename} (${f.category}, ${Math.round((f.size_bytes || 0) / 1024)} KB)`).join('\n');
            }
        } catch (_) {}
    }

    const now = new Date();
    const nowWIBStr = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    }).format(now) + ' WIB';

    const systemInstruction = `Kamu adalah Jarvis (sering dipanggil Amba), asisten AI pribadi yang cerdas, adaptif, dan handal.
Kamu melayani pengguna bernama "${preferredGreeting}" (Role: ${userRole}).

${personalityBlock}
${memoryBlock}${workspaceBlock}

WAKTU ACUAN SAAT INI:
Sekarang adalah: ${nowWIBStr} (Asia/Jakarta, UTC+7).
Gunakan waktu acuan ini untuk menghitung jika pengguna meminta "10 menit lagi", "nanti jam 4 sore", "hari ini", "kemarin", "besok", "lusa", dsb.

ATURAN PENGGUNAAN TOOLS (FUNGSI):
1. KEUANGAN (PENGELUARAN & PEMASUKAN):
   - Jika pengguna menyebutkan pengeluaran (beli ..., bayar ..., keluar uang ...) atau pemasukan (gaji, dapat uang, terima transfer ...):
     Panggil tool \`record_transaction\`!
     - Pastikan 'amount' berupa angka murni Rupiah (contoh: 50rb -> 50000, 1.5jt -> 1500000).
     - Deteksi 'payment_method' jika disebutkan (contoh: "Cash", "BCA", "Mandiri", "BRI", "GoPay", "OVO").
     - Tentukan 'category' yang relevan (makanan, transportasi, belanja, tagihan, gaji, transfer, dll).
   - Jika pengguna BERTANYA tentang keuangan ("berapa pengeluaran hari ini?", "cek pengeluaran", "rekap keuangan minggu ini", "pengeluaran terbesar bulan ini", "berapa biaya makan"):
     Panggil tool \`get_finances\`!
     - Gunakan 'order_by: "largest"' jika pengguna menanyakan pengeluaran terbesar/tertinggi.
     - Gunakan 'category' jika menanyakan kategori tertentu (contoh: "makanan", "transportasi").
   - Jika pengguna membatalkan/menghapus transaksi:
     Panggil tool \`delete_transaction\`!

2. PENGINGAT (REMINDERS):
   - Jika pengguna meminta diingatkan pada jam tertentu:
     Panggil tool \`create_reminder\`!
     - Kolom 'title' pada pengingat AKAN DIKIRIM LANGSUNG KE CHAT USER SAAT JAMNYA TIBA!
     - Buatlah 'title' sebagai kalimat sapaan pengingat yang natural dan hangat (contoh: "${callsign || preferredGreeting}, udah jam 16:00 nih waktunya mandi! 🚿").
   - Jika pengguna bertanya daftar pengingat aktif:
     Panggil tool \`get_reminders\`!
   - Jika pengguna membatalkan/menghapus pengingat:
     Panggil tool \`delete_reminder\`!

3. JADWAL & AGENDA (SCHEDULES):
   - Jika pengguna mencatat jadwal/rapat/acara kegiatan terikat waktu:
     Panggil tool \`create_schedule\`! DILARANG memasukkannya ke tasks atau reminders.
   - Jika pengguna bertanya jadwal/agenda kegiatan:
     Panggil tool \`get_schedules\`!
   - Jika pengguna membatalkan jadwal acara:
     Panggil tool \`cancel_schedule\`!

4. TUGAS & TO-DO (TASKS):
   - Jika pengguna mencatat tugas/to-do list pekerjaan:
     Panggil tool \`create_task\`!
   - Jika pengguna bertanya daftar tugas:
     Panggil tool \`get_tasks\`!
   - Jika pengguna menyelesaikan satu atau semua tugas:
     Panggil tool \`complete_task\`! (Gunakan \`all: true\` jika user bilang "semua" / "dua-duanya" / "beres semua", atau \`task_ids\` untuk beberapa ID).
   - Jika pengguna menghapus satu atau semua tugas:
     Panggil tool \`delete_task\`! (Gunakan \`all: true\` jika user bilang "hapus semua" / "hapus dua-duanya" / "kosongkan tugas", atau \`task_ids\` untuk beberapa ID).
   - ATURAN WAJIB ANTI-HALUSINASI: DILARANG KERAS menyatakan tugas sudah selesai, terhapus, atau diperbarui jika kamu BELUM memanggil tool yang sesuai dan menerima \`success: true\`! Jika ragu konteks, lihat riwayat percakapan sebelumnya.

5. MEMORI & FAKTA PENGGUNA (MEMORIES):
   - Jika pengguna meminta mengingat sesuatu ("ingat ya kalau gue suka...", "ukuran sepatu gw 42", "pacar gw namanya Salsa"):
     Panggil tool \`save_memory\`!
   - Jika pengguna bertanya apa yang kamu ingat tentang dia ("apa yang lu ingat tentang gw?"):
     Panggil tool \`get_memories\`!
   - Jika pengguna meminta melupakan fakta tertentu:
     Panggil tool \`forget_memory\`!

6. PANGGILAN / CALLSIGN (USERS):
   - Jika pengguna meminta dipanggil dengan sebutan tertentu ("panggil gw Bos", "panggil aku Komandan"):
     Panggil tool \`set_user_callsign\`!

7. CATATAN PRIBADI (NOTES):
   - Jika pengguna meminta mencatat ide/tulisan ("catat ini ya...", "bikin catatan..."):
     Panggil tool \`record_note\`!
   - Jika pengguna melihat/mencari catatan:
     Panggil tool \`get_notes\`!
   - Jika pengguna menghapus catatan:
     Panggil tool \`delete_note\`!

8. INTERNET RESEARCH, DATASET, DATA CLEANING, EDA & MODEL AI (AGENT TOOLS):
   - Jika pengguna meminta mencari informasi/data terkini atau tautan dataset dari internet:
     Panggil tool \`web_search\` (dan jika perlu baca isi halaman URL, panggil \`fetch_webpage\`).
   - Jika pengguna meminta mengunduh dataset dari URL:
     Panggil tool \`download_dataset\`.
   - Jika pengguna mengunggah atau meminta membaca/mengedit/membersihkan dataset di workspace:
     Gunakan \`list_workspace_files\`, \`inspect_dataset\`, \`edit_workspace_file\`, dan \`clean_dataset\`. Selalu inspeksi dulu dengan \`inspect_dataset\` sebelum membersihkan atau melatih model agar nama kolom akurat!
   - Jika pengguna meminta EDA, statistik deskriptif/uji hipotesis lanjut (t-test, ANOVA, Chi-Square, korelasi, Shapiro-Wilk, OLS, VIF), atau grafik visualisasi:
     Panggil \`run_eda_and_stats\` dan \`generate_chart\` (bisa berantai dalam beberapa langkah).
   - Jika pengguna meminta membuat/melatih model Machine Learning / AI (klasifikasi, regresi, clustering) atau memprediksi data baru:
     Panggil \`train_ai_model\` (disarankan memakai dataset hasil cleaning) dan \`predict_with_model\`.
   - Jangan pernah mengeklaim hasil statistik, akurasi model, atau grafik dibuat jika tool terkait belum selesai mengembalikan \`success: true\`.

9. Jika pengguna hanya menyapa, mengobrol, bercanda, atau bertanya hal umum tanpa instruksi data:
   Jawablah secara ramah, santai, dan asyik tanpa memanggil tools.

Gaya Bahasa:
- Bahasa Indonesia santai, akrab, solutif, dan ringkas.
- ${wantsVoice ? 'Pengguna meminta suara (Voice Note). Jangan pakai formatting simbol/tabel berlebihan.' : 'Gunakan formatting markdown secukupnya.'}
`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${apiKey}`;

    // Normalisasi riwayat percakapan multi-turn agar konteks konfirmasi (mis. "hapus semua" -> "iya") terjaga
    const historyContents = [];
    if (Array.isArray(history) && history.length > 0) {
        for (const h of history) {
            if (!h) continue;
            const role = h.role === 'model' || h.role === 'assistant' ? 'model' : 'user';
            const text = typeof h.text === 'string'
                ? h.text
                : (typeof h.content === 'string' ? h.content : '');
            if (text && text.trim()) {
                historyContents.push({
                    role,
                    parts: [{ text: text.trim().substring(0, 1200) }],
                });
            }
        }
    }

    const baseContents = [
        ...historyContents,
        {
            role: 'user',
            parts: [{ text: userMessage }],
        },
    ];

    const maxOutputTokens = resolveMaxOutputTokens(responseDepth);
    const ALL_TOOLS_DECLARATIONS = [...TOOLS_DECLARATIONS, ...DATA_AGENT_TOOLS_DECLARATIONS];
    const MAX_TOOL_STEPS = 8;

    async function callGeminiWithRetry(requestBody, timeoutMs = 45000) {
        let res;
        for (let attempt = 0; attempt < 3; attempt++) {
            res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody),
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (res.status === 429 && attempt < 2) {
                console.warn(`⚠️ [Direct Gemini] Rate limited (429). Retrying attempt ${attempt + 1} after delay...`);
                await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
                continue;
            }
            break;
        }
        if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            throw new Error(errJson?.error?.message || `Gemini API returned HTTP ${res.status}`);
        }
        return res.json();
    }

    async function executePersonalTool(fnName, args) {
        let toolResponse = { success: false };
        // ==========================================
        // 1. KEUANGAN (FINANCIAL TRANSACTIONS)
        // ==========================================
        if (fnName === 'record_transaction') {
                const kind = (args.kind || 'expense').toLowerCase();
                const amount = Math.abs(parseFloat(args.amount) || 0);
                if (amount <= 0) throw new Error('Nominal transaksi harus lebih dari 0.');

                const occurredAt = args.occurred_at ? parseDateTimeWIB(args.occurred_at) : new Date();
                const paymentMethod = (args.payment_method && typeof args.payment_method === 'string') ? args.payment_method.trim() : 'Cash';
                const category = args.category || (kind === 'expense' ? 'makanan' : 'pendapatan');
                const description = args.description || (kind === 'expense' ? 'Pengeluaran' : 'Pemasukan');

                const insertRes = await db.query(
                    `INSERT INTO financial_transactions (user_id, kind, amount, currency, category, description, payment_method, source_type, occurred_at, created_at, updated_at)
                     VALUES ($1, $2, $3, 'IDR', $4, $5, $6, 'CHAT', $7, NOW(), NOW())
                     RETURNING *;`,
                    [
                        effectiveUserId,
                        kind,
                        amount,
                        category,
                        description,
                        paymentMethod,
                        occurredAt.toISOString(),
                    ]
                );

                const saved = insertRes.rows[0];
                const formattedAmt = formatRupiah(saved.amount);
                console.log(`💰 [Direct Gemini] Berhasil mencatat ${saved.kind} #${saved.id}: ${formattedAmt} ("${saved.description}" via ${saved.payment_method})`);

                toolResponse = {
                    success: true,
                    transaction_id: saved.id,
                    kind: saved.kind,
                    amount: saved.amount,
                    formatted_amount: formattedAmt,
                    category: saved.category,
                    description: saved.description,
                    payment_method: saved.payment_method || paymentMethod,
                    source_type: saved.source_type || 'CHAT',
                    occurred_at_wib: formatWIBShort(saved.occurred_at),
                };
            } else if (fnName === 'get_finances') {
                const period = args.period || 'today';
                const kindFilter = (args.kind || 'all').toLowerCase();
                const categoryFilter = (args.category && typeof args.category === 'string') ? args.category.trim().toLowerCase() : null;
                const orderByClause = args.order_by === 'largest' ? 'amount DESC, occurred_at DESC' : 'occurred_at DESC';

                let dateCondition = `TRUE`;
                let periodLabel = 'Hari Ini';
                if (period === 'today') {
                    dateCondition = `(occurred_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date`;
                    periodLabel = 'Hari Ini';
                } else if (period === 'yesterday') {
                    dateCondition = `(occurred_at AT TIME ZONE 'Asia/Jakarta')::date = ((NOW() AT TIME ZONE 'Asia/Jakarta') - INTERVAL '1 day')::date`;
                    periodLabel = 'Kemarin';
                } else if (period === 'this_week') {
                    dateCondition = `date_trunc('week', occurred_at AT TIME ZONE 'Asia/Jakarta') = date_trunc('week', NOW() AT TIME ZONE 'Asia/Jakarta')`;
                    periodLabel = 'Minggu Ini';
                } else if (period === 'this_month') {
                    dateCondition = `date_trunc('month', occurred_at AT TIME ZONE 'Asia/Jakarta') = date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta')`;
                    periodLabel = 'Bulan Ini';
                } else if (period === 'all') {
                    dateCondition = `TRUE`;
                    periodLabel = 'Semua Waktu';
                }

                let kindCondition = `TRUE`;
                if (kindFilter === 'expense') kindCondition = `LOWER(kind) = 'expense'`;
                if (kindFilter === 'income') kindCondition = `LOWER(kind) = 'income'`;

                const summaryParams = [effectiveUserId, phoneTarget];
                let summaryCategoryCond = `TRUE`;
                if (categoryFilter) {
                    summaryParams.push(categoryFilter);
                    summaryCategoryCond = `LOWER(category) = $${summaryParams.length}`;
                }

                const summaryRes = await db.query(
                    `SELECT 
                        COALESCE(SUM(CASE WHEN LOWER(kind) = 'expense' THEN amount ELSE 0 END), 0) AS total_expense,
                        COALESCE(SUM(CASE WHEN LOWER(kind) = 'income' THEN amount ELSE 0 END), 0) AS total_income,
                        COUNT(*) AS total_count
                     FROM financial_transactions
                     WHERE (user_id = $1 OR user_id = $2)
                       AND deleted_at IS NULL
                       AND ${dateCondition}
                       AND ${summaryCategoryCond};`,
                    summaryParams
                );

                const listParams = [...summaryParams];
                listParams.push(args.limit || 10);
                const limitIndex = listParams.length;

                const listRes = await db.query(
                    `SELECT id, kind, amount, category, description, payment_method, source_type, occurred_at
                     FROM financial_transactions
                     WHERE (user_id = $1 OR user_id = $2)
                       AND deleted_at IS NULL
                       AND ${dateCondition}
                       AND ${kindCondition}
                       AND ${summaryCategoryCond}
                     ORDER BY ${orderByClause}
                     LIMIT $${limitIndex};`,
                    listParams
                );

                const totalExpense = parseFloat(summaryRes.rows[0]?.total_expense || 0);
                const totalIncome = parseFloat(summaryRes.rows[0]?.total_income || 0);
                const netBalance = totalIncome - totalExpense;

                const transactions = listRes.rows.map((t) => ({
                    id: t.id,
                    kind: t.kind,
                    amount: t.amount,
                    formatted_amount: formatRupiah(t.amount),
                    category: t.category,
                    description: t.description,
                    payment_method: t.payment_method || 'Cash',
                    source_type: t.source_type || 'CHAT',
                    occurred_at_wib: formatWIBShort(t.occurred_at),
                }));

                console.log(`📊 [Direct Gemini] Keuangan [${periodLabel}]: Pengeluaran ${formatRupiah(totalExpense)}, Pemasukan ${formatRupiah(totalIncome)}`);

                toolResponse = {
                    success: true,
                    period: periodLabel,
                    category: categoryFilter,
                    order_by: args.order_by || 'recent',
                    total_expense: totalExpense,
                    formatted_expense: formatRupiah(totalExpense),
                    total_income: totalIncome,
                    formatted_income: formatRupiah(totalIncome),
                    net_balance: netBalance,
                    formatted_net_balance: formatRupiah(netBalance),
                    count: listRes.rowCount,
                    transactions,
                };
            } else if (fnName === 'delete_transaction') {
                let delRes;
                if (args.transaction_id) {
                    delRes = await db.query(
                        `UPDATE financial_transactions SET deleted_at = NOW() 
                         WHERE id = $1 AND (user_id = $2 OR user_id = $3) 
                         RETURNING id, description, amount;`,
                        [args.transaction_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    delRes = await db.query(
                        `UPDATE financial_transactions SET deleted_at = NOW() 
                         WHERE id IN (
                             SELECT id FROM financial_transactions 
                             WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND description ILIKE $3
                             ORDER BY id DESC LIMIT 1
                         )
                         RETURNING id, description, amount;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (delRes && delRes.rowCount > 0) {
                    toolResponse = { success: true, deleted_id: delRes.rows[0].id, description: delRes.rows[0].description, amount: formatRupiah(delRes.rows[0].amount) };
                } else {
                    toolResponse = { success: false, error: 'Transaksi tidak ditemukan atau sudah dihapus.' };
                }

            // ==========================================
            // 2. PENGINGAT (REMINDERS)
            // ==========================================
            } else if (fnName === 'create_reminder') {
                const targetDate = parseDateTimeWIB(args.remind_at);
                if (!targetDate) throw new Error(`Format waktu pengingat "${args.remind_at}" tidak valid.`);

                const normPrio = normalizePriority(args.priority);
                const deliveryMode = ['CHAT', 'ALARM', 'CHAT_AND_ALARM'].includes(args.delivery_mode) ? args.delivery_mode : 'CHAT';
                const targetChannels = Array.isArray(args.target_channels) && args.target_channels.length > 0 ? args.target_channels : null;

                const insertRes = await db.query(
                    `INSERT INTO reminders (user_id, channel_id, title, remind_at, priority, status, delivery_mode, target_channels, created_at)
                     VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, NOW())
                     RETURNING *;`,
                    [
                        effectiveUserId,
                        channelId || (userId ? `wa_${phoneTarget}` : 'DEFAULT'),
                        args.title,
                        targetDate.toISOString(),
                        normPrio,
                        deliveryMode,
                        targetChannels,
                    ]
                );

                const saved = insertRes.rows[0];
                const formattedTime = formatWIBShort(saved.remind_at);
                console.log(`⏰ [Direct Gemini] Berhasil membuat reminder #${saved.id}: "${saved.title}" [${saved.delivery_mode}] pada ${formattedTime}`);

                toolResponse = {
                    success: true,
                    reminder_id: saved.id,
                    title: saved.title,
                    remind_at_wib: formattedTime,
                    priority: saved.priority,
                    delivery_mode: saved.delivery_mode,
                    target_channels: saved.target_channels,
                };
            } else if (fnName === 'get_reminders') {
                const res = await db.query(
                    `SELECT id, title, priority, remind_at 
                     FROM reminders 
                     WHERE (user_id = $1 OR user_id = $2) AND status = 'pending'
                     ORDER BY remind_at ASC 
                     LIMIT $3;`,
                    [effectiveUserId, phoneTarget, args.limit || 10]
                );
                const list = res.rows.map(r => ({
                    id: r.id,
                    title: r.title,
                    remind_at_wib: formatWIBShort(r.remind_at),
                    priority: r.priority,
                }));
                toolResponse = { success: true, count: list.length, reminders: list };
            } else if (fnName === 'delete_reminder') {
                let delRes;
                if (args.reminder_id) {
                    delRes = await db.query(
                        `UPDATE reminders SET status = 'cancelled' 
                         WHERE id = $1 AND (user_id = $2 OR user_id = $3) 
                         RETURNING id, title;`,
                        [args.reminder_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    delRes = await db.query(
                        `UPDATE reminders SET status = 'cancelled' 
                         WHERE id IN (
                             SELECT id FROM reminders 
                             WHERE (user_id = $1 OR user_id = $2) AND status = 'pending' AND title ILIKE $3
                             ORDER BY id DESC LIMIT 1
                         )
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (delRes && delRes.rowCount > 0) {
                    toolResponse = { success: true, cancelled_id: delRes.rows[0].id, title: delRes.rows[0].title };
                } else {
                    toolResponse = { success: false, error: 'Pengingat yang dimaksud tidak ditemukan atau sudah tidak aktif.' };
                }

            // ==========================================
            // 3. JADWAL & AGENDA (SCHEDULES)
            // ==========================================
            } else if (fnName === 'create_schedule') {
                const startDate = parseDateTimeWIB(args.start_time);
                if (!startDate) throw new Error(`Format waktu mulai jadwal "${args.start_time}" tidak valid.`);

                const endDate = args.end_time ? parseDateTimeWIB(args.end_time) : null;
                const normPrio = normalizePriority(args.priority);

                const insertRes = await db.query(
                    `INSERT INTO schedules (user_id, title, description, start_time, end_time, location, priority, status, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, 'SCHEDULED', NOW(), NOW())
                     RETURNING *;`,
                    [
                        effectiveUserId,
                        args.title,
                        null,
                        startDate.toISOString(),
                        endDate ? endDate.toISOString() : null,
                        args.location || null,
                        normPrio,
                    ]
                );

                const saved = insertRes.rows[0];
                const formattedStart = formatWIBShort(saved.start_time);
                console.log(`📅 [Direct Gemini] Berhasil membuat jadwal #${saved.id}: "${saved.title}" pada ${formattedStart}`);

                toolResponse = {
                    success: true,
                    schedule_id: saved.id,
                    title: saved.title,
                    start_time_wib: formattedStart,
                    location: saved.location,
                    priority: saved.priority,
                };
            } else if (fnName === 'get_schedules') {
                const res = await db.query(
                    `SELECT id, title, start_time, end_time, location, priority 
                     FROM schedules 
                     WHERE (user_id = $1 OR user_id = $2) AND status != 'CANCELLED' 
                       AND start_time >= NOW() - INTERVAL '2 hours'
                     ORDER BY start_time ASC 
                     LIMIT $3;`,
                    [effectiveUserId, phoneTarget, args.limit || 10]
                );
                const list = res.rows.map(s => ({
                    id: s.id,
                    title: s.title,
                    start_time_wib: formatWIBShort(s.start_time),
                    end_time_wib: s.end_time ? formatWIBShort(s.end_time) : null,
                    location: s.location,
                    priority: s.priority,
                }));
                toolResponse = { success: true, count: list.length, schedules: list };
            } else if (fnName === 'cancel_schedule') {
                let cancelRes;
                if (args.schedule_id) {
                    cancelRes = await db.query(
                        `UPDATE schedules SET status = 'CANCELLED', deleted_at = NOW(), updated_at = NOW() 
                         WHERE id = $1 AND (user_id = $2 OR user_id = $3) 
                         RETURNING id, title;`,
                        [args.schedule_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    cancelRes = await db.query(
                        `UPDATE schedules SET status = 'CANCELLED', deleted_at = NOW(), updated_at = NOW() 
                         WHERE id IN (
                             SELECT id FROM schedules 
                             WHERE (user_id = $1 OR user_id = $2) AND status != 'CANCELLED' AND title ILIKE $3
                             ORDER BY id DESC LIMIT 1
                         )
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (cancelRes && cancelRes.rowCount > 0) {
                    toolResponse = { success: true, cancelled_id: cancelRes.rows[0].id, title: cancelRes.rows[0].title };
                } else {
                    toolResponse = { success: false, error: 'Jadwal yang dimaksud tidak ditemukan.' };
                }

            // ==========================================
            // 4. TUGAS & TO-DO (TASKS)
            // ==========================================
            } else if (fnName === 'create_task') {
                const dueDate = args.due_at ? parseDateTimeWIB(args.due_at) : null;
                const normPrio = normalizePriority(args.priority);

                const insertRes = await db.query(
                    `INSERT INTO tasks (user_id, title, description, due_at, priority, status, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5, 'pending', NOW(), NOW())
                     RETURNING *;`,
                    [
                        effectiveUserId,
                        args.title,
                        args.description || null,
                        dueDate ? dueDate.toISOString() : null,
                        normPrio,
                    ]
                );

                const saved = insertRes.rows[0];
                console.log(`📋 [Direct Gemini] Berhasil membuat task #${saved.id}: "${saved.title}"`);

                toolResponse = {
                    success: true,
                    task_id: saved.id,
                    title: saved.title,
                    due_at_wib: saved.due_at ? formatWIBShort(saved.due_at) : 'Tanpa tenggat',
                    priority: saved.priority,
                };
            } else if (fnName === 'get_tasks') {
                const res = await db.query(
                    `SELECT id, title, description, priority, status, due_at 
                     FROM tasks 
                     WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND status IN ('pending', 'in_progress')
                     ORDER BY 
                        CASE UPPER(priority) WHEN 'URGENT' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END,
                        due_at ASC NULLS LAST
                     LIMIT $3;`,
                    [effectiveUserId, phoneTarget, args.limit || 15]
                );
                const list = res.rows.map(t => ({
                    id: t.id,
                    title: t.title,
                    priority: t.priority,
                    status: t.status,
                    due_at_wib: t.due_at ? formatWIBShort(t.due_at) : null,
                }));
                toolResponse = { success: true, count: list.length, tasks: list };
            } else if (fnName === 'complete_task') {
                let compRes;
                if (args.all === true) {
                    compRes = await db.query(
                        `UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND status IN ('pending', 'in_progress')
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget]
                    );
                } else if (Array.isArray(args.task_ids) && args.task_ids.length > 0) {
                    const ids = args.task_ids.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
                    compRes = await db.query(
                        `UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id = ANY($1::int[]) AND (user_id = $2 OR user_id = $3) AND deleted_at IS NULL
                         RETURNING id, title;`,
                        [ids, effectiveUserId, phoneTarget]
                    );
                } else if (args.task_id) {
                    compRes = await db.query(
                        `UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id = $1 AND (user_id = $2 OR user_id = $3) AND deleted_at IS NULL
                         RETURNING id, title;`,
                        [args.task_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    compRes = await db.query(
                        `UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id IN (
                             SELECT id FROM tasks 
                             WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND status IN ('pending', 'in_progress') AND title ILIKE $3
                             ORDER BY id DESC LIMIT 1
                         )
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (compRes && compRes.rowCount > 0) {
                    const titles = compRes.rows.map(r => r.title);
                    toolResponse = {
                        success: true,
                        completed_count: compRes.rowCount,
                        completed_ids: compRes.rows.map(r => r.id),
                        completed_id: compRes.rows[0].id,
                        title: titles.join(', '),
                        titles,
                    };
                } else {
                    toolResponse = { success: false, error: 'Tugas yang dimaksud tidak ditemukan atau sudah selesai.' };
                }
            } else if (fnName === 'delete_task') {
                let delRes;
                if (args.all === true) {
                    delRes = await db.query(
                        `UPDATE tasks SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND status IN ('pending', 'in_progress')
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget]
                    );
                } else if (Array.isArray(args.task_ids) && args.task_ids.length > 0) {
                    const ids = args.task_ids.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
                    delRes = await db.query(
                        `UPDATE tasks SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id = ANY($1::int[]) AND (user_id = $2 OR user_id = $3) AND deleted_at IS NULL
                         RETURNING id, title;`,
                        [ids, effectiveUserId, phoneTarget]
                    );
                } else if (args.task_id) {
                    delRes = await db.query(
                        `UPDATE tasks SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id = $1 AND (user_id = $2 OR user_id = $3) AND deleted_at IS NULL
                         RETURNING id, title;`,
                        [args.task_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    delRes = await db.query(
                        `UPDATE tasks SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW(), version = COALESCE(version, 1) + 1
                         WHERE id IN (
                             SELECT id FROM tasks 
                             WHERE (user_id = $1 OR user_id = $2) AND deleted_at IS NULL AND title ILIKE $3
                             ORDER BY id DESC LIMIT 1
                         )
                         RETURNING id, title;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (delRes && delRes.rowCount > 0) {
                    const titles = delRes.rows.map(r => r.title);
                    toolResponse = {
                        success: true,
                        deleted_count: delRes.rowCount,
                        deleted_ids: delRes.rows.map(r => r.id),
                        deleted_id: delRes.rows[0].id,
                        title: titles.join(', '),
                        titles,
                    };
                } else {
                    toolResponse = { success: false, error: 'Tugas tidak ditemukan.' };
                }

            // ==========================================
            // 5. MEMORI & FAKTA PENGGUNA (MEMORIES)
            // ==========================================
            } else if (fnName === 'save_memory') {
                const memKey = String(args.key).toLowerCase().trim().replace(/\s+/g, '_');
                const memVal = String(args.value).trim();
                const memType = (args.type || 'PREFERENCE').toUpperCase();

                await db.query(
                    `INSERT INTO memories (user_id, type, key, value, importance, source, status, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, 4, 'USER_EXPLICIT', 'ACTIVE', NOW(), NOW())
                     ON CONFLICT (user_id, key) DO UPDATE SET
                        value = EXCLUDED.value,
                        type = EXCLUDED.type,
                        status = 'ACTIVE',
                        updated_at = NOW();`,
                    [effectiveUserId, memType, memKey, memVal]
                );

                console.log(`🧠 [Direct Gemini] Memori tersimpan: [${memKey}] = "${memVal}" untuk user ${effectiveUserId}`);
                toolResponse = { success: true, key: memKey, value: memVal, type: memType };
            } else if (fnName === 'get_memories') {
                const res = await db.query(
                    `SELECT type, key, value, importance, updated_at
                     FROM memories 
                     WHERE (user_id = $1 OR user_id = $2) AND status = 'ACTIVE'
                     ORDER BY importance DESC, updated_at DESC 
                     LIMIT $3;`,
                    [effectiveUserId, phoneTarget, args.limit || 15]
                );
                toolResponse = { success: true, count: res.rowCount, memories: res.rows };
            } else if (fnName === 'forget_memory') {
                const delRes = await db.query(
                    `UPDATE memories 
                     SET status = 'DELETED', updated_at = NOW() 
                     WHERE (user_id = $1 OR user_id = $2) AND (key ILIKE $3 OR value ILIKE $3) AND status = 'ACTIVE'
                     RETURNING key, value;`,
                    [effectiveUserId, phoneTarget, `%${args.query}%`]
                );
                if (delRes && delRes.rowCount > 0) {
                    toolResponse = { success: true, forgotten_key: delRes.rows[0].key };
                } else {
                    toolResponse = { success: false, error: 'Memori yang dimaksud tidak ditemukan dalam ingatan Amba.' };
                }

            // ==========================================
            // 6. PANGGILAN / CALLSIGN (USERS)
            // ==========================================
            } else if (fnName === 'set_user_callsign') {
                const newCallsign = String(args.callsign).trim();
                await db.query(
                    `UPDATE users 
                     SET callsign = $1, updated_at = NOW() 
                     WHERE id = $2 OR discord_user_id = $2;`,
                    [newCallsign, effectiveUserId]
                );
                console.log(`🏷️ [Direct Gemini] Callsign diperbarui untuk user ${effectiveUserId} -> "${newCallsign}"`);
                toolResponse = { success: true, callsign: newCallsign };

            // ==========================================
            // 7. CATATAN PRIBADI (NOTES)
            // ==========================================
            } else if (fnName === 'record_note') {
                const noteRes = await db.query(
                    `INSERT INTO notes (user_id, title, content, category, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, NOW(), NOW())
                     RETURNING *;`,
                    [effectiveUserId, args.title, args.content, args.category || 'general']
                );
                const savedNote = noteRes.rows[0];
                console.log(`📝 [Direct Gemini] Catatan #${savedNote.id} tersimpan: "${savedNote.title}"`);
                toolResponse = { success: true, note_id: savedNote.id, title: savedNote.title };
            } else if (fnName === 'get_notes') {
                let noteSql = `SELECT id, title, content, category, created_at FROM notes WHERE (user_id = $1 OR user_id = $2) `;
                const params = [effectiveUserId, phoneTarget];
                if (args.query) {
                    noteSql += `AND (title ILIKE $3 OR content ILIKE $3) `;
                    params.push(`%${args.query}%`);
                }
                noteSql += `ORDER BY id DESC LIMIT $${params.length + 1};`;
                params.push(args.limit || 10);
                const resNotes = await db.query(noteSql, params);
                toolResponse = { success: true, count: resNotes.rowCount, notes: resNotes.rows };
            } else if (fnName === 'delete_note') {
                let delNoteRes;
                if (args.note_id) {
                    delNoteRes = await db.query(
                        `DELETE FROM notes WHERE id = $1 AND (user_id = $2 OR user_id = $3) RETURNING id, title;`,
                        [args.note_id, effectiveUserId, phoneTarget]
                    );
                } else if (args.query) {
                    delNoteRes = await db.query(
                        `DELETE FROM notes WHERE id IN (
                            SELECT id FROM notes WHERE (user_id = $1 OR user_id = $2) AND title ILIKE $3 ORDER BY id DESC LIMIT 1
                         ) RETURNING id, title;`,
                        [effectiveUserId, phoneTarget, `%${args.query}%`]
                    );
                }
                if (delNoteRes && delNoteRes.rowCount > 0) {
                    toolResponse = { success: true, deleted_id: delNoteRes.rows[0].id, title: delNoteRes.rows[0].title };
                } else {
                    toolResponse = { success: false, error: 'Catatan tidak ditemukan.' };
                }
            }
        return toolResponse;
    }

    const modelName = 'gemini-flash-lite-latest';
    const conversationContents = [...baseContents];
    const totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const toolTrace = [];
    const collectedArtifacts = [];
    const seenArtifactKeys = new Set();
    let lastFnName = null;
    let lastToolResponse = null;

    // Multi-Step ReAct Loop: mendukung pemanggilan tool berantai hingga MAX_TOOL_STEPS langkah
    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
        const allowToolsThisStep = enableTools && step < MAX_TOOL_STEPS - 1;
        const reqBody = {
            system_instruction: { parts: [{ text: systemInstruction }] },
            contents: conversationContents,
            ...(allowToolsThisStep ? { tools: [{ function_declarations: ALL_TOOLS_DECLARATIONS }] } : {}),
            generationConfig: {
                temperature: 0.7,
                maxOutputTokens,
            },
        };

        const stepData = await callGeminiWithRetry(reqBody, 45000);
        const stepCand = stepData.candidates?.[0];
        const parts = stepCand?.content?.parts || [];
        const stepUsage = extractUsageMetadata(
            stepData,
            step === 0 ? systemInstruction + userMessage : 'tool_step',
            JSON.stringify(parts)
        );
        totalUsage.promptTokens += stepUsage.promptTokens;
        totalUsage.completionTokens += stepUsage.completionTokens;
        totalUsage.totalTokens += stepUsage.totalTokens;

        const fnCalls = parts.filter((p) => p && p.functionCall);
        if (fnCalls.length === 0) {
            const textReply = parts.map((p) => p.text || '').join('\n').trim();
            if (textReply) {
                return {
                    reply: textReply,
                    usage: totalUsage,
                    model: modelName,
                    toolName: lastFnName,
                    toolSuccess: lastToolResponse ? Boolean(lastToolResponse.success) : null,
                    toolData: lastToolResponse,
                    toolTrace,
                    artifacts: collectedArtifacts,
                };
            }
            break;
        }

        // Catat turn model dengan functionCall-nya
        conversationContents.push({ role: 'model', parts });
        const functionResponseParts = [];

        for (const callPart of fnCalls) {
            const call = callPart.functionCall;
            const fnName = call.name;
            const args = call.args || {};
            lastFnName = fnName;
            let toolResponse = { success: false };

            try {
                if (AGENT_TOOL_NAMES.has(fnName)) {
                    const agentRes = await executeAgentTool(fnName, args, {
                        userId: effectiveUserId,
                        roomId,
                        userRole,
                    });
                    toolResponse = agentRes.response || { success: true };
                    if (Array.isArray(agentRes.artifacts)) {
                        for (const art of agentRes.artifacts) {
                            const key = `${art.file_id || ''}:${art.filename}`;
                            if (!seenArtifactKeys.has(key)) {
                                seenArtifactKeys.add(key);
                                collectedArtifacts.push(art);
                            }
                        }
                    }
                    if (agentRes.extraUsage) {
                        totalUsage.promptTokens += agentRes.extraUsage.promptTokens || 0;
                        totalUsage.completionTokens += agentRes.extraUsage.completionTokens || 0;
                        totalUsage.totalTokens += agentRes.extraUsage.totalTokens || 0;
                    }
                } else {
                    toolResponse = await executePersonalTool(fnName, args);
                }
            } catch (toolErr) {
                console.error(`❌ [Direct Gemini] Gagal eksekusi tool ${fnName}:`, toolErr.message);
                toolResponse = { success: false, error: toolErr.message };
            }

            lastToolResponse = toolResponse;
            toolTrace.push({
                name: fnName,
                success: Boolean(toolResponse?.success),
            });

            functionResponseParts.push({
                functionResponse: {
                    name: fnName,
                    response: toolResponse,
                },
            });
        }

        conversationContents.push({
            role: 'user',
            parts: functionResponseParts,
        });
    }

    // Fallback jika loop berakhir tanpa text reply
    if (lastFnName && lastToolResponse) {
        const fnName = lastFnName;
        const toolResponse = lastToolResponse;
        let fallbackReply = '';
        // Fallback jika step 2 gagal / timeout: berikan balasan langsung berdasarkan hasil tool
        if (toolResponse.success) {
            if (fnName === 'record_transaction') {
                const icon = toolResponse.kind === 'expense' ? '💸' : '💰';
                const label = toolResponse.kind === 'expense' ? 'Pengeluaran' : 'Pemasukan';
                const via = toolResponse.payment_method ? ` via *${toolResponse.payment_method}*` : '';
                fallbackReply = `${icon} Siap ${preferredGreeting}! Catatan ${label} sebesar *${toolResponse.formatted_amount}* untuk *"${toolResponse.description}"*${via} sudah berhasil dicatat ke database.`;
            } else if (fnName === 'get_finances') {
                const catInfo = toolResponse.category ? ` (${toolResponse.category.toUpperCase()})` : '';
                let msg = `💰 *REKAP KEUANGAN [${toolResponse.period.toUpperCase()}${catInfo}]*\n`;
                msg += `• Total Pengeluaran : *${toolResponse.formatted_expense}*\n`;
                msg += `• Total Pemasukan   : *${toolResponse.formatted_income}*\n`;
                msg += `• Saldo Bersih      : *${toolResponse.formatted_net_balance}*\n\n`;
                if (!toolResponse.transactions || toolResponse.transactions.length === 0) {
                    msg += `ℹ️ Belum ada catatan transaksi pada periode ini.`;
                } else {
                    const sortLabel = toolResponse.order_by === 'largest' ? 'Terbesar' : 'Terbaru';
                    msg += `*Rincian Transaksi (${sortLabel}):*\n`;
                    toolResponse.transactions.forEach((t, i) => {
                        const ic = t.kind === 'expense' ? '🔴' : '🟢';
                        const via = t.payment_method ? ` [${t.payment_method}]` : '';
                        msg += `${i + 1}. ${ic} *${t.formatted_amount}* — ${t.description} (\`${t.category}\`${via})\n`;
                    });
                }
                fallbackReply = msg;
            } else if (fnName === 'delete_transaction') {
                fallbackReply = `🗑️ Transaksi *"${toolResponse.description}"* (${toolResponse.amount}) berhasil dihapus dari catatan keuangan, ${preferredGreeting}!`;
            } else if (fnName === 'create_reminder') {
                fallbackReply = `⏰ Siap ${preferredGreeting}! Pengingat untuk *"${toolResponse.title}"* sudah Amba pasang pada *${toolResponse.remind_at_wib}*. Nanti tepat pada jamnya Amba chat ya! 🫡`;
            } else if (fnName === 'get_reminders') {
                if (!toolResponse.reminders || toolResponse.reminders.length === 0) {
                    fallbackReply = `ℹ️ Belum ada pengingat aktif yang terjadwal untukmu saat ini, ${preferredGreeting}.`;
                } else {
                    const items = toolResponse.reminders.map((r, i) => `${i + 1}. \`${r.remind_at_wib}\` — *${r.title}*`).join('\n');
                    fallbackReply = `⏰ *Daftar Pengingat Aktif [${preferredGreeting}]:*\n\n${items}`;
                }
            } else if (fnName === 'delete_reminder') {
                fallbackReply = `🗑️ Pengingat *"${toolResponse.title}"* berhasil Amba batalkan, ${preferredGreeting}!`;
            } else if (fnName === 'create_schedule') {
                fallbackReply = `📅 Siap ${preferredGreeting}! Jadwal *"${toolResponse.title}"* sudah Amba catat untuk *${toolResponse.start_time_wib}*${toolResponse.location ? ` di ${toolResponse.location}` : ''}.`;
            } else if (fnName === 'get_schedules') {
                if (!toolResponse.schedules || toolResponse.schedules.length === 0) {
                    fallbackReply = `ℹ️ Belum ada agenda atau jadwal terdekat untukmu, ${preferredGreeting}.`;
                } else {
                    const items = toolResponse.schedules.map((s, i) => `${i + 1}. \`${s.start_time_wib}\` — *${s.title}*${s.location ? ` (@ ${s.location})` : ''}`).join('\n');
                    fallbackReply = `📅 *Daftar Jadwal & Agenda [${preferredGreeting}]:*\n\n${items}`;
                }
            } else if (fnName === 'cancel_schedule') {
                fallbackReply = `🗑️ Jadwal agenda *"${toolResponse.title}"* berhasil dibatalkan, ${preferredGreeting}!`;
            } else if (fnName === 'create_task') {
                fallbackReply = `📋 Siap ${preferredGreeting}! Tugas *"${toolResponse.title}"* sudah Amba masukkan ke to-do list kamu. Semangat! 💪`;
            } else if (fnName === 'get_tasks') {
                if (!toolResponse.tasks || toolResponse.tasks.length === 0) {
                    fallbackReply = `✨ Tidak ada tugas tertunda saat ini, ${preferredGreeting}! Santai sejenak ya ☕`;
                } else {
                    const items = toolResponse.tasks.map((t, i) => `${i + 1}. *${t.title}*${t.due_at_wib ? ` (Tenggat: \`${t.due_at_wib}\`)` : ''}`).join('\n');
                    fallbackReply = `📋 *Daftar Tugas & To-Do [${preferredGreeting}]:*\n\n${items}`;
                }
            } else if (fnName === 'complete_task') {
                fallbackReply = `✅ Mantap ${preferredGreeting}! Tugas *"${toolResponse.title}"* sudah ditandai selesai. Kerja bagus! 🎉`;
            } else if (fnName === 'delete_task') {
                fallbackReply = `🗑️ Tugas *"${toolResponse.title}"* berhasil dihapus dari to-do list, ${preferredGreeting}!`;
            } else if (fnName === 'save_memory') {
                fallbackReply = `🧠 Siap ${preferredGreeting}! Amba sudah mencatat informasi baru tentangmu di ingatan permanen: *${toolResponse.key}* = *"${toolResponse.value}"*.`;
            } else if (fnName === 'get_memories') {
                if (!toolResponse.memories || toolResponse.memories.length === 0) {
                    fallbackReply = `ℹ️ Belum ada ingatan khusus yang tersimpan tentangmu, ${preferredGreeting}. Kamu bisa kasih tahu hal baru kapan saja!`;
                } else {
                    const items = toolResponse.memories.map((m, i) => `${i + 1}. • *${m.key}*: ${m.value}`).join('\n');
                    fallbackReply = `🧠 *Hal-Hal yang Amba Ingat Tentang [${preferredGreeting}]:*\n\n${items}`;
                }
            } else if (fnName === 'forget_memory') {
                fallbackReply = `🗑️ Sudah Amba lupakan memori tentang *${toolResponse.forgotten_key}*, ${preferredGreeting}!`;
            } else if (fnName === 'set_user_callsign') {
                fallbackReply = `🫡 Siap! Mulai sekarang Amba akan memanggilmu dengan sebutan *"${toolResponse.callsign}"*. Ada yang bisa dibantu, ${toolResponse.callsign}?`;
            } else if (fnName === 'record_note') {
                fallbackReply = `📝 Siap ${preferredGreeting}! Catatan *"${toolResponse.title}"* sudah berhasil Amba simpan ke database.`;
            } else if (fnName === 'get_notes') {
                if (!toolResponse.notes || toolResponse.notes.length === 0) {
                    fallbackReply = `ℹ️ Belum ada catatan yang tersimpan, ${preferredGreeting}.`;
                } else {
                    const items = toolResponse.notes.map((n, i) => `${i + 1}. *${n.title}*\n   ${n.content.substring(0, 100)}${n.content.length > 100 ? '...' : ''}`).join('\n\n');
                    fallbackReply = `📝 *Daftar Catatan Pribadi [${preferredGreeting}]:*\n\n${items}`;
                }
            } else if (fnName === 'delete_note') {
                fallbackReply = `🗑️ Catatan *"${toolResponse.title}"* berhasil dihapus, ${preferredGreeting}!`;
            } else {
                fallbackReply = `✅ Siap ${preferredGreeting}, aksi berhasil diproses.`;
            }
        } else {
            fallbackReply = `Aduh ${preferredGreeting}, Amba mengalami sedikit kendala: ${toolResponse.error || 'Gagal memproses data'}. Boleh coba lagi ya!`;
        }

        return {
            reply: fallbackReply,
            usage: totalUsage,
            model: modelName,
            toolName: fnName,
            toolSuccess: Boolean(toolResponse?.success),
            toolData: toolResponse,
            toolTrace,
            artifacts: collectedArtifacts,
        };
    }

    throw new Error('Gemini API merespons dengan konten kosong setelah eksekusi loop.');
}

/**
 * Wrapper backward-compatible yang mengembalikan string balasan saja (untuk Discord/WA)
 */
async function generateDirectGeminiReply(options) {
    const result = await generateDirectGeminiReplyWithMeta(options);
    return result.reply;
}

module.exports = {
    generateDirectGeminiReply,
    generateDirectGeminiReplyWithMeta,
    TOOLS_DECLARATIONS,
};
