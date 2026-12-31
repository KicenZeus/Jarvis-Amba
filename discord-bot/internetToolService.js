const dns = require('dns').promises;
const net = require('net');
const path = require('path');
const { URL } = require('url');
const storageService = require('./storageService');

const MAX_FETCH_BYTES = 2 * 1024 * 1024; // 2 MB untuk webpage HTML/teks
const ALLOWED_DATASET_EXTS = new Set(['.csv', '.tsv', '.xlsx', '.xls', '.json', '.parquet', '.txt']);

/**
 * Mengecek apakah sebuah IPv4/IPv6 termasuk alamat privat, loopback, atau link-local (Anti-SSRF)
 */
function isPrivateOrBlockedIp(ip) {
    if (!ip) return true;
    let cleanIp = ip.toLowerCase().trim();
    if (cleanIp.startsWith('::ffff:')) {
        cleanIp = cleanIp.slice(7);
    }

    if (net.isIPv4(cleanIp)) {
        const parts = cleanIp.split('.').map(Number);
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true; // link-local & cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
        if (a === 192 && b === 168) return true; // RFC1918
        if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
        if (a >= 224) return true; // Multicast & reserved
        return false;
    }

    if (net.isIPv6(cleanIp)) {
        if (cleanIp === '::1' || cleanIp === '::') return true;
        if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) return true; // ULA
        if (cleanIp.startsWith('fe80:') || cleanIp.startsWith('ff')) return true; // Link-local / Multicast
        return false;
    }

    return true;
}

/**
 * Validasi URL publik yang aman (mencegah SSRF ke localhost, cloud metadata, dan jaringan internal)
 */
async function validateSafePublicUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(String(rawUrl || '').trim());
    } catch (_) {
        throw new Error('URL tidak valid.');
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Hanya protokol http:// dan https:// yang diizinkan.');
    }

    const host = parsed.hostname.toLowerCase();
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === 'metadata.google.internal'
    ) {
        throw new Error(`Akses ke host internal "${host}" ditolak demi keamanan.`);
    }

    if (net.isIP(host)) {
        if (isPrivateOrBlockedIp(host)) {
            throw new Error(`Akses ke IP privat/lokal "${host}" ditolak demi keamanan.`);
        }
        return parsed.toString();
    }

    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
        throw new Error(`Host "${host}" tidak dapat di-resolve.`);
    }
    for (const rec of records) {
        if (isPrivateOrBlockedIp(rec.address)) {
            throw new Error(`Host "${host}" mengarah ke IP internal (${rec.address}) dan diblokir.`);
        }
    }

    return parsed.toString();
}

/**
 * Fetch aman mengikuti redirect secara manual agar setiap hop tetap lolos SSRF Guard
 */
async function safeFetchWithRedirects(rawUrl, maxBytes, maxRedirects = 4) {
    let currentUrl = await validateSafePublicUrl(rawUrl);

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const res = await fetch(currentUrl, {
            method: 'GET',
            redirect: 'manual',
            headers: {
                'User-Agent': 'Jarvis-Agent/3.1 (+https://github.com/KicenZeus/Jarvis-Amba)',
                Accept: '*/*',
            },
            signal: AbortSignal.timeout(25000),
        });

        if ([301, 302, 303, 307, 308].includes(res.status)) {
            const loc = res.headers.get('location');
            if (!loc) throw new Error('Redirect tanpa header Location.');
            const nextUrl = new URL(loc, currentUrl).toString();
            currentUrl = await validateSafePublicUrl(nextUrl);
            continue;
        }

        if (!res.ok) {
            throw new Error(`HTTP ${res.status} saat mengakses ${currentUrl}`);
        }

        const contentLen = parseInt(res.headers.get('content-length') || '0', 10);
        if (contentLen > maxBytes) {
            throw new Error(`Ukuran respons melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`);
        }

        const reader = res.body?.getReader ? res.body.getReader() : null;
        let buffer;
        if (reader) {
            const chunks = [];
            let received = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                received += value.length;
                if (received > maxBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error(`Unduhan dibatalkan: ukuran melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`);
                }
                chunks.push(Buffer.from(value));
            }
            buffer = Buffer.concat(chunks);
        } else {
            const arrBuf = await res.arrayBuffer();
            if (arrBuf.byteLength > maxBytes) {
                throw new Error(`Ukuran melebihi batas ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`);
            }
            buffer = Buffer.from(arrBuf);
        }

        return {
            finalUrl: currentUrl,
            contentType: res.headers.get('content-type') || '',
            contentDisposition: res.headers.get('content-disposition') || '',
            buffer,
        };
    }

    throw new Error('Terlalu banyak redirect.');
}

/**
 * 1. Pencarian Internet menggunakan Gemini API Google Search Grounding (tanpa API key tambahan)
 */
