const db = require('./db');

/**
 * ==============================================================================
 * Jarvis Token Quota & Usage Service
 * Mengatur batas pemakaian token Gemini & jumlah pesan harian per user berbasis WIB
 * agar kuota gratis Railway / Gemini API aman, sementara OWNER & ADMIN bebas.
 * ==============================================================================
 */

const DEFAULT_DAILY_TOKEN_LIMIT = parseInt(process.env.DEFAULT_USER_DAILY_TOKEN_LIMIT, 10) || 20000;
const DEFAULT_DAILY_MESSAGE_LIMIT = parseInt(process.env.DEFAULT_USER_DAILY_MESSAGE_LIMIT, 10) || 40;
const DEFAULT_MAX_INPUT_CHARS = parseInt(process.env.DEFAULT_USER_MAX_INPUT_CHARS, 10) || 2000;
const USER_PER_MINUTE_LIMIT = parseInt(process.env.USER_CHAT_RPM_LIMIT, 10) || 10;

// Sliding window per-menit in-memory untuk mencegah spam burst dari role USER
const userMinuteRequests = new Map();
setInterval(() => {
    const cutoff = Date.now() - 60000;
    for (const [uid, arr] of userMinuteRequests.entries()) {
        const valid = arr.filter((t) => t > cutoff);
        if (valid.length === 0) userMinuteRequests.delete(uid);
        else userMinuteRequests.set(uid, valid);
    }
}, 300000).unref();

/**
 * Tanggal hari ini dalam zona waktu Asia/Jakarta (YYYY-MM-DD) & timestamp reset berikutnya
 */
function getWibDayInfo() {
    const now = new Date();
    const wibDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);

    // Hitung 00:00 WIB besok dalam UTC
    const [y, m, d] = wibDate.split('-').map((n) => parseInt(n, 10));
    const resetAt = new Date(Date.UTC(y, m - 1, d + 1, -7, 0, 0));

    return {
        usageDate: wibDate,
        resetAt: resetAt.toISOString(),
        secondsUntilReset: Math.max(0, Math.floor((resetAt.getTime() - now.getTime()) / 1000)),
    };
}

function isPrivilegedRole(role) {
    const r = String(role || 'USER').toUpperCase();
    return r === 'OWNER' || r === 'ADMIN';
}

/**
 * Mengambil konfigurasi kuota + pemakaian hari ini untuk 1 user
 */
async function getUserQuotaStatus(userId, role = 'USER') {
    const privileged = isPrivilegedRole(role);
    const { usageDate, resetAt, secondsUntilReset } = getWibDayInfo();

    const [quotaRes, usageRes] = await Promise.all([
        db.query(
            `SELECT daily_token_limit, daily_message_limit, max_input_chars, is_unlimited
             FROM user_token_quotas
             WHERE user_id = $1 LIMIT 1;`,
            [userId]
        ).catch(() => ({ rows: [] })),
        db.query(
            `SELECT prompt_tokens, completion_tokens, total_tokens, message_count
             FROM ai_token_usage_daily
             WHERE user_id = $1 AND usage_date = $2::date LIMIT 1;`,
            [userId, usageDate]
        ).catch(() => ({ rows: [] })),
    ]);

    const qRow = quotaRes.rows[0];
    const uRow = usageRes.rows[0] || {};

    const isUnlimited = privileged || Boolean(qRow?.is_unlimited);
    const dailyTokenLimit = isUnlimited ? null : (qRow?.daily_token_limit ?? DEFAULT_DAILY_TOKEN_LIMIT);
    const dailyMessageLimit = isUnlimited ? null : (qRow?.daily_message_limit ?? DEFAULT_DAILY_MESSAGE_LIMIT);
    const maxInputChars = isUnlimited ? 12000 : (qRow?.max_input_chars ?? DEFAULT_MAX_INPUT_CHARS);

    const usedTokens = parseInt(uRow.total_tokens || 0, 10);
    const promptTokens = parseInt(uRow.prompt_tokens || 0, 10);
    const completionTokens = parseInt(uRow.completion_tokens || 0, 10);
    const usedMessages = parseInt(uRow.message_count || 0, 10);

    const remainingTokens = isUnlimited ? null : Math.max(0, dailyTokenLimit - usedTokens);
    const remainingMessages = isUnlimited ? null : Math.max(0, dailyMessageLimit - usedMessages);

    return {
        userId,
        role: String(role || 'USER').toUpperCase(),
        isUnlimited,
        usageDate,
        resetAt,
        secondsUntilReset,
        dailyTokenLimit,
        dailyMessageLimit,
        maxInputChars,
        usedTokens,
        promptTokens,
        completionTokens,
        usedMessages,
        remainingTokens,
        remainingMessages,
        percentUsed: isUnlimited || !dailyTokenLimit
            ? 0
            : Math.min(100, Math.round((usedTokens / dailyTokenLimit) * 100)),
    };
}

