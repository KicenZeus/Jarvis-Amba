const crypto = require('crypto');
const db = require('./db');

/**
 * ==============================================================================
 * Jarvis Account Linking & Ownership Verification Service
 * Mendukung 2 jalur verifikasi anti-pembajakan untuk Discord & WhatsApp:
 * 1. INBOUND (!link <kode>) dari akun WhatsApp/Discord asli ke bot.
 * 2. OUTBOUND (Input ID di Web -> Bot kirim OTP ke DM Discord / WhatsApp -> Verif di Web).
 * Jika ID/nomor sudah terdaftar di public.users (mis. ADMIN/OWNER lama),
 * auth_user_id ditautkan ke akun lama agar role & seluruh riwayat ikut terbawa.
 * ==============================================================================
 */

function normalizeExternalId(channelType, rawId) {
    const ch = String(channelType || '').trim().toUpperCase();
    const str = String(rawId || '').trim();
    if (ch === 'WHATSAPP') {
        let digits = str.replace(/\D/g, '');
        if (digits.startsWith('08')) {
            digits = '62' + digits.slice(1);
        }
        return digits;
    }
    if (ch === 'DISCORD') {
        return str.replace(/[<@!>\s]/g, '');
    }
    return str;
}

function validateExternalId(channelType, externalId) {
    const ch = String(channelType || '').trim().toUpperCase();
    if (!['WHATSAPP', 'DISCORD'].includes(ch)) {
        return { valid: false, message: 'Channel harus WHATSAPP atau DISCORD' };
    }
    if (ch === 'DISCORD' && !/^\d{17,20}$/.test(externalId)) {
        return { valid: false, message: 'Discord User ID harus berupa 17-20 digit angka (Snowflake ID)' };
    }
    if (ch === 'WHATSAPP' && !/^\d{8,15}$/.test(externalId)) {
        return { valid: false, message: 'Nomor WhatsApp harus berupa 8-15 digit angka (contoh: 6281234567890)' };
    }
    return { valid: true };
}

function hashOtp(code) {
    return crypto.createHash('sha256').update(String(code).trim()).digest('hex');
}

function generateOtpCode() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

/**
 * Mencari apakah externalId (Discord ID / WA Phone) sudah memiliki akun lama di public.users / user_channels
 */
async function findExistingUserByExternalId(clientOrDb, channelType, cleanExternalId) {
    const ch = String(channelType).toUpperCase();

    // 1. Cek user_channels terlebih dahulu
    const ucRes = await clientOrDb.query(
        `SELECT u.id, u.display_name, u.role, u.status, u.auth_user_id, u.callsign
         FROM user_channels uc
         JOIN users u ON uc.user_id = u.id
         WHERE uc.channel_type = $1
           AND (uc.external_user_id = $2 OR ($1 = 'WHATSAPP' AND uc.phone_number = $2))
         LIMIT 1;`,
        [ch, cleanExternalId]
    );
    if (ucRes.rows.length > 0) {
        return ucRes.rows[0];
    }

    // 2. Cek tabel users langsung (akun legacy sebelum ada user_channels)
    if (ch === 'DISCORD') {
        const uRes = await clientOrDb.query(
            `SELECT id, display_name, role, status, auth_user_id, callsign
             FROM users
             WHERE id = $1 OR discord_user_id = $1
             LIMIT 1;`,
            [cleanExternalId]
        );
        if (uRes.rows.length > 0) return uRes.rows[0];
    } else if (ch === 'WHATSAPP') {
        const waLegacyId = `wa_${cleanExternalId}`;
        const uRes = await clientOrDb.query(
            `SELECT id, display_name, role, status, auth_user_id, callsign
             FROM users
             WHERE id = $1 OR id = $2
             LIMIT 1;`,
            [waLegacyId, cleanExternalId]
        );
        if (uRes.rows.length > 0) return uRes.rows[0];
    }

    return null;
}

const ROLE_RANK = {
    BLOCKED: 0,
    USER: 1,
    ADMIN: 2,
    OWNER: 3,
};

function pickHigherRole(roleA, roleB) {
    const a = String(roleA || 'USER').toUpperCase();
    const b = String(roleB || 'USER').toUpperCase();
    return (ROLE_RANK[a] || 1) >= (ROLE_RANK[b] || 1) ? a : b;
}

