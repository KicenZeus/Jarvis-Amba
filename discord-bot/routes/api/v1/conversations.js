const express = require('express');
const router = express.Router();
const { authenticateJwt } = require('../../../middleware/authMiddleware');
const { generateDirectGeminiReplyWithMeta } = require('../../../aiDirectService');
const quotaService = require('../../../quotaService');
const db = require('../../../db');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildAutoRoomTitle(message) {
    const clean = String(message || '')
        .replace(/[`*_#\n\r]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean) return 'Chat Baru';
    if (clean.length <= 48) return clean;
    return clean.slice(0, 45).trim() + '...';
}

function requireAdminOrOwner(req, res, next) {
    if (!quotaService.isPrivilegedRole(req.user?.role)) {
        return res.apiError('FORBIDDEN', 'Hanya OWNER atau ADMIN yang dapat mengakses manajemen kuota.', [], 403);
    }
    return next();
}

/**
 * GET /api/v1/conversations
 * Riwayat interaksi chat lintas saluran (kompatibel dengan endpoint lama)
 */
router.get('/', authenticateJwt, async (req, res) => {
    try {
        const { limit = 30, room_id: roomId } = req.query;
        const params = [req.user.id];
        let roomClause = '';
        if (roomId && UUID_REGEX.test(String(roomId))) {
            params.push(roomId);
            roomClause = ` AND room_id = $${params.length}`;
        }
        params.push(Math.min(parseInt(limit, 10) || 30, 100));

        const result = await db.query(
            `SELECT id, room_id, channel_id, input_type, output_type,
                    user_raw_input AS user_message,
                    agent_raw_output AS ai_reply,
                    prompt_tokens, completion_tokens, total_tokens, model, tool_name,
                    metadata, created_at
             FROM conversations
             WHERE user_id = $1${roomClause}
             ORDER BY created_at DESC
             LIMIT $${params.length};`,
            params
        );
        return res.apiSuccess({ conversations: result.rows });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * GET /api/v1/conversations/quota
 * Status kuota token & pesan harian user saat ini (reset 00:00 WIB)
 */
router.get('/quota', authenticateJwt, async (req, res) => {
    try {
        const quota = await quotaService.getUserQuotaStatus(req.user.id, req.user.role);
        return res.apiSuccess({ quota });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * GET /api/v1/conversations/rooms
 * Mengambil daftar ruang chat milik pengguna (dengan filter pencarian & arsip)
 */
router.get('/rooms', authenticateJwt, async (req, res) => {
    try {
        const { q = '', archived = 'false', limit = 60 } = req.query;
        const showArchived = String(archived).toLowerCase() === 'true';
        const params = [req.user.id, showArchived];
        let searchClause = '';

        if (q && String(q).trim()) {
            params.push(`%${String(q).trim()}%`);
            searchClause = ` AND title ILIKE $${params.length}`;
        }

        params.push(Math.min(parseInt(limit, 10) || 60, 100));

        const roomsRes = await db.query(
            `SELECT id, title, mode, response_depth, is_pinned, is_archived,
                    total_tokens_used, message_count, last_message_at, created_at, updated_at
             FROM chat_rooms
             WHERE user_id = $1
               AND deleted_at IS NULL
               AND is_archived = $2${searchClause}
             ORDER BY is_pinned DESC, last_message_at DESC
             LIMIT $${params.length};`,
            params
        );

        return res.apiSuccess({ rooms: roomsRes.rows });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * POST /api/v1/conversations/rooms
 * Membuat ruang chat baru
 */
router.post('/rooms', authenticateJwt, async (req, res) => {
    try {
        const title = String(req.body?.title || 'Chat Baru').trim().slice(0, 200) || 'Chat Baru';
        const mode = ['CHAT', 'TOOLS'].includes(String(req.body?.mode || '').toUpperCase())
            ? String(req.body.mode).toUpperCase()
            : 'CHAT';
        const responseDepth = ['SHORT', 'NORMAL', 'DETAILED'].includes(String(req.body?.response_depth || '').toUpperCase())
            ? String(req.body.response_depth).toUpperCase()
            : 'NORMAL';

        const created = await db.query(
            `INSERT INTO chat_rooms (user_id, title, mode, response_depth, last_message_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())
             RETURNING *;`,
            [req.user.id, title, mode, responseDepth]
        );

        return res.apiSuccess({ room: created.rows[0] }, {}, 201);
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * PATCH /api/v1/conversations/rooms/:roomId
 * Rename, pin/unpin, archive, atau ubah mode/kedalaman respon room
 */
router.patch('/rooms/:roomId', authenticateJwt, async (req, res) => {
    const { roomId } = req.params;
    if (!UUID_REGEX.test(roomId)) {
        return res.apiError('VALIDATION_ERROR', 'Format roomId tidak valid', ['roomId'], 400);
    }

    try {
        const { title, is_pinned, is_archived, mode, response_depth } = req.body || {};
        const updates = [];
        const params = [roomId, req.user.id];

        if (title !== undefined) {
            const cleanTitle = String(title).trim().slice(0, 200);
            if (!cleanTitle) return res.apiError('VALIDATION_ERROR', 'Judul room tidak boleh kosong', ['title'], 400);
            params.push(cleanTitle);
            updates.push(`title = $${params.length}`);
        }
        if (is_pinned !== undefined) {
            params.push(Boolean(is_pinned));
            updates.push(`is_pinned = $${params.length}`);
        }
        if (is_archived !== undefined) {
            params.push(Boolean(is_archived));
            updates.push(`is_archived = $${params.length}`);
        }
        if (mode !== undefined && ['CHAT', 'TOOLS'].includes(String(mode).toUpperCase())) {
            params.push(String(mode).toUpperCase());
            updates.push(`mode = $${params.length}`);
        }
        if (response_depth !== undefined && ['SHORT', 'NORMAL', 'DETAILED'].includes(String(response_depth).toUpperCase())) {
            params.push(String(response_depth).toUpperCase());
            updates.push(`response_depth = $${params.length}`);
        }

        if (updates.length === 0) {
            return res.apiError('VALIDATION_ERROR', 'Tidak ada field valid yang diperbarui', [], 400);
        }

        updates.push('updated_at = NOW()');
        const updated = await db.query(
            `UPDATE chat_rooms
             SET ${updates.join(', ')}
             WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
             RETURNING *;`,
            params
        );

        if (updated.rows.length === 0) {
            return res.apiError('NOT_FOUND', 'Room percakapan tidak ditemukan', ['roomId'], 404);
        }

        return res.apiSuccess({ room: updated.rows[0] });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * DELETE /api/v1/conversations/rooms/:roomId
 * Soft-delete ruang chat
 */
router.delete('/rooms/:roomId', authenticateJwt, async (req, res) => {
    const { roomId } = req.params;
    if (!UUID_REGEX.test(roomId)) {
        return res.apiError('VALIDATION_ERROR', 'Format roomId tidak valid', ['roomId'], 400);
    }

    try {
        const deleted = await db.query(
            `UPDATE chat_rooms
             SET deleted_at = NOW(), updated_at = NOW()
             WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
             RETURNING id;`,
            [roomId, req.user.id]
        );

        if (deleted.rows.length === 0) {
            return res.apiError('NOT_FOUND', 'Room percakapan tidak ditemukan', ['roomId'], 404);
        }

        return res.apiSuccess({ deletedRoomId: roomId });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * GET /api/v1/conversations/rooms/:roomId/messages
 * Mengambil seluruh pesan di dalam room tertentu secara kronologis
 */
router.get('/rooms/:roomId/messages', authenticateJwt, async (req, res) => {
    const { roomId } = req.params;
    if (!UUID_REGEX.test(roomId)) {
        return res.apiError('VALIDATION_ERROR', 'Format roomId tidak valid', ['roomId'], 400);
    }

    try {
        const roomCheck = await db.query(
            `SELECT id, title, mode, response_depth, is_pinned, is_archived, total_tokens_used, message_count, last_message_at, created_at
             FROM chat_rooms
             WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
             LIMIT 1;`,
            [roomId, req.user.id]
        );

        if (roomCheck.rows.length === 0) {
            return res.apiError('NOT_FOUND', 'Room percakapan tidak ditemukan', ['roomId'], 404);
        }

        const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);
        const msgRes = await db.query(
            `SELECT id, room_id, channel_id, input_type, output_type,
                    user_raw_input AS user_message,
                    agent_raw_output AS ai_reply,
                    prompt_tokens, completion_tokens, total_tokens, model, tool_name,
                    metadata, created_at
             FROM conversations
             WHERE user_id = $1 AND room_id = $2
             ORDER BY id ASC
             LIMIT $3;`,
            [req.user.id, roomId, limit]
        );

        return res.apiSuccess({
            room: roomCheck.rows[0],
            messages: msgRes.rows,
        });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * POST /api/v1/conversations/chat
 * Obrolan multi-room dengan Direct Gemini AI, History per Room & Token Quota Guard
 */
router.post('/chat', authenticateJwt, async (req, res) => {
    const {
        message,
        room_id: requestedRoomId = null,
        channel = 'WEB',
        mode = 'CHAT',
        response_depth: requestedDepth = 'NORMAL',
        wantsVoice = false,
    } = req.body || {};

    const cleanMessage = typeof message === 'string' ? message.trim() : '';
    if (!cleanMessage) {
        return res.apiError('VALIDATION_ERROR', 'message tidak boleh kosong', ['message'], 400);
    }

    try {
        // 1. Pre-flight Quota & Anti-Spam Check (OWNER/ADMIN bebas limit)
        const quotaCheck = await quotaService.checkQuotaAllowed(req.user.id, req.user.role, cleanMessage);
        if (!quotaCheck.allowed) {
            return res.apiError(
                quotaCheck.code,
                quotaCheck.message,
                { quota: quotaCheck.quota },
                quotaCheck.statusCode
            );
        }

        // 2. Resolve atau Auto-Create Room jika berasal dari Web (atau jika room_id dikirim)
        let activeRoom = null;
        const normalizedChannel = String(channel || 'WEB').toUpperCase();
        const normMode = ['CHAT', 'TOOLS'].includes(String(mode).toUpperCase()) ? String(mode).toUpperCase() : 'CHAT';
        const normDepth = ['SHORT', 'NORMAL', 'DETAILED'].includes(String(requestedDepth).toUpperCase())
            ? String(requestedDepth).toUpperCase()
            : 'NORMAL';

        if (requestedRoomId) {
            if (!UUID_REGEX.test(String(requestedRoomId))) {
                return res.apiError('VALIDATION_ERROR', 'Format room_id tidak valid', ['room_id'], 400);
            }
            const rRes = await db.query(
                `SELECT * FROM chat_rooms WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL LIMIT 1;`,
                [requestedRoomId, req.user.id]
            );
            if (rRes.rows.length === 0) {
                return res.apiError('NOT_FOUND', 'Room percakapan tidak ditemukan', ['room_id'], 404);
            }
            activeRoom = rRes.rows[0];
        } else if (normalizedChannel === 'WEB') {
            const autoTitle = buildAutoRoomTitle(cleanMessage);
            const createRes = await db.query(
                `INSERT INTO chat_rooms (user_id, title, mode, response_depth, last_message_at, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())
                 RETURNING *;`,
                [req.user.id, autoTitle, normMode, normDepth]
            );
            activeRoom = createRes.rows[0];
        }

        // 3. Ambil callsign, memories aktif, dan history khusus room ini
        let memories = [];
        let userCallsign = null;
        let userDisplayName = req.user.displayName || req.user.email || 'Teman';

        try {
            const [uRes, mRes] = await Promise.all([
                db.query('SELECT callsign, display_name FROM users WHERE id = $1 LIMIT 1;', [req.user.id]),
                db.query(
                    `SELECT type, key, value
                     FROM memories
                     WHERE user_id = $1 AND status = 'ACTIVE'
                     ORDER BY importance DESC, updated_at DESC
                     LIMIT 8;`,
                    [req.user.id]
                ),
            ]);
            if (uRes.rows[0]) {
                userCallsign = uRes.rows[0].callsign || null;
                userDisplayName = uRes.rows[0].display_name || userDisplayName;
            }
            memories = mRes.rows;
        } catch (_) {}

        let roomHistory = [];
        if (activeRoom) {
            try {
                const histRes = await db.query(
                    `SELECT user_raw_input, agent_raw_output
                     FROM conversations
                     WHERE user_id = $1 AND room_id = $2
                     ORDER BY id DESC
                     LIMIT 8;`,
                    [req.user.id, activeRoom.id]
                );
                let charBudget = 3200;
                const ordered = histRes.rows.reverse();
                for (const row of ordered) {
                    const uLen = (row.user_raw_input || '').length;
                    const mLen = (row.agent_raw_output || '').length;
                    if (charBudget - (uLen + mLen) < 0 && roomHistory.length > 0) continue;
                    charBudget -= (uLen + mLen);
                    if (row.user_raw_input) roomHistory.push({ role: 'user', text: row.user_raw_input });
                    if (row.agent_raw_output) roomHistory.push({ role: 'model', text: row.agent_raw_output });
                }
            } catch (_) {}
        }

        // Batasi kedalaman DETAILED untuk USER yang sisa kuotanya sudah < 2.000 token
        let effectiveDepth = normDepth;
        if (!quotaCheck.quota.isUnlimited && quotaCheck.quota.remainingTokens !== null && quotaCheck.quota.remainingTokens < 2000 && effectiveDepth === 'DETAILED') {
            effectiveDepth = 'NORMAL';
        }

        const effectiveChannelId = activeRoom
            ? `web_room_${activeRoom.id}`
            : `${normalizedChannel.toLowerCase()}_${req.user.id}`;

        // 4. Panggil Direct Gemini AI dengan token usage, toolTrace & workspace artifacts
        const aiResult = await generateDirectGeminiReplyWithMeta({
            userMessage: cleanMessage,
            userId: req.user.id,
            roomId: activeRoom?.id || null,
            channelId: effectiveChannelId,
            channelType: normalizedChannel === 'ANDROID_APP' ? 'ANDROID' : normalizedChannel,
            userName: userDisplayName,
            callsign: userCallsign,
            userRole: req.user.role,
            memories,
            history: roomHistory,
            wantsVoice,
            responseDepth: effectiveDepth,
            enableTools: true,
        });

        // 5. Auto-update judul room jika masih 'Chat Baru' & catat pemakaian token
        if (activeRoom && activeRoom.message_count === 0 && activeRoom.title === 'Chat Baru') {
            const newTitle = buildAutoRoomTitle(cleanMessage);
            await db.query(
                `UPDATE chat_rooms SET title = $2, updated_at = NOW() WHERE id = $1 AND user_id = $3;`,
                [activeRoom.id, newTitle, req.user.id]
            ).catch(() => {});
            activeRoom.title = newTitle;
        }

        await quotaService.recordTokenUsage(req.user.id, {
            promptTokens: aiResult.usage.promptTokens,
            completionTokens: aiResult.usage.completionTokens,
            totalTokens: aiResult.usage.totalTokens,
            roomId: activeRoom?.id || null,
        });

        // 6. Simpan percakapan ke database
        let savedConversation = null;
        try {
            const convRes = await db.query(
                `INSERT INTO conversations (
                    user_id, room_id, channel_id, input_type, output_type,
                    user_raw_input, agent_raw_output,
                    prompt_tokens, completion_tokens, total_tokens, model, tool_name,
                    metadata, created_at
                 ) VALUES ($1, $2, $3, 'TEXT', 'TEXT', $4, $5, $6, $7, $8, $9, $10, $11, NOW())
                 RETURNING id, room_id, channel_id, user_raw_input AS user_message, agent_raw_output AS ai_reply,
                           prompt_tokens, completion_tokens, total_tokens, model, tool_name, metadata, created_at;`,
                [
                    req.user.id,
                    activeRoom?.id || null,
                    effectiveChannelId,
                    cleanMessage,
                    aiResult.reply,
                    aiResult.usage.promptTokens,
                    aiResult.usage.completionTokens,
                    aiResult.usage.totalTokens,
                    aiResult.model,
                    aiResult.toolName,
                    JSON.stringify({
                        source: normalizedChannel,
                        mode: normMode,
                        responseDepth: effectiveDepth,
                        toolSuccess: aiResult.toolSuccess,
                        toolTrace: aiResult.toolTrace || [],
                        artifacts: aiResult.artifacts || [],
                    }),
                ]
            );
            savedConversation = convRes.rows[0];
        } catch (convErr) {
            console.warn('⚠️ [Chat API] Gagal menyimpan riwayat percakapan:', convErr.message);
        }

        const latestQuota = await quotaService.getUserQuotaStatus(req.user.id, req.user.role);

        if (activeRoom) {
            activeRoom.total_tokens_used = Number(activeRoom.total_tokens_used || 0) + aiResult.usage.totalTokens;
            activeRoom.message_count = Number(activeRoom.message_count || 0) + 1;
            activeRoom.last_message_at = new Date().toISOString();
        }

        return res.apiSuccess({
            reply: aiResult.reply,
            room: activeRoom,
            message: savedConversation,
            tool: aiResult.toolName ? { name: aiResult.toolName, success: aiResult.toolSuccess } : null,
            toolTrace: aiResult.toolTrace || [],
            artifacts: aiResult.artifacts || [],
            usage: aiResult.usage,
            model: aiResult.model,
            quota: latestQuota,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('❌ [Chat API] Gagal memproses obrolan:', err.message);
        return res.apiError('AI_ERROR', 'Gagal memproses respons dari otak AI', [err.message], 500);
    }
});

/**
 * ==============================================================================
 * OWNER / ADMIN QUOTA MANAGEMENT ENDPOINTS
 * ==============================================================================
 */
router.get('/admin/quotas', authenticateJwt, requireAdminOrOwner, async (req, res) => {
    try {
        const data = await quotaService.listAllUserQuotas();
        return res.apiSuccess(data);
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

router.patch('/admin/quotas/:userId', authenticateJwt, requireAdminOrOwner, async (req, res) => {
    try {
        const updated = await quotaService.updateUserQuotaConfig(
            req.params.userId,
            req.body || {},
            req.user.id
        );
        return res.apiSuccess({ quotaConfig: updated });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

router.post('/admin/quotas/:userId/reset', authenticateJwt, requireAdminOrOwner, async (req, res) => {
    try {
        const result = await quotaService.resetUserDailyUsage(req.params.userId);
        return res.apiSuccess(result);
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

module.exports = router;