/**
 * Validasi pre-flight sebelum memanggil Gemini API (hemat biaya/kuota!)
 */
async function checkQuotaAllowed(userId, role = 'USER', inputText = '') {
    const status = await getUserQuotaStatus(userId, role);

    if (String(inputText || '').length > status.maxInputChars) {
        return {
            allowed: false,
            statusCode: 400,
            code: 'INPUT_TOO_LONG',
            message: `Pesan terlalu panjang (maksimal ${status.maxInputChars.toLocaleString('id-ID')} karakter).`,
            quota: status,
        };
    }

    if (status.isUnlimited) {
        return { allowed: true, quota: status };
    }

    // Cek burst per-menit untuk user standar
    const now = Date.now();
    const recent = (userMinuteRequests.get(userId) || []).filter((t) => now - t < 60000);
    if (recent.length >= USER_PER_MINUTE_LIMIT) {
        return {
            allowed: false,
            statusCode: 429,
            code: 'RATE_LIMITED',
            message: `Terlalu cepat! Maksimal ${USER_PER_MINUTE_LIMIT} pesan chat per menit untuk akun standar.`,
            quota: status,
        };
    }

    if (status.usedTokens >= status.dailyTokenLimit) {
        return {
            allowed: false,
            statusCode: 429,
            code: 'QUOTA_EXCEEDED',
            message: `Kuota token harian Anda (${status.dailyTokenLimit.toLocaleString('id-ID')} token) telah habis. Reset otomatis pukul 00:00 WIB.`,
            quota: status,
        };
    }

    if (status.usedMessages >= status.dailyMessageLimit) {
        return {
            allowed: false,
            statusCode: 429,
            code: 'MESSAGE_LIMIT_EXCEEDED',
            message: `Batas pesan chat harian Anda (${status.dailyMessageLimit} pesan) telah tercapai. Reset otomatis pukul 00:00 WIB.`,
            quota: status,
        };
    }

    recent.push(now);
    userMinuteRequests.set(userId, recent);
    return { allowed: true, quota: status };
}

/**
 * Mencatat pemakaian token aktual setelah Gemini selesai merespons
 */
async function recordTokenUsage(userId, { promptTokens = 0, completionTokens = 0, totalTokens = 0, roomId = null } = {}) {
    const { usageDate } = getWibDayInfo();
    const pTok = Math.max(0, parseInt(promptTokens, 10) || 0);
    const cTok = Math.max(0, parseInt(completionTokens, 10) || 0);
    const tTok = Math.max(pTok + cTok, parseInt(totalTokens, 10) || 0);

    await db.query(
        `INSERT INTO ai_token_usage_daily (
            user_id, usage_date, prompt_tokens, completion_tokens, total_tokens, message_count, updated_at
         ) VALUES ($1, $2::date, $3, $4, $5, 1, NOW())
         ON CONFLICT (user_id, usage_date) DO UPDATE SET
            prompt_tokens = ai_token_usage_daily.prompt_tokens + EXCLUDED.prompt_tokens,
            completion_tokens = ai_token_usage_daily.completion_tokens + EXCLUDED.completion_tokens,
            total_tokens = ai_token_usage_daily.total_tokens + EXCLUDED.total_tokens,
            message_count = ai_token_usage_daily.message_count + 1,
            updated_at = NOW();`,
        [userId, usageDate, pTok, cTok, tTok]
    );

    if (roomId) {
        await db.query(
            `UPDATE chat_rooms
             SET total_tokens_used = total_tokens_used + $2,
                 message_count = message_count + 1,
                 last_message_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1 AND user_id = $3;`,
            [roomId, tTok, userId]
        ).catch(() => {});
    }

    return { promptTokens: pTok, completionTokens: cTok, totalTokens: tTok };
}

