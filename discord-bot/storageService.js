const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const db = require('./db');

const WORKSPACE_ROOT = path.resolve(process.env.WORKSPACE_ROOT || path.join(__dirname, 'workspaces'));
const MAX_FILE_BYTES = (parseInt(process.env.WORKSPACE_MAX_FILE_MB || '25', 10) || 25) * 1024 * 1024;
const MAX_USER_BYTES = (parseInt(process.env.WORKSPACE_MAX_USER_MB || '150', 10) || 150) * 1024 * 1024;
const LOCAL_TTL_HOURS = parseInt(process.env.WORKSPACE_LOCAL_TTL_HOURS || '72', 10) || 72;
const R2_TTL_DAYS = parseInt(process.env.WORKSPACE_R2_TTL_DAYS || '30', 10) || 30;

function getR2Config() {
    const endpoint = process.env.R2_ENDPOINT || process.env.S3_ENDPOINT || '';
    const bucket = process.env.R2_BUCKET || process.env.S3_BUCKET || '';
    const accessKeyId = process.env.R2_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '';
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || '';
    const region = process.env.R2_REGION || process.env.S3_REGION || 'auto';

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
        return null;
    }
    return {
        endpoint: endpoint.replace(/\/+$/, ''),
        bucket,
        accessKeyId,
        secretAccessKey,
        region,
    };
}

let cachedS3Client = null;
let cachedS3Sig = '';

function getS3Client() {
    const cfg = getR2Config();
    if (!cfg) return null;
    const sig = `${cfg.endpoint}|${cfg.bucket}|${cfg.accessKeyId}`;
    if (!cachedS3Client || cachedS3Sig !== sig) {
        cachedS3Client = new S3Client({
            region: cfg.region,
            endpoint: cfg.endpoint,
            credentials: {
                accessKeyId: cfg.accessKeyId,
                secretAccessKey: cfg.secretAccessKey,
            },
            forcePathStyle: true,
        });
        cachedS3Sig = sig;
    }
    return { client: cachedS3Client, bucket: cfg.bucket };
}

function isR2Enabled() {
    return Boolean(getR2Config());
}

function safeSegment(raw, fallback = 'default') {
    const cleaned = String(raw ?? fallback)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '_')
        .replace(/^_+|_+$/g, '');
    return cleaned || fallback;
}

function sanitizeFilename(rawName, fallback = 'file.dat') {
    const base = path.basename(String(rawName || fallback));
    const cleaned = base
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/\.{2,}/g, '.');
    if (!cleaned || cleaned === '.' || cleaned === '..') {
        return fallback;
    }
    return cleaned.slice(0, 180);
}

function getRoomWorkspaceDir(userId, roomId = null) {
    const uSeg = safeSegment(userId, 'anon');
    const rSeg = roomId ? `room_${safeSegment(roomId)}` : 'shared';
    const dir = path.resolve(WORKSPACE_ROOT, uSeg, rSeg);
    if (!dir.startsWith(WORKSPACE_ROOT + path.sep) && dir !== WORKSPACE_ROOT) {
        throw new Error('Path workspace tidak valid.');
    }
    return dir;
}

function resolveSafeWorkspacePath(userId, roomId, filename) {
    const dir = getRoomWorkspaceDir(userId, roomId);
    const safeName = sanitizeFilename(filename);
    const fullPath = path.resolve(dir, safeName);
    if (!fullPath.startsWith(dir + path.sep)) {
        throw new Error('Akses path di luar workspace ditolak.');
    }
    return { dir, safeName, fullPath };
}

function inferMimeType(filename) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    const map = {
        '.csv': 'text/csv; charset=utf-8',
        '.tsv': 'text/tab-separated-values; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.xls': 'application/vnd.ms-excel',
        '.parquet': 'application/vnd.apache.parquet',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.svg': 'image/svg+xml',
        '.joblib': 'application/octet-stream',
        '.pkl': 'application/octet-stream',
        '.md': 'text/markdown; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
    };
    return map[ext] || 'application/octet-stream';
}

function inferCategory(filename, explicitCategory = null) {
    if (explicitCategory && ['dataset_raw', 'dataset_clean', 'chart', 'model', 'report', 'other'].includes(explicitCategory)) {
        return explicitCategory;
    }
    const lower = String(filename || '').toLowerCase();
    const ext = path.extname(lower);
    if (['.png', '.jpg', '.jpeg', '.svg'].includes(ext)) return 'chart';
    if (['.joblib', '.pkl'].includes(ext)) return 'model';
    if (['.md', '.txt', '.html'].includes(ext)) return 'report';
    if (lower.includes('clean') || lower.includes('bersih') || lower.includes('pred')) return 'dataset_clean';
    if (['.csv', '.tsv', '.xlsx', '.xls', '.json', '.parquet'].includes(ext)) return 'dataset_raw';
    return 'other';
}