/**
 * Memindahkan seluruh data dari baris sementara Web (user_<uuid>) ke akun kanonik lama
 * agar setelah penautan menjadi 1 kesatuan akun tanpa data yatim atau akun ganda.
 */
async function mergeTemporaryWebUser(client, fromUserId, toUserId) {
    if (!fromUserId || !toUserId || fromUserId === toUserId) return;

    // 1. Pindahkan tabel sederhana berkolom user_id
    const simpleUserTables = [
        'tasks',
        'schedules',
        'reminders',
        'financial_transactions',
        'financial_events',
        'finance_notification_sources',
        'chat_rooms',
        'conversations',
        'memories',
        'notes',
        'approvals',
        'security_audit_log',
        'client_operations',
        'user_devices',
        'agent_runs',
        'proactive_logs',
        'audit_logs',
    ];

    for (const table of simpleUserTables) {
        await client.query(`SAVEPOINT sp_merge_${table};`);
        try {
            await client.query(`UPDATE ${table} SET user_id = $2 WHERE user_id = $1;`, [fromUserId, toUserId]);
            await client.query(`RELEASE SAVEPOINT sp_merge_${table};`);
        } catch (err) {
            await client.query(`ROLLBACK TO SAVEPOINT sp_merge_${table};`);
            // Abaikan hanya jika tabel belum ada atau konflik unik minor pada data opsional
            if (!['42P01', '42703', '23505'].includes(err.code)) {
                throw err;
            }
        }
    }

    // 2. Pindahkan user_channels (hindari duplikat channel_type + external_user_id)
    await client.query(
        `DELETE FROM user_channels uc_from
         WHERE uc_from.user_id = $1
           AND EXISTS (
               SELECT 1 FROM user_channels uc_to
               WHERE uc_to.user_id = $2
                 AND uc_to.channel_type = uc_from.channel_type
                 AND uc_to.external_user_id = uc_from.external_user_id
           );`,
        [fromUserId, toUserId]
    );
    await client.query(`UPDATE user_channels SET user_id = $2, updated_at = NOW() WHERE user_id = $1;`, [fromUserId, toUserId]);

    // 3. Pindahkan user_preferences & notification_preferences jika belum ada di target
    await client.query(`SAVEPOINT sp_merge_prefs;`);
    try {
        await client.query(
            `DELETE FROM user_preferences up_from
             WHERE up_from.user_id = $1
               AND EXISTS (
                   SELECT 1 FROM user_preferences up_to
                   WHERE up_to.user_id = $2 AND up_to.channel_type = up_from.channel_type
               );`,
            [fromUserId, toUserId]
        );
        await client.query(`UPDATE user_preferences SET user_id = $2 WHERE user_id = $1;`, [fromUserId, toUserId]);
        await client.query(`RELEASE SAVEPOINT sp_merge_prefs;`);
    } catch (_) {
        await client.query(`ROLLBACK TO SAVEPOINT sp_merge_prefs;`);
    }

    await client.query(`SAVEPOINT sp_merge_notif_prefs;`);
    try {
        await client.query(
            `DELETE FROM notification_preferences np_from
             WHERE np_from.user_id = $1
               AND EXISTS (
                   SELECT 1 FROM notification_preferences np_to
                   WHERE np_to.user_id = $2
                     AND np_to.event_type = np_from.event_type
                     AND np_to.channel_type = np_from.channel_type
               );`,
            [fromUserId, toUserId]
        );
        await client.query(`UPDATE notification_preferences SET user_id = $2 WHERE user_id = $1;`, [fromUserId, toUserId]);
        await client.query(`RELEASE SAVEPOINT sp_merge_notif_prefs;`);
    } catch (_) {
        await client.query(`ROLLBACK TO SAVEPOINT sp_merge_notif_prefs;`);
    }

    // 4. Gabungkan pemakaian token harian (ai_token_usage_daily) & kuota
    await client.query(`SAVEPOINT sp_merge_quota;`);
    try {
        await client.query(
            `INSERT INTO ai_token_usage_daily (user_id, usage_date, prompt_tokens, completion_tokens, total_tokens, message_count, updated_at)
             SELECT $2, usage_date, prompt_tokens, completion_tokens, total_tokens, message_count, NOW()
             FROM ai_token_usage_daily
             WHERE user_id = $1
             ON CONFLICT (user_id, usage_date)
             DO UPDATE SET
                 prompt_tokens = ai_token_usage_daily.prompt_tokens + EXCLUDED.prompt_tokens,
                 completion_tokens = ai_token_usage_daily.completion_tokens + EXCLUDED.completion_tokens,
                 total_tokens = ai_token_usage_daily.total_tokens + EXCLUDED.total_tokens,
                 message_count = ai_token_usage_daily.message_count + EXCLUDED.message_count,
                 updated_at = NOW();`,
            [fromUserId, toUserId]
        );
        await client.query(`DELETE FROM ai_token_usage_daily WHERE user_id = $1;`, [fromUserId]);
        await client.query(`DELETE FROM user_token_quotas WHERE user_id = $1;`, [fromUserId]);
        await client.query(`RELEASE SAVEPOINT sp_merge_quota;`);
    } catch (_) {
        await client.query(`ROLLBACK TO SAVEPOINT sp_merge_quota;`);
    }

    // 5. Hapus baris placeholder sementara dari users agar tidak tersisa akun ganda di Admin
    await client.query(`DELETE FROM users WHERE id = $1;`, [fromUserId]);
}