/**
 * Panel Admin: Daftar pemakaian & konfigurasi kuota seluruh user
 */
async function listAllUserQuotas() {
    const { usageDate, resetAt } = getWibDayInfo();

    const usersRes = await db.query(
        `SELECT 
            u.id, u.display_name, u.callsign, u.role, u.status, u.auth_user_id,
            q.daily_token_limit, q.daily_message_limit, q.max_input_chars, q.is_unlimited,
            COALESCE(d.prompt_tokens, 0) AS today_prompt_tokens,
            COALESCE(d.completion_tokens, 0) AS today_completion_tokens,
            COALESCE(d.total_tokens, 0) AS today_total_tokens,
            COALESCE(d.message_count, 0) AS today_messages,
            COALESCE(w.tokens_7d, 0) AS tokens_7d,
            COALESCE(w.messages_7d, 0) AS messages_7d,
            COALESCE(ch.channels, ARRAY[]::text[]) AS linked_channels
         FROM users u
         LEFT JOIN user_token_quotas q ON q.user_id = u.id
         LEFT JOIN ai_token_usage_daily d ON d.user_id = u.id AND d.usage_date = $1::date
         LEFT JOIN (
             SELECT user_id, SUM(total_tokens) AS tokens_7d, SUM(message_count) AS messages_7d
             FROM ai_token_usage_daily
             WHERE usage_date >= ($1::date - INTERVAL '6 days')
             GROUP BY user_id
         ) w ON w.user_id = u.id
         LEFT JOIN (
             SELECT user_id, ARRAY_AGG(DISTINCT channel_type ORDER BY channel_type) AS channels
             FROM user_channels
             WHERE status = 'ACTIVE'
             GROUP BY user_id
         ) ch ON ch.user_id = u.id
         ORDER BY COALESCE(d.total_tokens, 0) DESC, u.created_at ASC;`,
        [usageDate]
    );

    const summaryRes = await db.query(
        `SELECT 
            COALESCE(SUM(CASE WHEN usage_date = $1::date THEN total_tokens ELSE 0 END), 0) AS total_tokens_today,
            COALESCE(SUM(CASE WHEN usage_date = $1::date THEN message_count ELSE 0 END), 0) AS total_messages_today,
            COALESCE(SUM(CASE WHEN usage_date >= ($1::date - INTERVAL '6 days') THEN total_tokens ELSE 0 END), 0) AS total_tokens_7d,
            COALESCE(SUM(total_tokens), 0) AS total_tokens_all_time
         FROM ai_token_usage_daily;`,
        [usageDate]
    );

    const users = usersRes.rows.map((r) => {
        const privileged = isPrivilegedRole(r.role);
        const isUnlimited = privileged || Boolean(r.is_unlimited);
        const dailyTokenLimit = isUnlimited ? null : (r.daily_token_limit ?? DEFAULT_DAILY_TOKEN_LIMIT);
        const dailyMessageLimit = isUnlimited ? null : (r.daily_message_limit ?? DEFAULT_DAILY_MESSAGE_LIMIT);
        const todayTokens = parseInt(r.today_total_tokens || 0, 10);

        const channels = Array.isArray(r.linked_channels) ? [...r.linked_channels] : [];
        if (r.auth_user_id && !channels.includes('WEB')) {
            channels.push('WEB');
        }

        return {
            id: r.id,
            displayName: r.display_name,
            callsign: r.callsign,
            role: r.role || 'USER',
            status: r.status || 'ACTIVE',
            linkedChannels: channels,
            isUnlimited,
            isPrivilegedRole: privileged,
            dailyTokenLimit,
            dailyMessageLimit,
            maxInputChars: isUnlimited ? 12000 : (r.max_input_chars ?? DEFAULT_MAX_INPUT_CHARS),
            todayTokens,
            todayPromptTokens: parseInt(r.today_prompt_tokens || 0, 10),
            todayCompletionTokens: parseInt(r.today_completion_tokens || 0, 10),
            todayMessages: parseInt(r.today_messages || 0, 10),
            tokens7d: parseInt(r.tokens_7d || 0, 10),
            messages7d: parseInt(r.messages_7d || 0, 10),
            percentUsed: isUnlimited || !dailyTokenLimit
                ? 0
                : Math.min(100, Math.round((todayTokens / dailyTokenLimit) * 100)),
        };
    });

    const s = summaryRes.rows[0] || {};
    return {
        usageDate,
        resetAt,
        defaults: {
            dailyTokenLimit: DEFAULT_DAILY_TOKEN_LIMIT,
            dailyMessageLimit: DEFAULT_DAILY_MESSAGE_LIMIT,
            maxInputChars: DEFAULT_MAX_INPUT_CHARS,
        },
        summary: {
            totalTokensToday: parseInt(s.total_tokens_today || 0, 10),
            totalMessagesToday: parseInt(s.total_messages_today || 0, 10),
            totalTokens7d: parseInt(s.total_tokens_7d || 0, 10),
            totalTokensAllTime: parseInt(s.total_tokens_all_time || 0, 10),
            activeUsersCount: users.filter((u) => u.status === 'ACTIVE').length,
        },
        users,
    };
}

