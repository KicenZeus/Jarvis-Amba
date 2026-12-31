const path = require('path');
const internetToolService = require('./internetToolService');
const storageService = require('./storageService');
const pythonRunnerService = require('./pythonRunnerService');

const DATA_AGENT_TOOLS_DECLARATIONS = [
    {
        name: 'web_search',
        description:
            'Mencari informasi terkini, dokumentasi, fakta, atau link dataset publik di internet melalui Google Search.',
        parameters: {
            type: 'OBJECT',
            properties: {
                query: {
                    type: 'STRING',
                    description: 'Kata kunci pencarian internet (misal: "titanic csv dataset github raw" atau "harga emas hari ini")',
                },
            },
            required: ['query'],
        },
    },
    {
        name: 'fetch_webpage',
        description: 'Membaca konten teks ringkas dari sebuah URL halaman web publik.',
        parameters: {
            type: 'OBJECT',
            properties: {
                url: { type: 'STRING', description: 'URL lengkap http:// atau https:// halaman web yang ingin dibaca' },
            },
            required: ['url'],
        },
    },
    {
        name: 'download_dataset',
        description:
            'Mengunduh file dataset mentah (.csv, .tsv, .xlsx, .json, .parquet, .txt) dari URL internet langsung ke workspace room ini.',
        parameters: {
            type: 'OBJECT',
            properties: {
                url: { type: 'STRING', description: 'URL langsung ke file dataset' },
                filename: { type: 'STRING', description: 'Nama file opsional untuk disimpan di workspace (misal: sales.csv)' },
            },
            required: ['url'],
        },
    },
    {
        name: 'list_workspace_files',
        description: 'Melihat daftar seluruh file dataset, hasil cleaning, grafik PNG, dan model AI yang ada di workspace room ini.',
        parameters: {
            type: 'OBJECT',
            properties: {},
        },
    },
    {
        name: 'inspect_dataset',
        description:
            'Membaca dan menginspeksi isi file dataset (baris, kolom, tipe data, missing values, duplikat, 5 sampel baris, ringkasan numerik) atau file teks.',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file di workspace (misal: data.csv)' },
                as_dataframe: { type: 'BOOLEAN', description: 'Set true jika file .txt ingin dibaca sebagai tabel' },
            },
            required: ['filename'],
        },
    },
    {
        name: 'edit_workspace_file',
        description:
            'Membaca, mengedit teks, mengganti konten, atau melakukan transformasi kustom pandas (python_transform) pada file di workspace.',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file target di workspace' },
                mode: {
                    type: 'STRING',
                    description: 'Mode operasi file',
                    enum: ['read', 'write', 'replace', 'python_transform'],
                },
                content: { type: 'STRING', description: 'Konten baru untuk mode write' },
                target: { type: 'STRING', description: 'Teks lama yang dicari untuk mode replace' },
                replacement: { type: 'STRING', description: 'Teks pengganti untuk mode replace' },
                code: {
                    type: 'STRING',
                    description: 'Kode transformasi pandas pada DataFrame `df` untuk mode python_transform (misal: df["total"] = df["qty"] * df["price"])',
                },
                output_filename: { type: 'STRING', description: 'Nama file output hasil transformasi (opsional)' },
            },
            required: ['filename', 'mode'],
        },
    },
    {
        name: 'clean_dataset',
        description:
            'Membersihkan dataset secara menyeluruh: hapus duplikat, strip spasi, hapus/isi missing values (auto/mean/median/mode/ffill), konversi tipe data, klip outlier IQR, filter baris, atau hapus kolom.',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file dataset sumber di workspace' },
                drop_duplicates: { type: 'BOOLEAN', description: 'Hapus baris duplikat (default true)' },
                strip_whitespace: { type: 'BOOLEAN', description: 'Trim spasi di awal/akhir teks (default true)' },
                fill_missing: {
                    type: 'STRING',
                    description: 'Strategi isi nilai kosong: "auto" (median numerik & modus kategorik), atau biarkan "none" jika ingin hapus baris',
                },
                drop_missing_rows: { type: 'BOOLEAN', description: 'Hapus semua baris yang masih memiliki missing values' },
                drop_missing_col_threshold: {
                    type: 'NUMBER',
                    description: 'Hapus kolom yang persentase missing-nya >= ambang batas ini (misal 0.7 untuk >= 70% kosong)',
                },
                drop_columns: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Daftar nama kolom yang ingin dibuang',
                },
                rename_columns_json: {
                    type: 'STRING',
                    description: 'JSON object pemetaan nama kolom lama ke baru, misal {"col lama":"col_baru"}',
                },
                cast_types_json: {
                    type: 'STRING',
                    description: 'JSON object konversi tipe data kolom, misal {"harga":"float","tanggal":"datetime"}',
                },
                clip_outliers_iqr: { type: 'BOOLEAN', description: 'Winsorize outlier numerik menggunakan metode 1.5*IQR' },
                filter_query: { type: 'STRING', description: 'Ekspresi query pandas opsional, misal "usia > 17"' },
                output_filename: { type: 'STRING', description: 'Nama file dataset bersih yang disimpan (default cleaned_<nama>.csv)' },
            },
            required: ['filename'],
        },
    },
    {
        name: 'run_eda_and_stats',
        description:
            'Melakukan Exploratory Data Analysis (EDA) & analisis statistik lanjut: mean, median, skewness, kurtosis, deteksi outlier IQR, uji normalitas Shapiro-Wilk, korelasi Pearson, serta uji statistik spesifik (ttest_ind, mannwhitney, anova, chi2, pearson, spearman, ols + VIF).',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file dataset di workspace' },
                test_type: {
                    type: 'STRING',
                    description: 'Uji statistik lanjut opsional',
                    enum: ['ttest_ind', 'mannwhitney', 'anova', 'chi2', 'pearson', 'spearman', 'ols'],
                },
                col_a: { type: 'STRING', description: 'Kolom utama / target dependen untuk uji statistik lanjut' },
                col_b: { type: 'STRING', description: 'Kolom kedua / grup pembanding untuk uji statistik lanjut' },
                features: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Daftar kolom fitur prediktor untuk uji OLS',
                },
            },
            required: ['filename'],
        },
    },
    {
        name: 'generate_chart',
        description:
            'Membuat grafik visualisasi data resolusi tinggi (PNG) yang langsung tampil di chat dan dapat diunduh user.',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file dataset sumber di workspace' },
                chart_type: {
                    type: 'STRING',
                    description: 'Jenis grafik visualisasi',
                    enum: ['histogram', 'boxplot', 'scatter', 'heatmap', 'bar', 'countplot', 'line'],
                },
                x_col: { type: 'STRING', description: 'Nama kolom sumbu X' },
                y_col: { type: 'STRING', description: 'Nama kolom sumbu Y (jika diperlukan)' },
                hue_col: { type: 'STRING', description: 'Nama kolom pewarnaan / grup opsional' },
                columns: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Daftar kolom untuk heatmap korelasi',
                },
                title: { type: 'STRING', description: 'Judul grafik' },
                output_filename: { type: 'STRING', description: 'Nama file gambar .png output (opsional)' },
            },
            required: ['filename', 'chart_type'],
        },
    },
    {
        name: 'train_ai_model',
        description:
            'Melatih model AI / Machine Learning anti data-leakage (Pipeline + Cross-Validation + Evaluasi Metrik + Grafik Evaluasi + Export file .joblib). Mendukung Classification, Regression, dan Clustering.',
        parameters: {
            type: 'OBJECT',
            properties: {
                filename: { type: 'STRING', description: 'Nama file dataset pelatihan (disarankan dataset yang sudah dibersihkan)' },
                task_type: {
                    type: 'STRING',
                    description: 'Jenis tugas ML',
                    enum: ['auto', 'classification', 'regression', 'clustering'],
                },
                model_type: {
                    type: 'STRING',
                    description: 'Algoritma model AI',
                    enum: ['auto', 'random_forest', 'gradient_boosting', 'logistic', 'linear', 'ridge', 'svm', 'knn', 'kmeans'],
                },
                target_col: { type: 'STRING', description: 'Nama kolom target yang diprediksi (wajib untuk classification/regression)' },
                feature_cols: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Daftar kolom fitur prediktor (kosongkan untuk memakai semua kolom valid selain target)',
                },
                test_size: { type: 'NUMBER', description: 'Proporsi data uji (default 0.2)' },
                n_clusters: { type: 'INTEGER', description: 'Jumlah cluster untuk kmeans (default 3)' },
                output_filename: { type: 'STRING', description: 'Nama file model .joblib yang disimpan (opsional)' },
            },
            required: ['filename'],
        },
    },
    {
        name: 'predict_with_model',
        description:
            'Menjalankan prediksi menggunakan file model AI (.joblib) yang sudah dilatih pada dataset baru atau data JSON.',
        parameters: {
            type: 'OBJECT',
            properties: {
                model_filename: { type: 'STRING', description: 'Nama file model .joblib di workspace' },
                input_filename: { type: 'STRING', description: 'Nama file CSV/XLSX data baru untuk batch prediction (opsional)' },
                records_json: {
                    type: 'STRING',
                    description: 'JSON array objek fitur untuk prediksi langsung, misal [{"usia":25,"gaji":8000000}]',
                },
            },
            required: ['model_filename'],
        },
    },
];

