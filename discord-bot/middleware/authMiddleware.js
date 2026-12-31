const crypto = require('crypto');
const db = require('../db');

// Cache JWKS Supabase untuk verifikasi ES256/RS256 (TTL 1 jam)
const jwksCache = {
    keys: [],
    fetchedAt: 0,
    ttlMs: 3600 * 1000,
};

function getSupabaseBaseUrl() {
    const raw = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
    return raw ? raw.replace(/\/+$/, '') : '';
}

async function fetchSupabaseJwks(forceRefresh = false) {
    const baseUrl = getSupabaseBaseUrl();
    if (!baseUrl) return [];

    if (!forceRefresh && jwksCache.keys.length > 0 && Date.now() - jwksCache.fetchedAt < jwksCache.ttlMs) {
        return jwksCache.keys;
    }

    const res = await fetch(`${baseUrl}/auth/v1/.well-known/jwks.json`, {
        signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
        throw new Error(`Gagal mengambil JWKS Supabase: HTTP ${res.status}`);
    }
    const json = await res.json();
    const keys = Array.isArray(json?.keys) ? json.keys : [];
    jwksCache.keys = keys;
    jwksCache.fetchedAt = Date.now();
    return keys;
}

/**
 * Helper untuk decode bagian JSON JWT (header / payload)
 */
function parseJwtSegment(segment) {
    try {
        const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    } catch (_) {
        return null;
    }
}

function parseJwtPayload(token) {
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        return parseJwtSegment(parts[1]);
    } catch (_) {
        return null;
    }
}

/**
 * Verifikasi signature JWT Supabase (mendukung ES256 Asymmetric JWKS & HS256 Legacy Secret)
 * - Production: fail-closed (wajib lolos verifikasi ES256 JWKS atau HS256 SUPABASE_JWT_SECRET)
 * - Development/Test: boleh bypass jika secret & SUPABASE_URL belum diset dan NODE_ENV !== 'production'
 */
async function verifyJwtSignature(token, secret) {
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return { valid: false, reason: 'MALFORMED_TOKEN' };
        const [headerB64, payloadB64, signatureB64] = parts;
        if (!headerB64 || !payloadB64 || !signatureB64) return { valid: false, reason: 'MALFORMED_TOKEN' };

        const header = parseJwtSegment(headerB64);
        const alg = String(header?.alg || 'HS256').toUpperCase();

        // 1. Asymmetric JWT (ES256 / RS256) via Supabase JWKS
        if (alg === 'ES256' || alg === 'RS256') {
            if (!getSupabaseBaseUrl()) {
                if (process.env.NODE_ENV !== 'production') return { valid: true };
                return { valid: false, reason: 'MISSING_SUPABASE_URL' };
            }

            let keys = await fetchSupabaseJwks(false);
            let jwk = header?.kid
                ? keys.find((k) => k.kid === header.kid)
                : keys.find((k) => k.alg === alg || k.kty === (alg === 'ES256' ? 'EC' : 'RSA'));

            // Jika kid belum ada di cache (rotasi key), refresh JWKS sekali
            if (!jwk) {
                keys = await fetchSupabaseJwks(true);
                jwk = header?.kid
                    ? keys.find((k) => k.kid === header.kid)
                    : keys.find((k) => k.alg === alg || k.kty === (alg === 'ES256' ? 'EC' : 'RSA'));
            }

            if (!jwk) return { valid: false, reason: 'JWK_NOT_FOUND' };

            const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
            const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
            const signatureBuf = Buffer.from(signatureB64, 'base64url');
            const ok = alg === 'ES256'
                ? crypto.verify('sha256', signingInput, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signatureBuf)
                : crypto.verify('sha256', signingInput, publicKey, signatureBuf);

            return { valid: ok, reason: ok ? null : 'INVALID_ASYMMETRIC_SIG' };
        }

        // 2. Symmetric JWT (HS256) via SUPABASE_JWT_SECRET
        if (alg === 'HS256') {
            if (!secret) {
                if (process.env.NODE_ENV !== 'production') return { valid: true };
                return { valid: false, reason: 'MISSING_JWT_SECRET' };
            }

            const expectedSig = crypto
                .createHmac('sha256', secret)
                .update(`${headerB64}.${payloadB64}`)
                .digest('base64url');

            const expectedBuf = Buffer.from(expectedSig, 'utf8');
            const actualBuf = Buffer.from(signatureB64, 'utf8');
            if (expectedBuf.length !== actualBuf.length) return { valid: false, reason: 'INVALID_HS256_SIG' };
            const ok = crypto.timingSafeEqual(expectedBuf, actualBuf);
            return { valid: ok, reason: ok ? null : 'INVALID_HS256_SIG' };
        }

        return { valid: false, reason: `UNSUPPORTED_ALG_${alg}` };
    } catch (_) {
        return { valid: false, reason: 'VERIFY_EXCEPTION' };
    }
}

/**
 * Middleware Autentikasi Bearer JWT Supabase (PRD V3 Sec 7 & 9)
 * Memastikan req.user terisi secara aman dan melakukan query scoping mandatori
 */