/**
 * Panel Admin: Perbarui kuota spesifik user
 */
async function updateUserQuotaConfig(targetUserId, updates = {}, adminUserId = null) {
    const dailyTokenLimit = updates.daily_token_limit !== undefined
        ? Math.max(1000, parseInt(updates.daily_token_limit, 10) || DEFAULT_DAILY_TOKEN_LIMIT)
        : DEFAULT_DAILY_TOKEN_LIMIT;
    const dailyMessageLimit = updates.daily_message_limit !== undefined
        ? Math.max(5, parseInt(updates.daily_message_limit, 10) || DEFAULT_DAILY_MESSAGE_LIMIT)
        : DEFAULT_DAILY_MESSAGE_LIMIT;
    const maxInputChars = updates.max_input_chars !== undefined
        ? Math.max(200, Math.min(12000, parseInt(updates.max_input_chars, 10) || DEFAULT_MAX_INPUT_CHARS))
        : DEFAULT_MAX_INPUT_CHARS;
    const isUnlimited = updates.is_unlimited !== undefined ? Boolean(updates.is_unlimited) : false;

    const existing = await db.query('SELECT * FROM user_token_quotas WHERE user_id = $1 LIMIT 1;', [targetUserId]);
    const prev = existing.rows[0];

    const res = await db.query(
        `INSERT INTO user_token_quotas (
            user_id, daily_token_limit, daily_message_limit, max_input_chars, is_unlimited, updated_by, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
         ON CONFLICT (user_id) DO UPDATE SET
            daily_token_limit = $2,
            daily_message_limit = $3,
            max_input_chars = $4,
            is_unlimited = $5,
            updated_by = $6,
            updated_at = NOW()
         RETURNING *;`,
        [
            targetUserId,
            updates.daily_token_limit !== undefined ? dailyTokenLimit : (prev?.daily_token_limit ?? DEFAULT_DAILY_TOKEN_LIMIT),
            updates.daily_message_limit !== undefined ? dailyMessageLimit : (prev?.daily_message_limit ?? DEFAULT_DAILY_MESSAGE_LIMIT),
            updates.max_input_chars !== undefined ? maxInputChars : (prev?.max_input_chars ?? DEFAULT_MAX_INPUT_CHARS),
            updates.is_unlimited !== undefined ? isUnlimited : (prev?.is_unlimited ?? false),
            adminUserId,
        ]
    );

    return res.rows[0];
}

/**
 * Panel Admin: Reset pemakaian hari ini untuk user tertentu
 */
async function resetUserDailyUsage(targetUserId) {
    const { usageDate } = getWibDayInfo();
    await db.query(
        `DELETE FROM ai_token_usage_daily WHERE user_id = $1 AND usage_date = $2::date;`,
        [targetUserId, usageDate]
    );
    return { reset: true, userId: targetUserId, usageDate };
}

module.exports = {
    DEFAULT_DAILY_TOKEN_LIMIT,
    DEFAULT_DAILY_MESSAGE_LIMIT,
    DEFAULT_MAX_INPUT_CHARS,
    isPrivilegedRole,
    getWibDayInfo,
    getUserQuotaStatus,
    checkQuotaAllowed,
    recordTokenUsage,
    listAllUserQuotas,
    updateUserQuotaConfig,
    resetUserDailyUsage,
};