const AGENT_TOOL_NAMES = new Set(DATA_AGENT_TOOLS_DECLARATIONS.map((t) => t.name));

function safeJsonParse(raw, fallback = null) {
    if (!raw) return fallback;
    if (typeof raw === 'object') return raw;
    try {
        return JSON.parse(raw);
    } catch (_) {
        return fallback;
    }
}

async function ensureDatasetReady(userId, roomId, filename) {
    const clean = storageService.sanitizeFilename(filename);
    const fileRow = await storageService.getWorkspaceFileByName(userId, roomId, clean);
    if (fileRow) {
        const localPath = await storageService.ensureLocalFile(fileRow);
        return { workspaceDir: path.dirname(localPath), actualFilename: path.basename(localPath), fileRow };
    }
    const dir = storageService.getRoomWorkspaceDir(userId, roomId);
    return { workspaceDir: dir, actualFilename: clean, fileRow: null };
}

async function registerGeneratedArtifacts({ userId, roomId, userRole, workspaceDir, candidateFiles }) {
    const registered = [];
    for (const item of candidateFiles) {
        if (!item?.filename) continue;
        try {
            const { fullPath } = storageService.resolveSafeWorkspacePath(userId, roomId, item.filename);
            const saved = await storageService.saveWorkspaceFile({
                userId,
                roomId,
                filename: item.filename,
                localSourcePath: fullPath,
                category: item.category || null,
                userRole,
                metadata: { generated_by: 'jarvis_ds_agent' },
            });
            registered.push({
                file_id: saved.id,
                filename: saved.filename,
                category: saved.category,
                mime_type: saved.mime_type,
                size_bytes: Number(saved.size_bytes),
                storage_provider: saved.storage_provider,
            });
        } catch (err) {
            console.warn(`⚠️ [AgentTool] Gagal mendaftarkan artifact ${item.filename}:`, err.message);
        }
    }
    return registered;
}