async function authenticateJwt(req, res, next) {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.apiError('UNAUTHORIZED', 'Header Authorization Bearer token wajib disertakan', [], 401);
    }

    const token = authHeader.substring(7).trim();
    if (!token) {
        return res.apiError('UNAUTHORIZED', 'Token JWT tidak boleh kosong', [], 401);
    }

    const secret = process.env.SUPABASE_JWT_SECRET;
    if (process.env.NODE_ENV === 'production' && !secret && !getSupabaseBaseUrl()) {
        console.error('❌ [Security] SUPABASE_JWT_SECRET dan SUPABASE_URL belum dikonfigurasi di production!');
        return res.apiError('SERVER_MISCONFIGURED', 'Konfigurasi autentikasi server belum lengkap', [], 500);
    }
    const sigCheck = await verifyJwtSignature(token, secret);
    if (!sigCheck.valid) {
        if (sigCheck.reason === 'MISSING_JWT_SECRET' || sigCheck.reason === 'MISSING_SUPABASE_URL') {
            return res.apiError('SERVER_MISCONFIGURED', 'Konfigurasi autentikasi server belum lengkap', [], 500);
        }
        return res.apiError('UNAUTHORIZED', 'Signature token JWT tidak valid', [], 401);
    }

    const payload = parseJwtPayload(token);
    if (!payload || !payload.sub) {
        return res.apiError('UNAUTHORIZED', 'Format payload token JWT tidak valid', [], 401);
    }

    // Periksa masa berlaku token
    if (payload.exp && Date.now() >= payload.exp * 1000) {
        return res.apiError('UNAUTHORIZED', 'Token JWT telah kedaluwarsa', [], 401);
    }

    try {
        const authUserId = payload.sub; // UUID dari Supabase Auth
        // Resolusi user_id kanonik dari database
        // Cek baris users berdasarkan auth_user_id (atau ID langsung jika match)
        let userRes = await db.query(
            'SELECT id, role, display_name, status FROM users WHERE auth_user_id::text = $1 OR id = $1 OR discord_user_id = $1 LIMIT 1;',
            [authUserId]
        );

        let canonicalUserId = authUserId;
        let role = 'USER';
        let displayName =
            payload.user_metadata?.full_name ||
            payload.user_metadata?.name ||
            (payload.email ? payload.email.split('@')[0] : 'Web User');

        // Auto-provision user Web baru ke public.users saat login JWT valid pertama kali
        if (userRes.rows.length === 0 && /^[0-9a-f-]{36}$/i.test(String(authUserId))) {
            const newCanonicalId = `user_${String(authUserId).replace(/-/g, '').substring(0, 16)}`;
            await db.query(
                `INSERT INTO users (id, discord_user_id, auth_user_id, display_name, role, status, created_at, updated_at)
                 VALUES ($1, $1, $2, $3, 'USER', 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (id) DO NOTHING;`,
                [newCanonicalId, authUserId, displayName]
            );
            await db.query(
                `INSERT INTO user_channels (user_id, channel_type, external_user_id, display_name, is_primary, status, created_at, updated_at)
                 VALUES ($1, 'WEB', $2, $3, TRUE, 'ACTIVE', NOW(), NOW())
                 ON CONFLICT (channel_type, external_user_id) DO NOTHING;`,
                [newCanonicalId, authUserId, displayName]
            );
            userRes = await db.query(
                'SELECT id, role, display_name, status FROM users WHERE auth_user_id::text = $1 OR id = $1 LIMIT 1;',
                [authUserId]
            );
        }

        if (userRes.rows.length > 0) {
            const userRow = userRes.rows[0];
            if (userRow.status === 'BLOCKED' || userRow.role === 'BLOCKED') {
                return res.apiError('FORBIDDEN', 'Akun Anda telah dinonaktifkan', [], 403);
            }
            canonicalUserId = userRow.id;
            role = userRow.role || 'USER';
            displayName = userRow.display_name || displayName;
        }

        // Simpan objek user terverifikasi ke dalam request context
        req.user = {
            id: canonicalUserId,
            auth_user_id: authUserId,
            email: payload.email,
            role,
            displayName,
            rawToken: token,
            sessionId: payload.session_id || null,
        };

        next();
    } catch (err) {
        console.error('❌ [AuthMiddleware] Gagal verifikasi identitas user:', err.message);
        return res.apiError('INTERNAL_ERROR', 'Gagal memproses autentikasi pengguna', [], 500);
    }
}

/**
 * Middleware Autentikasi Opsional (untuk endpoint publik yang dapat membaca info user jika login)
 */
async function optionalAuth(req, res, next) {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
        return authenticateJwt(req, res, next);
    }
    req.user = null;
    next();
}

/**
 * Guard Role: Membatasi endpoint hanya untuk role tertentu (misal: OWNER, ADMIN)
 */
function requireRole(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.apiError('UNAUTHORIZED', 'Autentikasi diperlukan', [], 401);
        }
        if (!allowedRoles.includes(req.user.role)) {
            return res.apiError('FORBIDDEN', `Akses ditolak: role '${req.user.role}' tidak memiliki izin`, [], 403);
        }
        next();
    };
}

module.exports = {
    authenticateJwt,
    optionalAuth,
    requireRole,
    parseJwtPayload,
};
