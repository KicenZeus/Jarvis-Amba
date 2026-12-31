const express = require('express');
const multer = require('multer');
const path = require('path');
const fsp = require('fs/promises');
const router = express.Router();

const { authenticateJwt } = require('../../../middleware/authMiddleware');
const storageService = require('../../../storageService');
const db = require('../../../db');

const ALLOWED_UPLOAD_EXTS = new Set(['.csv', '.tsv', '.xlsx', '.xls', '.json', '.parquet', '.txt', '.md']);

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: storageService.MAX_FILE_BYTES,
    },
});

router.use(authenticateJwt);

/**
 * GET /api/v1/workspace/status
 */
router.get('/status', async (req, res) => {
    try {
        const usageRes = await db.query(
            `SELECT COUNT(*)::int AS file_count, COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes
             FROM workspace_files WHERE user_id = $1;`,
            [req.user.id]
        );
        return res.apiSuccess({
            provider: storageService.isR2Enabled() ? 'R2' : 'LOCAL',
            r2Enabled: storageService.isR2Enabled(),
            fileCount: usageRes.rows[0]?.file_count || 0,
            totalBytes: Number(usageRes.rows[0]?.total_bytes || 0),
            maxFileMb: Math.round(storageService.MAX_FILE_BYTES / (1024 * 1024)),
        });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * GET /api/v1/workspace/files?room_id=123
 */
router.get('/files', async (req, res) => {
    try {
        const rawRoomId = req.query.room_id ? String(req.query.room_id).trim() : null;
        const roomId = rawRoomId && /^[0-9a-f-]{36}$/i.test(rawRoomId) ? rawRoomId : null;
        const files = await storageService.listWorkspaceFiles(req.user.id, roomId);
        return res.apiSuccess({
            files,
            provider: storageService.isR2Enabled() ? 'R2' : 'LOCAL',
        });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

/**
 * POST /api/v1/workspace/upload
 */
router.post('/upload', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.apiError('VALIDATION_ERROR', 'File wajib dilampirkan pada field "file".', ['file'], 400);
        }

        const ext = path.extname(req.file.originalname || '').toLowerCase();
        if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
            return res.apiError(
                'UNSUPPORTED_FILE',
                `Format file "${ext || '(tanpa ekstensi)'}" belum didukung. Gunakan CSV, TSV, XLSX, XLS, JSON, Parquet, TXT, atau MD.`,
                ['file'],
                400
            );
        }

        const rawRoomId = req.body?.room_id ? String(req.body.room_id).trim() : null;
        const roomId = rawRoomId && /^[0-9a-f-]{36}$/i.test(rawRoomId) ? rawRoomId : null;
        if (roomId) {
            const roomCheck = await db.query(
                `SELECT id FROM chat_rooms WHERE id = $1 AND user_id = $2 LIMIT 1;`,
                [roomId, req.user.id]
            );
            if (roomCheck.rows.length === 0) {
                return res.apiError('NOT_FOUND', 'Room percakapan tidak ditemukan.', ['room_id'], 404);
            }
        }

        const saved = await storageService.saveWorkspaceFile({
            userId: req.user.id,
            roomId,
            filename: req.file.originalname,
            buffer: req.file.buffer,
            category: 'dataset_raw',
            mimeType: req.file.mimetype,
            userRole: req.user.role,
            metadata: { uploaded_via: 'web_chat' },
        });

        return res.apiSuccess({ file: saved }, {}, 201);
    } catch (err) {
        return res.apiError('UPLOAD_ERROR', err.message, [], err.statusCode || 500);
    }
});

/**
 * GET /api/v1/workspace/files/:id/download
 */
router.get('/files/:id/download', async (req, res) => {
    try {
        const fileRow = await storageService.getWorkspaceFileById(req.params.id, req.user.id);
        if (!fileRow) {
            return res.apiError('NOT_FOUND', 'File workspace tidak ditemukan.', [], 404);
        }

        const localPath = await storageService.ensureLocalFile(fileRow);
        const buf = await fsp.readFile(localPath);
        const isInline = req.query.inline === '1' || req.query.inline === 'true';

        res.setHeader('Content-Type', fileRow.mime_type || 'application/octet-stream');
        res.setHeader(
            'Content-Disposition',
            `${isInline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(fileRow.filename)}"`
        );
        return res.send(buf);
    } catch (err) {
        return res.apiError('DOWNLOAD_ERROR', err.message, [], 500);
    }
});

/**
 * DELETE /api/v1/workspace/files/:id
 */
router.delete('/files/:id', async (req, res) => {
    try {
        const deleted = await storageService.deleteWorkspaceFile(req.params.id, req.user.id);
        if (!deleted) {
            return res.apiError('NOT_FOUND', 'File workspace tidak ditemukan.', [], 404);
        }
        return res.apiSuccess({ deletedId: deleted.id, filename: deleted.filename });
    } catch (err) {
        return res.apiError('INTERNAL_ERROR', err.message, [], 500);
    }
});

module.exports = router;