/**
 * Memastikan user Web (authUserId) belum memiliki channel aktif untuk platform tersebut (maks 1 DISCORD + 1 WHATSAPP)
 */
async function assertChannelNotAlreadyLinkedForAuthUser(clientOrDb, authUserId, channelType) {
    const ch = String(channelType || '').toUpperCase();
    if (!['DISCORD', 'WHATSAPP'].includes(ch)) return;

    const authRes = await clientOrDb.query(
        `SELECT id FROM users WHERE auth_user_id = $1 LIMIT 1;`,
        [authUserId]
    );
    if (authRes.rows.length === 0) return;

    const userId = authRes.rows[0].id;
    const chRes = await clientOrDb.query(
        `SELECT external_user_id
         FROM user_channels
         WHERE user_id = $1 AND channel_type = $2 AND status = 'ACTIVE'
         LIMIT 1;`,
        [userId, ch]
    );

    if (chRes.rows.length > 0) {
        const existingId = chRes.rows[0].external_user_id;
        const err = new Error(
            `Akun Anda sudah tertaut dengan ${ch} (${existingId}). Cabut penautan terlebih dahulu jika ingin menautkan akun ${ch} lain.`
        );
        err.statusCode = 409;
        err.code = 'CHANNEL_TYPE_ALREADY_LINKED';
        throw err;
    }
}

/**
 * Menautkan channel (Discord / WhatsApp) ke authUserId secara atomik & aman
 */