async function checkUserStorageQuota(userId, incomingBytes = 0, userRole = 'USER') {
    if (incomingBytes > MAX_FILE_BYTES) {
        const err = new Error(`Ukuran file melebihi batas maksimum ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)} MB.`);
        err.statusCode = 413;
        throw err;
    }
    const isPrivileged = ['OWNER', 'ADMIN'].includes(String(userRole || '').toUpperCase());
    const cap = isPrivileged ? MAX_USER_BYTES * 3 : MAX_USER_BYTES;
    const res = await db.query(
        `SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM workspace_files WHERE user_id = $1;`,
        [userId]
    );
    const current = Number(res.rows[0]?.total_bytes || 0);
    if (current + incomingBytes > cap) {
        const err = new Error(
            `Kuota penyimpanan workspace penuh (${(current / (1024 * 1024)).toFixed(1)} / ${(cap / (1024 * 1024)).toFixed(0)} MB). Hapus file lama terlebih dahulu.`
        );
        err.statusCode = 413;
        throw err;
    }
}

async function streamToBuffer(stream) {
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
}

/**
 * Menyimpan file (dari buffer atau path lokal yang sudah dibuat Python) ke local workspace + Cloudflare R2 (jika aktif) + DB metadata.
 */
async function saveWorkspaceFile({
    userId,
    roomId = null,
    filename,
    buffer = null,
    localSourcePath = null,
    category = null,
    mimeType = null,
    sourceUrl = null,
    metadata = {},
    userRole = 'USER',
}) {
    const { dir, safeName, fullPath } = resolveSafeWorkspacePath(userId, roomId, filename);
    await fsp.mkdir(dir, { recursive: true });

    let fileBuf = buffer;
    if (!fileBuf && localSourcePath) {
        fileBuf = await fsp.readFile(localSourcePath);
    }
    if (!fileBuf) {
        throw new Error('Tidak ada konten file untuk disimpan.');
    }

    await checkUserStorageQuota(userId, fileBuf.length, userRole);

    if (localSourcePath !== fullPath) {
        await fsp.writeFile(fullPath, fileBuf);
    }

    const finalMime = mimeType || inferMimeType(safeName);
    const finalCat = inferCategory(safeName, category);
    const uniqSuffix = crypto.randomBytes(4).toString('hex');
    const r2Key = `jarvis/${safeSegment(userId)}/${roomId ? `room_${safeSegment(roomId)}` : 'shared'}/${Date.now()}_${uniqSuffix}_${safeName}`;

    let storageProvider = 'LOCAL';
    let storedKey = fullPath;

    const s3 = getS3Client();
    if (s3) {
        try {
            await s3.client.send(
                new PutObjectCommand({
                    Bucket: s3.bucket,
                    Key: r2Key,
                    Body: fileBuf,
                    ContentType: finalMime,
                })
            );
            storageProvider = 'R2';
            storedKey = r2Key;
        } catch (r2Err) {
            console.warn('⚠️ [Storage] Gagal upload ke Cloudflare R2, fallback ke LOCAL:', r2Err.message);
        }
    }

    const expiresAt =
        storageProvider === 'R2'
            ? new Date(Date.now() + R2_TTL_DAYS * 24 * 3600 * 1000)
            : new Date(Date.now() + LOCAL_TTL_HOURS * 3600 * 1000);

    // Replace existing metadata row with same (user_id, room_id, filename) to avoid clutter
    const existingRes = await db.query(
        `SELECT id, storage_provider, stored_key
         FROM workspace_files
         WHERE user_id = $1 AND room_id IS NOT DISTINCT FROM $2::uuid AND filename = $3
         LIMIT 1;`,
        [userId, roomId || null, safeName]
    );

    if (existingRes.rows.length > 0) {
        const old = existingRes.rows[0];
        if (old.storage_provider === 'R2' && old.stored_key !== storedKey && s3) {
            await s3.client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: old.stored_key })).catch(() => {});
        }
        const upd = await db.query(
            `UPDATE workspace_files
             SET stored_key = $2,
                 mime_type = $3,
                 size_bytes = $4,
                 category = $5,
                 storage_provider = $6,
                 source_url = COALESCE($7, source_url),
                 metadata = $8::jsonb,
                 expires_at = $9,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *;`,
            [
                old.id,
                storedKey,
                finalMime,
                fileBuf.length,
                finalCat,
                storageProvider,
                sourceUrl,
                JSON.stringify({ ...metadata, local_path: fullPath }),
                expiresAt,
            ]
        );
        return { ...upd.rows[0], localPath: fullPath };
    }

    const ins = await db.query(
        `INSERT INTO workspace_files (
            user_id, room_id, filename, stored_key, mime_type, size_bytes, category, storage_provider, source_url, metadata, expires_at, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, NOW(), NOW())
         RETURNING *;`,
        [
            userId,
            roomId || null,
            safeName,
            storedKey,
            finalMime,
            fileBuf.length,
            finalCat,
            storageProvider,
            sourceUrl,
            JSON.stringify({ ...metadata, local_path: fullPath }),
            expiresAt,
        ]
    );
    return { ...ins.rows[0], localPath: fullPath };
}