/**
 * Mengeksekusi tool Research / Workspace / Data Science / ML
 * Mengembalikan { response, artifacts, extraUsage }
 */
async function executeAgentTool(fnName, args = {}, ctx = {}) {
    const { userId, roomId = null, userRole = 'USER' } = ctx;
    const artifacts = [];
    let extraUsage = null;

    if (fnName === 'web_search') {
        const res = await internetToolService.webSearchGemini(args.query);
        extraUsage = res.usage || null;
        return {
            response: {
                success: true,
                query: res.query,
                summary: res.summary,
                sources: res.sources,
            },
            artifacts,
            extraUsage,
        };
    }

    if (fnName === 'fetch_webpage') {
        const res = await internetToolService.fetchWebpage(args.url);
        return { response: res, artifacts, extraUsage };
    }

    if (fnName === 'download_dataset') {
        const res = await internetToolService.downloadDatasetFromUrl({
            url: args.url,
            userId,
            roomId,
            filename: args.filename || null,
            userRole,
        });
        artifacts.push({
            file_id: res.file_id,
            filename: res.filename,
            category: 'dataset_raw',
            size_bytes: res.size_bytes,
            storage_provider: res.storage_provider,
        });
        return { response: res, artifacts, extraUsage };
    }

    if (fnName === 'list_workspace_files') {
        const files = await storageService.listWorkspaceFiles(userId, roomId);
        return {
            response: {
                success: true,
                count: files.length,
                files: files.map((f) => ({
                    id: f.id,
                    filename: f.filename,
                    category: f.category,
                    size_bytes: Number(f.size_bytes),
                    storage_provider: f.storage_provider,
                    updated_at: f.updated_at,
                })),
            },
            artifacts,
            extraUsage,
        };
    }

    if (fnName === 'inspect_dataset') {
        const { workspaceDir, actualFilename } = await ensureDatasetReady(userId, roomId, args.filename);
        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'inspect_file',
                filename: actualFilename,
                as_dataframe: Boolean(args.as_dataframe),
            },
            workspaceDir
        );
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'edit_workspace_file') {
        const wsDir = storageService.getRoomWorkspaceDir(userId, roomId);
        const { actualFilename, workspaceDir } =
            args.mode === 'write'
                ? { actualFilename: storageService.sanitizeFilename(args.filename), workspaceDir: wsDir }
                : await ensureDatasetReady(userId, roomId, args.filename);

        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'edit_file',
                filename: actualFilename,
                mode: args.mode,
                content: args.content,
                target: args.target,
                replacement: args.replacement,
                code: args.code,
                output_filename: args.output_filename,
            },
            workspaceDir
        );

        if (pyRes.success && pyRes.output_filename) {
            const regs = await registerGeneratedArtifacts({
                userId,
                roomId,
                userRole,
                workspaceDir,
                candidateFiles: [{ filename: pyRes.output_filename, category: args.mode === 'python_transform' ? 'dataset_clean' : null }],
            });
            artifacts.push(...regs);
        }
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'clean_dataset') {
        const { workspaceDir, actualFilename } = await ensureDatasetReady(userId, roomId, args.filename);
        const renameMap = safeJsonParse(args.rename_columns_json, null);
        const castMap = safeJsonParse(args.cast_types_json, null);
        const fillSpec = args.fill_missing === 'none' ? null : (args.fill_missing || 'auto');

        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'clean_data',
                filename: actualFilename,
                drop_duplicates: args.drop_duplicates !== false,
                strip_whitespace: args.strip_whitespace !== false,
                fill_missing: fillSpec,
                drop_missing_rows: Boolean(args.drop_missing_rows),
                drop_missing_col_threshold: args.drop_missing_col_threshold,
                drop_columns: args.drop_columns,
                rename_columns: renameMap,
                cast_types: castMap,
                clip_outliers_iqr: Boolean(args.clip_outliers_iqr),
                filter_query: args.filter_query,
                output_filename: args.output_filename,
            },
            workspaceDir
        );

        if (pyRes.success && pyRes.output_filename) {
            const regs = await registerGeneratedArtifacts({
                userId,
                roomId,
                userRole,
                workspaceDir,
                candidateFiles: [{ filename: pyRes.output_filename, category: 'dataset_clean' }],
            });
            artifacts.push(...regs);
            pyRes.saved_artifacts = regs;
        }
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'run_eda_and_stats') {
        const { workspaceDir, actualFilename } = await ensureDatasetReady(userId, roomId, args.filename);
        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'eda_stats',
                filename: actualFilename,
                test_type: args.test_type,
                col_a: args.col_a,
                col_b: args.col_b,
                features: args.features,
            },
            workspaceDir
        );
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'generate_chart') {
        const { workspaceDir, actualFilename } = await ensureDatasetReady(userId, roomId, args.filename);
        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'visualize',
                filename: actualFilename,
                chart_type: args.chart_type,
                x_col: args.x_col,
                y_col: args.y_col,
                hue_col: args.hue_col,
                columns: args.columns,
                title: args.title,
                output_filename: args.output_filename,
            },
            workspaceDir
        );

        if (pyRes.success && pyRes.output_filename) {
            const regs = await registerGeneratedArtifacts({
                userId,
                roomId,
                userRole,
                workspaceDir,
                candidateFiles: [{ filename: pyRes.output_filename, category: 'chart' }],
            });
            artifacts.push(...regs);
            pyRes.saved_artifacts = regs;
        }
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'train_ai_model') {
        const { workspaceDir, actualFilename } = await ensureDatasetReady(userId, roomId, args.filename);
        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'train_model',
                filename: actualFilename,
                task_type: args.task_type || 'auto',
                model_type: args.model_type || 'auto',
                target_col: args.target_col,
                feature_cols: args.feature_cols,
                test_size: args.test_size || 0.2,
                n_clusters: args.n_clusters || 3,
                output_filename: args.output_filename,
            },
            workspaceDir,
            60000
        );

        if (pyRes.success) {
            const regs = await registerGeneratedArtifacts({
                userId,
                roomId,
                userRole,
                workspaceDir,
                candidateFiles: [
                    { filename: pyRes.output_model_filename, category: 'model' },
                    { filename: pyRes.output_data_filename, category: 'dataset_clean' },
                    { filename: pyRes.output_chart_filename, category: 'chart' },
                ],
            });
            artifacts.push(...regs);
            pyRes.saved_artifacts = regs;
        }
        return { response: pyRes, artifacts, extraUsage };
    }

    if (fnName === 'predict_with_model') {
        const { workspaceDir, actualFilename: modelFile } = await ensureDatasetReady(userId, roomId, args.model_filename);
        let inputActual = null;
        if (args.input_filename) {
            const inp = await ensureDatasetReady(userId, roomId, args.input_filename);
            inputActual = inp.actualFilename;
        }
        const records = safeJsonParse(args.records_json, null);

        const pyRes = await pythonRunnerService.runDataScienceTask(
            {
                action: 'predict_model',
                model_filename: modelFile,
                input_filename: inputActual,
                records,
            },
            workspaceDir
        );

        if (pyRes.success && pyRes.output_filename) {
            const regs = await registerGeneratedArtifacts({
                userId,
                roomId,
                userRole,
                workspaceDir,
                candidateFiles: [{ filename: pyRes.output_filename, category: 'dataset_clean' }],
            });
            artifacts.push(...regs);
            pyRes.saved_artifacts = regs;
        }
        return { response: pyRes, artifacts, extraUsage };
    }

    return {
        response: { success: false, error: `Agent tool "${fnName}" tidak dikenal.` },
        artifacts,
        extraUsage,
    };
}

module.exports = {
    DATA_AGENT_TOOLS_DECLARATIONS,
    AGENT_TOOL_NAMES,
    executeAgentTool,
};