async function linkChannelToAuthUser({
    authUserId,
    channelType,
    externalUserId,
    displayName = null,
    phoneNumber = null,
    username = null,
}) {
    const ch = String(channelType).toUpperCase();
    const cleanExternalId = normalizeExternalId(ch, externalUserId);
    const validation = validateExternalId(ch, cleanExternalId);
    if (!validation.valid) {
        const err = new Error(validation.message);
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    const client = await db.getClient();
    try {
        await client.query('BEGIN');

        // 0. Pastikan user Web belum memiliki channel aktif untuk platform ini
        await assertChannelNotAlreadyLinkedForAuthUser(client, authUserId, ch);

        // 1. Cek apakah akun eksternal ini sudah terdaftar di public.users / user_channels
        const existingChannelUser = await findExistingUserByExternalId(client, ch, cleanExternalId);

        if (existingChannelUser) {
            if (existingChannelUser.auth_user_id && String(existingChannelUser.auth_user_id) !== String(authUserId)) {
                const err = new Error(`Akun ${ch} ini sudah tertaut ke akun Web lain. Hubungi Owner jika ini akun Anda.`);
                err.statusCode = 409;
                err.code = 'ACCOUNT_ALREADY_LINKED';
                throw err;
            }
        }

        // 2. Cek apakah authUserId sudah punya baris di public.users
        const authUserRes = await client.query(
            `SELECT id, display_name, role, status, auth_user_id, callsign
             FROM users
             WHERE auth_user_id = $1
             LIMIT 1;`,
            [authUserId]
        );
        const currentAuthRow = authUserRes.rows[0] || null;

        let canonicalUserId;
        let finalRole;
        let finalDisplayName;

        if (existingChannelUser) {
            // Prioritaskan akun lama yang sudah memiliki role (ADMIN/OWNER/USER) & riwayat
            canonicalUserId = existingChannelUser.id;
            finalRole = existingChannelUser.role || 'USER';
            finalDisplayName = existingChannelUser.display_name || displayName || cleanExternalId;

            if (currentAuthRow && currentAuthRow.id !== canonicalUserId) {
                if (String(currentAuthRow.id).startsWith('user_')) {
                    // Gabungkan seluruh data Web sementara ke akun lama & hapus baris placeholder
                    finalRole = pickHigherRole(existingChannelUser.role, currentAuthRow.role);
                    await mergeTemporaryWebUser(client, currentAuthRow.id, canonicalUserId);
                } else {
                    // Jika authUserId sudah terikat ke akun kanonik permanen lain (mis. sudah link Discord, sekarang link WA)
                    canonicalUserId = currentAuthRow.id;
                    finalRole = pickHigherRole(currentAuthRow.role, existingChannelUser.role);
                    finalDisplayName = currentAuthRow.display_name || finalDisplayName;
                }
            }

            await client.query(
                `UPDATE users
                 SET auth_user_id = $2,
                     role = $4,
                     display_name = COALESCE(display_name, $3),
                     updated_at = NOW()
                 WHERE id = $1;`,
                [canonicalUserId, authUserId, finalDisplayName, finalRole]
            );
        } else if (currentAuthRow) {
            canonicalUserId = currentAuthRow.id;
            finalRole = currentAuthRow.role || 'USER';
            finalDisplayName = currentAuthRow.display_name || displayName || cleanExternalId;
        } else {
            // User benar-benar baru di semua saluran -> buat baris kanonik baru
            canonicalUserId = `user_${String(authUserId).replace(/-/g, '').substring(0, 16)}`;
            finalRole = 'USER';
            finalDisplayName = displayName || cleanExternalId;
            await client.query(
                `INSERT INTO users (id, discord_user_id, auth_user_id, display_name, role, status, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, 'USER', 'ACTIVE', NOW(), NOW());`,
                [
                    canonicalUserId,
                    ch === 'DISCORD' ? cleanExternalId : canonicalUserId,
                    authUserId,
                    finalDisplayName,
                ]
            );
        }

        // 3. Upsert user_channels untuk channel yang baru ditautkan & pastikan channel WEB juga tercatat
        await client.query(
            `INSERT INTO user_channels (
                user_id, channel_type, external_user_id, phone_number, display_name, username, is_primary, status, created_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'ACTIVE', NOW(), NOW())
             ON CONFLICT (channel_type, external_user_id)
             DO UPDATE SET
                user_id = EXCLUDED.user_id,
                phone_number = COALESCE(EXCLUDED.phone_number, user_channels.phone_number),
                display_name = COALESCE(EXCLUDED.display_name, user_channels.display_name),
                username = COALESCE(EXCLUDED.username, user_channels.username),
                status = 'ACTIVE',
                updated_at = NOW();`,
            [
                canonicalUserId,
                ch,
                cleanExternalId,
                ch === 'WHATSAPP' ? (phoneNumber || cleanExternalId) : null,
                displayName || finalDisplayName,
                username,
            ]
        );

        if (authUserId && /^[0-9a-f-]{36}$/i.test(String(authUserId))) {
            await client.query(
                `INSERT INTO user_channels (
                    user_id, channel_type, external_user_id, display_name, is_primary, status, created_at, updated_at
                 ) VALUES ($1, 'WEB', $2, $3, FALSE, 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (channel_type, external_user_id)
                 DO UPDATE SET
                    user_id = EXCLUDED.user_id,
                    status = 'ACTIVE',
                    updated_at = NOW();`,
                [canonicalUserId, authUserId, finalDisplayName]
            );
        }

        await client.query('COMMIT');

        return {
            canonicalUserId,
            role: finalRole,
            displayName: finalDisplayName,
            channelType: ch,
            externalUserId: cleanExternalId,
        };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Menghasilkan OTP 6-digit untuk jalur INBOUND (!link <kode> dari WA atau Discord)
 */
async function createInboundLinkCode(authUserId, channelType = 'WHATSAPP') {
    const ch = String(channelType || 'WHATSAPP').toUpperCase();
    await assertChannelNotAlreadyLinkedForAuthUser(db, authUserId, ch);
    const code = generateOtpCode();
    const codeHash = hashOtp(code);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.query(
        `DELETE FROM account_link_codes WHERE auth_user_id = $1 AND direction = 'INBOUND' AND channel_type = $2;`,
        [authUserId, ch]
    );

    await db.query(
        `INSERT INTO account_link_codes (auth_user_id, channel_type, direction, code_hash, attempts, max_attempts, expires_at, created_at)
         VALUES ($1, $2, 'INBOUND', $3, 0, 3, $4, NOW());`,
        [authUserId, ch, codeHash, expiresAt]
    );

    return {
        code,
        channelType: ch,
        expiresAt: expiresAt.toISOString(),
        instruction: ch === 'DISCORD'
            ? `Kirim pesan '!link ${code}' ke DM bot Jarvis atau di channel server Discord.`
            : `Kirim pesan '!link ${code}' ke nomor WhatsApp bot Jarvis.`,
    };
}

/**
 * Verifikasi OTP jalur INBOUND saat user mengirim `!link <kode>` di WhatsApp atau Discord
 */
async function verifyInboundLinkCode(code, channelType, externalUserId, profile = {}) {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
        return { success: false, reason: 'INVALID_FORMAT', message: 'Format kode harus 6 digit angka.' };
    }

    const ch = String(channelType).toUpperCase();
    const codeHash = hashOtp(cleanCode);

    const codeRes = await db.query(
        `SELECT id, auth_user_id, channel_type, expires_at
         FROM account_link_codes
         WHERE code_hash = $1
           AND direction = 'INBOUND'
           AND expires_at > NOW()
         LIMIT 1;`,
        [codeHash]
    );

    if (codeRes.rows.length === 0) {
        return {
            success: false,
            reason: 'INVALID_OR_EXPIRED',
            message: 'Kode penautan tidak valid atau sudah kedaluwarsa. Silakan buat kode baru di Web Pengaturan.',
        };
    }

    const codeRow = codeRes.rows[0];
    const linked = await linkChannelToAuthUser({
        authUserId: codeRow.auth_user_id,
        channelType: ch,
        externalUserId,
        displayName: profile.displayName || null,
        phoneNumber: profile.phoneNumber || null,
        username: profile.username || null,
    });

    await db.query('DELETE FROM account_link_codes WHERE id = $1;', [codeRow.id]);

    return { success: true, linked };
}

/**
 * Jalur OUTBOUND Step 1: User memasukkan Discord ID / Nomor WA di Web -> Bot kirim OTP ke DM/WA
 */
async function requestOutboundLinkOtp(authUserId, channelType, rawExternalId) {
    const ch = String(channelType || '').toUpperCase();
    const cleanExternalId = normalizeExternalId(ch, rawExternalId);
    const validation = validateExternalId(ch, cleanExternalId);
    if (!validation.valid) {
        const err = new Error(validation.message);
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    // Pastikan user Web belum memiliki channel aktif untuk platform ini
    await assertChannelNotAlreadyLinkedForAuthUser(db, authUserId, ch);

    // Pastikan akun target belum ditautkan ke auth_user_id lain
    const existing = await findExistingUserByExternalId(db, ch, cleanExternalId);
    if (existing?.auth_user_id && String(existing.auth_user_id) !== String(authUserId)) {
        const err = new Error(`Akun ${ch} (${cleanExternalId}) sudah tertaut ke akun Web lain.`);
        err.statusCode = 409;
        err.code = 'ACCOUNT_ALREADY_LINKED';
        throw err;
    }

    const code = generateOtpCode();
    const codeHash = hashOtp(code);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    // Simpan challenge OUTBOUND di DB terlebih dahulu
    await db.query(
        `DELETE FROM account_link_codes WHERE auth_user_id = $1 AND direction = 'OUTBOUND';`,
        [authUserId]
    );
    await db.query(
        `INSERT INTO account_link_codes (
            auth_user_id, channel_type, direction, target_external_id, code_hash, attempts, max_attempts, expires_at, created_at
         ) VALUES ($1, $2, 'OUTBOUND', $3, $4, 0, 3, $5, NOW());`,
        [authUserId, ch, cleanExternalId, codeHash, expiresAt]
    );

    const otpMessage =
        `🔐 *[VERIFIKASI PENAUTAN AKUN JARVIS]*\n\n` +
        `Kode OTP Anda: *${code}*\n` +
        `Berlaku selama *10 menit*.\n\n` +
        `Masukkan kode ini di halaman *Pengaturan → Penautan Akun* Web Jarvis.\n` +
        `_Jika Anda tidak merasa meminta kode ini, abaikan pesan ini._`;

    if (ch === 'WHATSAPP') {
        const { sendWhatsAppTextMessage } = require('./whatsappAdapter');
        const waRes = await sendWhatsAppTextMessage(cleanExternalId, otpMessage);
        if (!waRes.success) {
            await db.query(`DELETE FROM account_link_codes WHERE auth_user_id = $1 AND direction = 'OUTBOUND';`, [authUserId]);
            const err = new Error('Gagal mengirim OTP ke WhatsApp. Pastikan nomor aktif atau gunakan metode "!link <kode>".');
            err.statusCode = 502;
            err.code = 'DELIVERY_FAILED';
            throw err;
        }
    } else if (ch === 'DISCORD') {
        const { getDiscordClient } = require('./broadcastService');
        const dClient = getDiscordClient();
        if (!dClient) {
            await db.query(`DELETE FROM account_link_codes WHERE auth_user_id = $1 AND direction = 'OUTBOUND';`, [authUserId]);
            const err = new Error('Bot Discord sedang offline/belum siap. Gunakan metode "!link <kode>" di Discord.');
            err.statusCode = 503;
            err.code = 'DISCORD_UNAVAILABLE';
            throw err;
        }
        try {
            const targetUser = await dClient.users.fetch(cleanExternalId);
            await targetUser.send(otpMessage.replace(/\*/g, '**'));
        } catch (dmErr) {
            await db.query(`DELETE FROM account_link_codes WHERE auth_user_id = $1 AND direction = 'OUTBOUND';`, [authUserId]);
            const err = new Error(
                `Gagal mengirim DM ke Discord ID ${cleanExternalId} (${dmErr.message}). Pastikan DM dari server tidak diblokir atau gunakan perintah "!link <kode>" langsung di Discord.`
            );
            err.statusCode = 422;
            err.code = 'DISCORD_DM_BLOCKED';
            throw err;
        }
    }

    return {
        sent: true,
        channelType: ch,
        targetExternalId: cleanExternalId,
        expiresAt: expiresAt.toISOString(),
        existingRoleDetected: existing?.role || null,
    };
}

/**
 * Jalur OUTBOUND Step 2: Verifikasi OTP yang diinput user di Web
 */
async function verifyOutboundLinkOtp(authUserId, code) {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
        const err = new Error('Kode OTP harus berupa 6 digit angka.');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    const res = await db.query(
        `SELECT id, channel_type, target_external_id, code_hash, attempts, max_attempts, expires_at
         FROM account_link_codes
         WHERE auth_user_id = $1 AND direction = 'OUTBOUND'
         ORDER BY id DESC
         LIMIT 1;`,
        [authUserId]
    );

    if (res.rows.length === 0) {
        const err = new Error('Tidak ada permintaan verifikasi yang aktif. Silakan kirim ulang OTP.');
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
    }

    const row = res.rows[0];
    if (new Date(row.expires_at).getTime() <= Date.now()) {
        await db.query('DELETE FROM account_link_codes WHERE id = $1;', [row.id]);
        const err = new Error('Kode OTP telah kedaluwarsa. Silakan minta kode baru.');
        err.statusCode = 410;
        err.code = 'OTP_EXPIRED';
        throw err;
    }

    const expectedHash = hashOtp(cleanCode);
    if (expectedHash !== row.code_hash) {
        const nextAttempts = (row.attempts || 0) + 1;
        if (nextAttempts >= (row.max_attempts || 3)) {
            await db.query('DELETE FROM account_link_codes WHERE id = $1;', [row.id]);
            const err = new Error('Kode OTP salah 3 kali dan dibatalkan. Silakan minta OTP baru.');
            err.statusCode = 429;
            err.code = 'MAX_ATTEMPTS_EXCEEDED';
            throw err;
        }
        await db.query('UPDATE account_link_codes SET attempts = $2 WHERE id = $1;', [row.id, nextAttempts]);
        const err = new Error(`Kode OTP tidak cocok. Sisa percobaan: ${(row.max_attempts || 3) - nextAttempts}x.`);
        err.statusCode = 400;
        err.code = 'INVALID_OTP';
        throw err;
    }

    const linked = await linkChannelToAuthUser({
        authUserId,
        channelType: row.channel_type,
        externalUserId: row.target_external_id,
    });

    await db.query('DELETE FROM account_link_codes WHERE id = $1;', [row.id]);
    return linked;
}

/**
 * Mengambil daftar saluran (Discord/WhatsApp) yang sudah tertaut dengan user kanonik
 */
async function getLinkedChannelsForUser(canonicalUserId) {
    const res = await db.query(
        `SELECT id, channel_type, external_user_id, phone_number, display_name, username, status, last_seen_at, created_at
         FROM user_channels
         WHERE user_id = $1 AND status = 'ACTIVE'
         ORDER BY channel_type ASC, created_at ASC;`,
        [canonicalUserId]
    );
    return res.rows;
}

/**
 * Mencabut penautan channel (DISCORD / WHATSAPP) dari akun Web saat ini.
 * Jika yang dicabut adalah channel tambahan, hanya menghapus baris user_channels.
 * Jika yang dicabut adalah users.id utama (legacy Discord/WA), melepas auth_user_id agar
 * akun lama tetap utuh untuk pemilik aslinya dan memindahkan sesi Web ke user_<uuid>.
 */
async function unlinkChannelFromAuthUser({ authUserId, canonicalUserId, channelType, externalId = null }) {
    const ch = String(channelType || '').toUpperCase();
    if (!['DISCORD', 'WHATSAPP'].includes(ch)) {
        const err = new Error('Hanya penautan DISCORD atau WHATSAPP yang dapat dicabut.');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    const cleanExternalId = externalId ? normalizeExternalId(ch, externalId) : null;
    const client = await db.getClient();

    try {
        await client.query('BEGIN');

        let delRes;
        if (cleanExternalId) {
            delRes = await client.query(
                `DELETE FROM user_channels
                 WHERE user_id = $1 AND channel_type = $2 AND external_user_id = $3
                 RETURNING external_user_id;`,
                [canonicalUserId, ch, cleanExternalId]
            );
        } else {
            delRes = await client.query(
                `DELETE FROM user_channels
                 WHERE user_id = $1 AND channel_type = $2
                 RETURNING external_user_id;`,
                [canonicalUserId, ch]
            );
        }

        const removedIds = delRes.rows.map((r) => r.external_user_id);
        const isPrimaryLegacyRow =
            (ch === 'DISCORD' && removedIds.includes(String(canonicalUserId))) ||
            (ch === 'WHATSAPP' && removedIds.includes(String(canonicalUserId).replace(/^wa_/, '')));

        if (removedIds.length === 0) {
            await client.query('ROLLBACK');
            const err = new Error(`Tidak ditemukan penautan ${ch} aktif pada akun Anda.`);
            err.statusCode = 404;
            err.code = 'CHANNEL_NOT_LINKED';
            throw err;
        }

        let newCanonicalUserId = canonicalUserId;
        let detachedLegacyAccount = false;

        if (isPrimaryLegacyRow && authUserId && /^[0-9a-f-]{36}$/i.test(String(authUserId))) {
            // Lepas auth_user_id dari baris legacy agar pemilik asli Discord/WA bisa menautkannya ke akun Web lain
            await client.query(
                `UPDATE users SET auth_user_id = NULL, updated_at = NOW() WHERE id = $1;`,
                [canonicalUserId]
            );

            newCanonicalUserId = `user_${String(authUserId).replace(/-/g, '').substring(0, 16)}`;
            await client.query(
                `INSERT INTO users (id, discord_user_id, auth_user_id, display_name, role, status, created_at, updated_at)
                 VALUES ($1, $1, $2, 'Web User', 'USER', 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (id) DO UPDATE SET auth_user_id = EXCLUDED.auth_user_id, updated_at = NOW();`,
                [newCanonicalUserId, authUserId]
            );
            await client.query(
                `INSERT INTO user_channels (user_id, channel_type, external_user_id, display_name, is_primary, status, created_at, updated_at)
                 VALUES ($1, 'WEB', $2, 'Web User', TRUE, 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (channel_type, external_user_id)
                 DO UPDATE SET user_id = EXCLUDED.user_id, status = 'ACTIVE', updated_at = NOW();`,
                [newCanonicalUserId, authUserId]
            );
            detachedLegacyAccount = true;
        }

        await client.query('COMMIT');
        return {
            channelType: ch,
            removedExternalIds: removedIds,
            canonicalUserId: newCanonicalUserId,
            detachedLegacyAccount,
        };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    normalizeExternalId,
    validateExternalId,
    linkChannelToAuthUser,
    createInboundLinkCode,
    verifyInboundLinkCode,
    requestOutboundLinkOtp,
    verifyOutboundLinkOtp,
    getLinkedChannelsForUser,
    unlinkChannelFromAuthUser,
};
