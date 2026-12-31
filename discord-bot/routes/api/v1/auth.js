const express = require('express');
const router = express.Router();
const { authenticateJwt } = require('../../../middleware/authMiddleware');
const { authLimiter } = require('../../../middleware/rateLimiter');
const linkingService = require('../../../linkingService');
const db = require('../../../db');

/**
 * GET /api/v1/auth/me
 * Mengambil profil user yang sedang login via JWT (termasuk daftar channel tertaut)
 */
router.get('/me', authLimiter, authenticateJwt, async (req, res) => {
    try {
        if (req.user.auth_user_id && /^[0-9a-f-]{36}$/i.test(String(req.user.auth_user_id))) {
            await db.query(
                `INSERT INTO user_channels (user_id, channel_type, external_user_id, display_name, is_primary, status, created_at, updated_at)
                 VALUES ($1, 'WEB', $2, $3, FALSE, 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (channel_type, external_user_id)
                 DO UPDATE SET user_id = EXCLUDED.user_id, status = 'ACTIVE', updated_at = NOW();`,
                [req.user.id, req.user.auth_user_id, req.user.displayName || 'Web User']
            ).catch(() => {});
        }

        const userRes = await db.query(
            `SELECT id, display_name, role, status, callsign, created_at, updated_at 
             FROM users 
             WHERE id = $1 LIMIT 1;`,
            [req.user.id]
        );

        const linkedChannels = await linkingService.getLinkedChannelsForUser(req.user.id).catch(() => []);

        if (userRes.rows.length === 0) {
            return res.apiSuccess({
                user: {
                    id: req.user.id,
                    auth_user_id: req.user.auth_user_id,
                    email: req.user.email,
                    role: req.user.role,
                    display_name: req.user.displayName,
                    displayName: req.user.displayName,
                },
                linkedChannels,
                isRegisteredInDb: false,
            });
        }

        const user = userRes.rows[0];
        return res.apiSuccess({
            user: {
                id: user.id,
                auth_user_id: req.user.auth_user_id,
                email: req.user.email,
                displayName: user.display_name,
                role: user.role,
                status: user.status || 'ACTIVE',
                callsign: user.callsign,
                createdAt: user.created_at,
            },
            linkedChannels,
            isRegisteredInDb: true,
        });
    } catch (err) {
        console.error('❌ [Auth API] Gagal fetch user data:', err.message);
        return res.apiError('INTERNAL_ERROR', 'Gagal mengambil data autentikasi pengguna', [], 500);
    }
});

/**
 * GET /api/v1/auth/linked-channels
 * Daftar saluran Discord & WhatsApp yang sudah tertaut ke akun kanonik user
 */