async function webSearchGemini(query, maxResults = 5) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
    }
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
        throw new Error('Kata kunci pencarian (query) tidak boleh kosong.');
    }

    const searchModel = process.env.GEMINI_SEARCH_MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${searchModel}:generateContent?key=${apiKey}`;

    const body = {
        contents: [
            {
                role: 'user',
                parts: [
                    {
                        text: `Cari informasi terbaru dan akurat di internet mengenai: "${cleanQuery}".
Berikan ringkasan poin-poin penting yang faktual, sebutkan link/URL dataset atau sumber relevan jika ada, dan prioritaskan URL file langsung (.csv/.json/.xlsx/GitHub raw) jika pengguna mencari dataset.`,
                    },
                ],
            },
        ],
        tools: [{ google_search: {} }],
        generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 1024,
        },
    };

    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
    });

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Gemini Search Grounding gagal (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const cand = data.candidates?.[0] || {};
    const summaryText = (cand.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();

    const chunks = cand.groundingMetadata?.groundingChunks || [];
    const sources = [];
    const seen = new Set();
    for (const ch of chunks) {
        const uri = ch.web?.uri;
        const title = ch.web?.title || uri;
        if (uri && !seen.has(uri)) {
            seen.add(uri);
            sources.push({ title, url: uri });
            if (sources.length >= maxResults) break;
        }
    }

    const usageMeta = data.usageMetadata || {};
    return {
        success: true,
        query: cleanQuery,
        summary: summaryText || 'Pencarian selesai tanpa ringkasan teks.',
        sources,
        usage: {
            promptTokens: usageMeta.promptTokenCount || 0,
            completionTokens: usageMeta.candidatesTokenCount || 0,
            totalTokens: usageMeta.totalTokenCount || 0,
        },
    };
}

/**
 * 2. Mengambil konten teks bersih dari halaman web publik
 */
async function fetchWebpage(url) {
    const { finalUrl, contentType, buffer } = await safeFetchWithRedirects(url, MAX_FETCH_BYTES);
    let raw = buffer.toString('utf8');

    if (contentType.includes('html') || /<html|<body|<head/i.test(raw)) {
        raw = raw
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    return {
        success: true,
        url: finalUrl,
        contentType,
        charLength: raw.length,
        excerpt: raw.slice(0, 7500),
        truncated: raw.length > 7500,
    };
}

/**
 * 3. Mengunduh dataset dari URL publik dan menyimpannya ke workspace room user
 */
async function downloadDatasetFromUrl({ url, userId, roomId = null, filename = null, userRole = 'USER' }) {
    const { finalUrl, contentType, contentDisposition, buffer } = await safeFetchWithRedirects(
        url,
        storageService.MAX_FILE_BYTES
    );

    // Tentukan nama file
    let inferredName = filename;
    if (!inferredName && contentDisposition) {
        const m = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
        if (m && m[1]) inferredName = decodeURIComponent(m[1]);
    }
    if (!inferredName) {
        const u = new URL(finalUrl);
        inferredName = path.basename(u.pathname) || '';
    }
    if (!inferredName || !path.extname(inferredName)) {
        if (contentType.includes('json')) inferredName = `dataset_${Date.now()}.json`;
        else if (contentType.includes('spreadsheetml') || contentType.includes('excel')) inferredName = `dataset_${Date.now()}.xlsx`;
        else inferredName = `dataset_${Date.now()}.csv`;
    }

    const cleanName = storageService.sanitizeFilename(inferredName);
    const ext = path.extname(cleanName).toLowerCase();

    if (ext === '.html' || (contentType.includes('text/html') && !ALLOWED_DATASET_EXTS.has(ext))) {
        throw new Error(
            `URL mengembalikan halaman HTML bukan file dataset mentah. Gunakan URL file langsung (mis. GitHub raw CSV/JSON) atau cari tautan file aslinya.`
        );
    }

    if (!ALLOWED_DATASET_EXTS.has(ext)) {
        throw new Error(`Ekstensi file "${ext}" tidak didukung sebagai dataset (hanya CSV, TSV, XLSX, XLS, JSON, Parquet, TXT).`);
    }

    const saved = await storageService.saveWorkspaceFile({
        userId,
        roomId,
        filename: cleanName,
        buffer,
        category: 'dataset_raw',
        sourceUrl: finalUrl,
        userRole,
        metadata: { downloaded_from: finalUrl, content_type: contentType },
    });

    return {
        success: true,
        file_id: saved.id,
        filename: saved.filename,
        size_bytes: Number(saved.size_bytes),
        storage_provider: saved.storage_provider,
        local_path: saved.localPath,
        source_url: finalUrl,
    };
}

module.exports = {
    validateSafePublicUrl,
    webSearchGemini,
    fetchWebpage,
    downloadDatasetFromUrl,
};