/**
 * Memastikan file tersedia di disk lokal (jika hilang karena redeploy & ada di R2, unduh ulang ke cache lokal).
 */
async function ensureLocalFile(fileRow) {
    const { fullPath, dir } = resolveSafeWorkspacePath(fileRow.user_id, fileRow.room_id, fileRow.filename);
    if (fs.existsSync(fullPath)) {
        return fullPath;
    }

    if (fileRow.storage_provider === 'R2' && fileRow.stored_key) {
        const s3 = getS3Client();
        if (s3) {
            const resp = await s3.client.send(
                new GetObjectCommand({
                    Bucket: s3.bucket,
                    Key: fileRow.stored_key,
                })
            );
            const buf = await streamToBuffer(resp.Body);
            await fsp.mkdir(dir, { recursive: true });
            await fsp.writeFile(fullPath, buf);
            return fullPath;
        }
    }

    throw new Error(`File "${fileRow.filename}" tidak ditemukan di storage lokal maupun cloud.`);
}

async function listWorkspaceFiles(userId, roomId = null) {
    const params = [userId];
    let sql = `SELECT id, user_id, room_id, filename, mime_type, size_bytes, category, storage_provider, source_url, metadata, expires_at, created_at, updated_at
               FROM workspace_files
               WHERE user_id = $1 `;
    if (roomId && /^[0-9a-f-]{36}$/i.test(String(roomId))) {
        sql += `AND (room_id = $2::uuid OR room_id IS NULL) `;
        params.push(String(roomId));
    }
    sql += `ORDER BY updated_at DESC LIMIT 100;`;
    const res = await db.query(sql, params);
    return res.rows;
}

async function getWorkspaceFileById(fileId, userId) {
    const res = await db.query(
        `SELECT * FROM workspace_files WHERE id = $1 AND user_id = $2 LIMIT 1;`,
        [parseInt(fileId, 10), userId]
    );
    return res.rows[0] || null;
}

async function getWorkspaceFileByName(userId, roomId, filename) {
    const safeName = sanitizeFilename(filename);
    const validRoom = roomId && /^[0-9a-f-]{36}$/i.test(String(roomId)) ? String(roomId) : null;
    const res = await db.query(
        `SELECT *
         FROM workspace_files
         WHERE user_id = $1
           AND (filename = $2 OR LOWER(filename) = LOWER($2))
           AND ($3::uuid IS NULL OR room_id = $3::uuid OR room_id IS NULL)
         ORDER BY CASE WHEN room_id = $3::uuid THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1;`,
        [userId, safeName, validRoom]
    );
    return res.rows[0] || null;
}

async function deleteWorkspaceFile(fileId, userId) {
    const fileRow = await getWorkspaceFileById(fileId, userId);
    if (!fileRow) return null;

    if (fileRow.storage_provider === 'R2' && fileRow.stored_key) {
        const s3 = getS3Client();
        if (s3) {
            await s3.client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: fileRow.stored_key })).catch(() => {});
        }
    }

    try {
        const { fullPath } = resolveSafeWorkspacePath(fileRow.user_id, fileRow.room_id, fileRow.filename);
        if (fs.existsSync(fullPath)) {
            await fsp.unlink(fullPath);
        }
    } catch (_) {}

    await db.query(`DELETE FROM workspace_files WHERE id = $1 AND user_id = $2;`, [fileRow.id, userId]);
    return fileRow;
}

async function cleanupExpiredWorkspaceFiles() {
    const expRes = await db.query(
        `SELECT id, user_id, room_id, filename, storage_provider, stored_key
         FROM workspace_files
         WHERE expires_at IS NOT NULL AND expires_at < NOW()
         LIMIT 200;`
    );
    let removed = 0;
    const s3 = getS3Client();
    for (const row of expRes.rows) {
        try {
            if (row.storage_provider === 'R2' && row.stored_key && s3) {
                await s3.client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: row.stored_key })).catch(() => {});
            }
            const { fullPath } = resolveSafeWorkspacePath(row.user_id, row.room_id, row.filename);
            if (fs.existsSync(fullPath)) {
                await fsp.unlink(fullPath).catch(() => {});
            }
            await db.query(`DELETE FROM workspace_files WHERE id = $1;`, [row.id]);
            removed++;
        } catch (_) {}
    }
    return removed;
}

module.exports = {
    WORKSPACE_ROOT,
    MAX_FILE_BYTES,
    isR2Enabled,
    sanitizeFilename,
    getRoomWorkspaceDir,
    resolveSafeWorkspacePath,
    saveWorkspaceFile,
    ensureLocalFile,
    listWorkspaceFiles,
    getWorkspaceFileById,
    getWorkspaceFileByName,
    deleteWorkspaceFile,
    cleanupExpiredWorkspaceFiles,
};