router.get('/linked-channels', authenticateJwt, async (req, res) => {
    try {
        const channels = await linkingService.getLinkedChannelsForUser(req.user.id);
        return res.apiSuccess({ channels, canonicalUserId: req.user.id, role: req.user.role });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * POST /api/v1/auth/link-code
 * Generate kode OTP 6-digit INBOUND (!link <kode>) untuk WhatsApp atau Discord
 */
router.post('/link-code', authLimiter, authenticateJwt, async (req, res) => {
    try {
        const authUserId = req.user.auth_user_id;
        if (!authUserId) {
            return res.apiError('BAD_REQUEST', 'User belum memiliki auth_user_id Supabase', [], 400);
        }
        const channelType = String(req.body?.channel_type || 'WHATSAPP').toUpperCase();
        if (!['WHATSAPP', 'DISCORD'].includes(channelType)) {
            return res.apiError('VALIDATION_ERROR', 'channel_type harus WHATSAPP atau DISCORD', ['channel_type'], 400);
        }
        const result = await linkingService.createInboundLinkCode(authUserId, channelType);
        return res.apiSuccess(result, {}, 201);
    } catch (err) {
        console.error('❌ [LinkCode API] Gagal generate kode OTP:', err.message);
        return res.apiError(err.code || 'INTERNAL_ERROR', err.message || 'Gagal membuat kode penautan akun', [], err.statusCode || 500);
    }
});

/**
 * POST /api/v1/auth/link-code/whatsapp
 * Backward-compatibility endpoint untuk kode OTP inbound WhatsApp
 */
router.post('/link-code/whatsapp', authLimiter, authenticateJwt, async (req, res) => {
    try {
        const authUserId = req.user.auth_user_id;
        if (!authUserId) {
            return res.apiError('BAD_REQUEST', 'User belum memiliki auth_user_id Supabase', [], 400);
        }
        const result = await linkingService.createInboundLinkCode(authUserId, 'WHATSAPP');
        return res.apiSuccess(result, {}, 201);
    } catch (err) {
        console.error('❌ [LinkCode API] Gagal generate kode OTP:', err.message);
        return res.apiError('INTERNAL_ERROR', 'Gagal membuat kode penautan WhatsApp', [], 500);
    }
});

/**
 * POST /api/v1/auth/link/request
 * Jalur OUTBOUND Step 1: User memasukkan Discord ID / Nomor WA di Web -> Bot kirim OTP ke DM/WA pemiliknya
 */
router.post('/link/request', authLimiter, authenticateJwt, async (req, res) => {
    try {
        const authUserId = req.user.auth_user_id;
        if (!authUserId) {
            return res.apiError('BAD_REQUEST', 'User belum memiliki auth_user_id Supabase', [], 400);
        }
        const { channel_type, external_id } = req.body || {};
        if (!channel_type || !external_id) {
            return res.apiError('VALIDATION_ERROR', 'channel_type dan external_id wajib diisi', ['channel_type', 'external_id'], 400);
        }

        const result = await linkingService.requestOutboundLinkOtp(authUserId, channel_type, external_id);
        return res.apiSuccess(result, {}, 201);
    } catch (err) {
        return res.apiError(err.code || 'INTERNAL_ERROR', err.message, [], err.statusCode || 500);
    }
});

/**
 * POST /api/v1/auth/link/verify
 * Jalur OUTBOUND Step 2: Verifikasi OTP 6-digit untuk membuktikan kepemilikan akun & menautkannya
 */
router.post('/link/verify', authLimiter, authenticateJwt, async (req, res) => {
    try {
        const authUserId = req.user.auth_user_id;
        if (!authUserId) {
            return res.apiError('BAD_REQUEST', 'User belum memiliki auth_user_id Supabase', [], 400);
        }
        const { code } = req.body || {};
        if (!code) {
            return res.apiError('VALIDATION_ERROR', 'Kode OTP wajib diisi', ['code'], 400);
        }

        const linked = await linkingService.verifyOutboundLinkOtp(authUserId, code);
        const channels = await linkingService.getLinkedChannelsForUser(linked.canonicalUserId).catch(() => []);
        return res.apiSuccess({
            linked,
            channels,
            message: `Akun ${linked.channelType} (${linked.externalUserId}) berhasil diverifikasi dan ditautkan! Role Anda: ${linked.role}.`,
        });
    } catch (err) {
        return res.apiError(err.code || 'INTERNAL_ERROR', err.message, [], err.statusCode || 500);
    }
});

/**
 * DELETE /api/v1/auth/linked-channels/:channelType
 * Mencabut penautan akun DISCORD atau WHATSAPP dari akun Web saat ini
 */
router.delete('/linked-channels/:channelType', authLimiter, authenticateJwt, async (req, res) => {
    try {
        const channelType = String(req.params.channelType || '').toUpperCase();
        const externalId = req.query.external_id || req.body?.external_id || null;
        const result = await linkingService.unlinkChannelFromAuthUser({
            authUserId: req.user.auth_user_id,
            canonicalUserId: req.user.id,
            channelType,
            externalId,
        });
        const channels = await linkingService.getLinkedChannelsForUser(result.canonicalUserId).catch(() => []);
        return res.apiSuccess({
            unlinked: result,
            channels,
            message: `Penautan ${channelType} berhasil dicabut.`,
        });
    } catch (err) {
        return res.apiError(err.code || 'INTERNAL_ERROR', err.message, [], err.statusCode || 500);
    }
});

module.exports = router;
