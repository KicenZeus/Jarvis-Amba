const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORKER_SCRIPT = path.resolve(__dirname, 'python_worker', 'ds_engine.py');
const DEFAULT_TIMEOUT_MS = parseInt(process.env.PYTHON_SANDBOX_TIMEOUT_MS || '45000', 10) || 45000;

function resolvePythonBinary() {
    if (process.env.PYTHON_BIN && fs.existsSync(process.env.PYTHON_BIN)) {
        return process.env.PYTHON_BIN;
    }
    const linuxVenv = '/opt/venv/bin/python3';
    if (fs.existsSync(linuxVenv)) {
        return linuxVenv;
    }
    return process.platform === 'win32' ? 'python' : 'python3';
}

/**
 * Menjalankan ds_engine.py dalam subprocess terisolasi TANPA mewariskan env secrets backend (.env).
 */
async function runDataScienceTask(payload, workspaceDir, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!fs.existsSync(WORKER_SCRIPT)) {
        throw new Error(`Python Data Science worker tidak ditemukan: ${WORKER_SCRIPT}`);
    }

    const pythonBin = resolvePythonBinary();
    const mplConfigDir = path.join(workspaceDir, '.mplconfig');
    fs.mkdirSync(mplConfigDir, { recursive: true });

    // Environment stripping total: JANGAN pernah kirim DATABASE_URL, GEMINI_API_KEY, R2/SUPABASE secrets ke Python worker
    const safeEnv = {
        PATH: process.env.PATH || '/opt/venv/bin:/usr/local/bin:/usr/bin:/bin',
        PYTHONIOENCODING: 'utf-8',
        MPLCONFIGDIR: mplConfigDir,
        MPLBACKEND: 'Agg',
        TMPDIR: workspaceDir,
        TEMP: workspaceDir,
        TMP: workspaceDir,
        WORKSPACE_DIR: workspaceDir,
        HOME: workspaceDir,
        ...(process.platform === 'win32' && process.env.APPDATA ? { APPDATA: process.env.APPDATA } : {}),
        ...(process.platform === 'win32' && process.env.LOCALAPPDATA ? { LOCALAPPDATA: process.env.LOCALAPPDATA } : {}),
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        ...(process.platform === 'win32' && process.env.USERPROFILE ? { USERPROFILE: process.env.USERPROFILE } : {}),
    };

    const fullPayload = {
        ...payload,
        workspace_dir: workspaceDir,
    };

    return new Promise((resolve, reject) => {
        const child = spawn(pythonBin, [WORKER_SCRIPT], {
            cwd: workspaceDir,
            env: safeEnv,
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGKILL');
        }, timeoutMs);

        child.stdout.on('data', (chunk) => {
            if (stdout.length < 1024 * 1024) {
                stdout += chunk.toString('utf8');
            }
        });

        child.stderr.on('data', (chunk) => {
            if (stderr.length < 256 * 1024) {
                stderr += chunk.toString('utf8');
            }
        });

        child.on('error', (err) => {
            clearTimeout(timer);
            reject(new Error(`Gagal menjalankan Python sandbox (${pythonBin}): ${err.message}`));
        });

        child.on('close', (code) => {
            clearTimeout(timer);
            if (timedOut) {
                return reject(new Error(`Eksekusi Python melebihi batas waktu ${Math.round(timeoutMs / 1000)} detik.`));
            }

            try {
                const trimmed = stdout.trim();
                if (!trimmed) {
                    return reject(new Error(`Python worker tidak mengembalikan output. Stderr: ${stderr.slice(0, 400)}`));
                }
                // Ambil baris JSON terakhir (berjaga jika library mencetak warning ke stdout)
                const lines = trimmed.split(/\r?\n/);
                const lastLine = lines[lines.length - 1];
                const parsed = JSON.parse(lastLine);
                if (!parsed.success && code !== 0 && !parsed.error) {
                    parsed.error = stderr.slice(0, 400) || `Exit code ${code}`;
                }
                return resolve(parsed);
            } catch (parseErr) {
                return reject(
                    new Error(`Gagal parsing output Python worker: ${parseErr.message}. Stderr: ${stderr.slice(0, 300)}`)
                );
            }
        });

        child.stdin.write(JSON.stringify(fullPayload));
        child.stdin.end();
    });
}

module.exports = {
    resolvePythonBinary,
    runDataScienceTask,
};
