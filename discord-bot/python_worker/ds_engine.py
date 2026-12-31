import ast
import json
import os
import sys
import traceback
from pathlib import Path

# Set resource limits on Linux containers (Railway) to avoid OOM crashes
try:
    import resource
    # Cap virtual memory to ~768 MB and CPU time to 45s
    resource.setrlimit(resource.RLIMIT_CPU, (45, 45))
except Exception:
    pass

import joblib
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from scipy import stats
from sklearn.cluster import KMeans
from sklearn.compose import ColumnTransformer
from sklearn.decomposition import PCA
from sklearn.ensemble import (
    GradientBoostingClassifier,
    GradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
    silhouette_score,
)
from sklearn.model_selection import cross_val_score, train_test_split
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import SVC, SVR

try:
    import statsmodels.api as sm
    from statsmodels.stats.outliers_influence import variance_inflation_factor
    HAS_STATSMODELS = True
except Exception:
    HAS_STATSMODELS = False


def resolve_safe_path(workspace_dir: str, filename: str) -> Path:
    base = Path(workspace_dir).resolve()
    clean_name = Path(str(filename or '')).name
    if not clean_name or clean_name in ('.', '..'):
        raise ValueError('Nama file tidak valid.')
    target = (base / clean_name).resolve()
    if base not in target.parents and target != base:
        raise ValueError('Akses path di luar workspace ditolak.')
    return target


def to_json_safe(obj):
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating,)):
        val = float(obj)
        return None if (np.isnan(val) or np.isinf(val)) else round(val, 6)
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    if isinstance(obj, (pd.Timestamp,)):
        return obj.isoformat()
    if isinstance(obj, float):
        return None if (np.isnan(obj) or np.isinf(obj)) else round(obj, 6)
    if isinstance(obj, dict):
        return {str(k): to_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [to_json_safe(x) for x in obj]
    if pd.isna(obj):
        return None
    return obj


def load_dataframe(file_path: Path) -> pd.DataFrame:
    if not file_path.exists():
        raise FileNotFoundError(f'File "{file_path.name}" tidak ditemukan di workspace.')
    ext = file_path.suffix.lower()
    if ext == '.csv':
        try:
            return pd.read_csv(file_path)
        except UnicodeDecodeError:
            return pd.read_csv(file_path, encoding='latin-1')
    if ext == '.tsv' or ext == '.txt':
        return pd.read_csv(file_path, sep=None, engine='python')
    if ext in ('.xlsx', '.xls'):
        return pd.read_excel(file_path)
    if ext == '.json':
        try:
            return pd.read_json(file_path)
        except ValueError:
            return pd.read_json(file_path, lines=True)
    if ext == '.parquet':
        return pd.read_parquet(file_path)
    raise ValueError(f'Ekstensi file "{ext}" tidak didukung sebagai dataset.')


def save_dataframe(df: pd.DataFrame, out_path: Path):
    ext = out_path.suffix.lower()
    if ext in ('.xlsx', '.xls'):
        df.to_excel(out_path, index=False)
    elif ext == '.json':
        df.to_json(out_path, orient='records', indent=2)
    elif ext == '.tsv':
        df.to_csv(out_path, sep='\t', index=False)
    else:
        df.to_csv(out_path, index=False)


def validate_safe_python_ast(code_str: str):
    """AST validator to block dangerous imports, dunder access, eval/exec, file/OS calls."""
    tree = ast.parse(code_str, mode='exec')
    forbidden_names = {
        'eval', 'exec', 'compile', '__import__', 'open', 'input', 'breakpoint',
        'globals', 'locals', 'vars', 'getattr', 'setattr', 'delattr', 'os', 'sys',
        'subprocess', 'socket', 'shutil', 'pathlib', 'ctypes', 'requests', 'urllib',
    }
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            raise ValueError('Import modul eksternal dilarang dalam sandbox transform.')
        if isinstance(node, ast.Name) and node.id in forbidden_names:
            raise ValueError(f'Simbol "{node.id}" tidak diizinkan dalam sandbox transform.')
        if isinstance(node, ast.Attribute) and str(node.attr).startswith('__'):
            raise ValueError(f'Akses atribut dunder "{node.attr}" ditolak.')


def validate_safe_query(expr: str):
    lower = str(expr or '').lower()
    if any(tok in lower for tok in ['__', 'import', 'eval', 'exec', 'open(', 'os.', 'sys.', '@']):
        raise ValueError('Ekspresi filter mengandung kata kunci tidak aman.')


def action_inspect_file(payload):
    ws = payload['workspace_dir']
    target = resolve_safe_path(ws, payload['filename'])
    ext = target.suffix.lower()

    if ext in ('.txt', '.md') and not payload.get('as_dataframe'):
        text = target.read_text(encoding='utf-8', errors='replace')
        return {
            'success': True,
            'action': 'inspect_file',
            'file_type': 'text',
            'filename': target.name,
            'size_bytes': target.stat().st_size,
            'line_count': len(text.splitlines()),
            'excerpt': text[:6000],
            'truncated': len(text) > 6000,
        }

    df = load_dataframe(target)
    missing_counts = df.isna().sum().to_dict()
    dtypes = {str(k): str(v) for k, v in df.dtypes.items()}
    numeric_cols = df.select_dtypes(include=[np.number]).columns.tolist()

    desc = {}
    if numeric_cols:
        desc_df = df[numeric_cols].describe().T[['count', 'mean', 'std', 'min', '50%', 'max']]
        desc = desc_df.to_dict(orient='index')

    return to_json_safe({
        'success': True,
        'action': 'inspect_file',
        'file_type': 'tabular',
        'filename': target.name,
        'size_bytes': target.stat().st_size,
        'rows': int(df.shape[0]),
        'columns': int(df.shape[1]),
        'column_names': [str(c) for c in df.columns],
        'dtypes': dtypes,
        'missing_values': missing_counts,
        'missing_total': int(df.isna().sum().sum()),
        'duplicate_rows': int(df.duplicated().sum()),
        'sample_head': df.head(5).to_dict(orient='records'),
        'numeric_summary': desc,
    })


def action_edit_file(payload):
    ws = payload['workspace_dir']
    target = resolve_safe_path(ws, payload['filename'])
    mode = str(payload.get('mode') or 'write').lower()

    if mode == 'read':
        text = target.read_text(encoding='utf-8', errors='replace')
        return {
            'success': True,
            'filename': target.name,
            'content': text[:8000],
            'truncated': len(text) > 8000,
        }

    if mode == 'write':
        content = str(payload.get('content', ''))
        target.write_text(content, encoding='utf-8')
        return {'success': True, 'output_filename': target.name, 'bytes': target.stat().st_size}

    if mode == 'replace':
        old_text = str(payload.get('target', ''))
        new_text = str(payload.get('replacement', ''))
        raw = target.read_text(encoding='utf-8')
        if old_text not in raw:
            raise ValueError('Teks target yang ingin diganti tidak ditemukan di file.')
        updated = raw.replace(old_text, new_text)
        target.write_text(updated, encoding='utf-8')
        return {'success': True, 'output_filename': target.name, 'bytes': target.stat().st_size}

    if mode == 'python_transform':
        code_str = str(payload.get('code') or '')
        if not code_str.strip():
            raise ValueError('Parameter "code" wajib diisi untuk mode python_transform.')
        validate_safe_python_ast(code_str)
        df = load_dataframe(target)
        out_name = payload.get('output_filename') or f'edited_{target.stem}.csv'
        out_path = resolve_safe_path(ws, out_name)
        safe_builtins = {
            'len': len, 'range': range, 'min': min, 'max': max, 'sum': sum,
            'abs': abs, 'round': round, 'int': int, 'float': float, 'str': str,
            'bool': bool, 'list': list, 'dict': dict, 'set': set, 'tuple': tuple,
            'sorted': sorted, 'enumerate': enumerate, 'zip': zip,
        }
        env_ns = {'__builtins__': safe_builtins, 'df': df.copy(), 'pd': pd, 'np': np}
        exec(compile(code_str, '<sandbox_transform>', 'exec'), env_ns, env_ns)
        result_df = env_ns.get('df')
        if not isinstance(result_df, pd.DataFrame):
            raise ValueError('Transformasi harus menyisakan DataFrame pada variabel `df`.')
        save_dataframe(result_df, out_path)
        return to_json_safe({
            'success': True,
            'output_filename': out_path.name,
            'rows_before': int(df.shape[0]),
            'rows_after': int(result_df.shape[0]),
            'cols_after': int(result_df.shape[1]),
            'sample_head': result_df.head(5).to_dict(orient='records'),
        })

    raise ValueError(f'Mode edit_file "{mode}" tidak dikenal.')


def action_clean_data(payload):
    ws = payload['workspace_dir']
    src = resolve_safe_path(ws, payload['filename'])
    df = load_dataframe(src)

    rows_before, cols_before = df.shape
    missing_before = int(df.isna().sum().sum())
    dup_before = int(df.duplicated().sum())
    steps_log = []

    if payload.get('rename_columns') and isinstance(payload['rename_columns'], dict):
        df = df.rename(columns=payload['rename_columns'])
        steps_log.append(f"rename_columns({len(payload['rename_columns'])})")

    if payload.get('drop_columns'):
        drop_cols = [c for c in payload['drop_columns'] if c in df.columns]
        if drop_cols:
            df = df.drop(columns=drop_cols)
            steps_log.append(f"drop_columns({drop_cols})")

    col_thresh = payload.get('drop_missing_col_threshold')
    if col_thresh is not None:
        thresh_ratio = float(col_thresh)
        high_na_cols = [c for c in df.columns if df[c].isna().mean() >= thresh_ratio]
        if high_na_cols:
            df = df.drop(columns=high_na_cols)
            steps_log.append(f"drop_high_na_cols({high_na_cols})")

    if payload.get('strip_whitespace', True):
        obj_cols = df.select_dtypes(include=['object', 'string']).columns
        for c in obj_cols:
            df[c] = df[c].apply(lambda x: x.strip() if isinstance(x, str) else x)
        if len(obj_cols) > 0:
            steps_log.append('strip_whitespace')

    if payload.get('drop_duplicates', True):
        before_d = len(df)
        df = df.drop_duplicates()
        if len(df) != before_d:
            steps_log.append(f'drop_duplicates(-{before_d - len(df)} rows)')

    if payload.get('cast_types') and isinstance(payload['cast_types'], dict):
        for col, dtype_str in payload['cast_types'].items():
            if col not in df.columns:
                continue
            dt = str(dtype_str).lower()
            if dt in ('int', 'int64'):
                df[col] = pd.to_numeric(df[col], errors='coerce').astype('Int64')
            elif dt in ('float', 'float64', 'number', 'numeric'):
                df[col] = pd.to_numeric(df[col], errors='coerce')
            elif dt in ('datetime', 'date'):
                df[col] = pd.to_datetime(df[col], errors='coerce')
            elif dt in ('str', 'string'):
                df[col] = df[col].astype(str)
            elif dt in ('bool', 'boolean'):
                df[col] = df[col].astype(bool)
        steps_log.append('cast_types')

    fill_spec = payload.get('fill_missing', 'auto')
    if fill_spec == 'auto':
        for c in df.columns:
            if df[c].isna().any():
                if pd.api.types.is_numeric_dtype(df[c]):
                    med = df[c].median()
                    if pd.notna(med):
                        df[c] = df[c].fillna(med)
                else:
                    modes = df[c].mode(dropna=True)
                    if not modes.empty:
                        df[c] = df[c].fillna(modes.iloc[0])
        steps_log.append('fill_missing(auto_median_mode)')
    elif isinstance(fill_spec, dict):
        for col, strat in fill_spec.items():
            if col not in df.columns:
                continue
            s = str(strat).lower()
            if s == 'mean' and pd.api.types.is_numeric_dtype(df[col]):
                df[col] = df[col].fillna(df[col].mean())
            elif s == 'median' and pd.api.types.is_numeric_dtype(df[col]):
                df[col] = df[col].fillna(df[col].median())
            elif s == 'mode':
                modes = df[col].mode(dropna=True)
                if not modes.empty:
                    df[col] = df[col].fillna(modes.iloc[0])
            elif s == 'ffill':
                df[col] = df[col].ffill()
            elif s == 'bfill':
                df[col] = df[col].bfill()
            else:
                df[col] = df[col].fillna(strat)
        steps_log.append('fill_missing(custom)')

    if payload.get('drop_missing_rows'):
        before_r = len(df)
        df = df.dropna()
        steps_log.append(f'drop_missing_rows(-{before_r - len(df)} rows)')

    if payload.get('clip_outliers_iqr'):
        clip_target = payload['clip_outliers_iqr']
        cols = (
            df.select_dtypes(include=[np.number]).columns.tolist()
            if clip_target is True
            else [c for c in clip_target if c in df.columns and pd.api.types.is_numeric_dtype(df[c])]
        )
        for c in cols:
            q1 = df[c].quantile(0.25)
            q3 = df[c].quantile(0.75)
            iqr = q3 - q1
            if pd.notna(iqr) and iqr > 0:
                df[c] = df[c].clip(lower=q1 - 1.5 * iqr, upper=q3 + 1.5 * iqr)
        if cols:
            steps_log.append(f'clip_outliers_iqr({len(cols)} cols)')

    if payload.get('filter_query'):
        q = str(payload['filter_query'])
        validate_safe_query(q)
        df = df.query(q)
        steps_log.append(f'filter_query({q})')

    out_name = payload.get('output_filename') or f'cleaned_{src.stem}.csv'
    out_path = resolve_safe_path(ws, out_name)
    save_dataframe(df, out_path)

    return to_json_safe({
        'success': True,
        'action': 'clean_data',
        'source_filename': src.name,
        'output_filename': out_path.name,
        'steps_applied': steps_log,
        'before': {'rows': int(rows_before), 'columns': int(cols_before), 'missing': missing_before, 'duplicates': dup_before},
        'after': {'rows': int(df.shape[0]), 'columns': int(df.shape[1]), 'missing': int(df.isna().sum().sum()), 'duplicates': int(df.duplicated().sum())},
        'sample_head': df.head(5).to_dict(orient='records'),
    })


def action_eda_stats(payload):
    ws = payload['workspace_dir']
    src = resolve_safe_path(ws, payload['filename'])
    df = load_dataframe(src)

    numeric_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    cat_cols = [c for c in df.columns if c not in numeric_cols]

    numeric_profile = {}
    for c in numeric_cols[:25]:
        s = df[c].dropna()
        if s.empty:
            continue
        q1, q3 = float(s.quantile(0.25)), float(s.quantile(0.75))
        iqr = q3 - q1
        outliers = int(((s < q1 - 1.5 * iqr) | (s > q3 + 1.5 * iqr)).sum()) if iqr > 0 else 0
        shapiro_p = None
        if 3 <= len(s) <= 5000:
            try:
                _, p_val = stats.shapiro(s.sample(min(len(s), 2000), random_state=42))
                shapiro_p = float(p_val)
            except Exception:
                pass
        numeric_profile[str(c)] = {
            'count': int(len(s)),
            'mean': float(s.mean()),
            'std': float(s.std()) if len(s) > 1 else 0.0,
            'min': float(s.min()),
            'median': float(s.median()),
            'max': float(s.max()),
            'skewness': float(s.skew()) if len(s) > 2 else 0.0,
            'kurtosis': float(s.kurtosis()) if len(s) > 3 else 0.0,
            'iqr_outliers': outliers,
            'shapiro_p_value': shapiro_p,
            'is_normal_alpha05': (shapiro_p > 0.05) if shapiro_p is not None else None,
        }

    cat_profile = {}
    for c in cat_cols[:15]:
        vc = df[c].astype(str).value_counts().head(5)
        cat_profile[str(c)] = {
            'unique_count': int(df[c].nunique(dropna=True)),
            'missing_count': int(df[c].isna().sum()),
            'top_values': {str(k): int(v) for k, v in vc.items()},
        }

    top_correlations = []
    if len(numeric_cols) >= 2:
        corr = df[numeric_cols].corr(method='pearson')
        pairs = []
        cols = corr.columns
        for i in range(len(cols)):
            for j in range(i + 1, len(cols)):
                val = corr.iloc[i, j]
                if pd.notna(val):
                    pairs.append((abs(val), str(cols[i]), str(cols[j]), float(val)))
        pairs.sort(reverse=True)
        for _, a, b, val in pairs[:10]:
            top_correlations.append({'col_a': a, 'col_b': b, 'pearson_r': val})

    # Optional advanced statistical test
    stat_test_result = None
    test_type = str(payload.get('test_type') or '').lower().strip()
    col_a = payload.get('col_a')
    col_b = payload.get('col_b')

    if test_type and col_a in df.columns:
        if test_type in ('ttest_ind', 'mannwhitney', 'anova') and col_b in df.columns:
            # col_a = numeric value, col_b = categorical grouping
            groups = [g[col_a].dropna().values for _, g in df.groupby(col_b) if len(g[col_a].dropna()) >= 2]
            if test_type == 'ttest_ind' and len(groups) >= 2:
                stat_v, p_v = stats.ttest_ind(groups[0], groups[1], equal_var=False)
                stat_test_result = {'test': 'Welch t-test', 'statistic': float(stat_v), 'p_value': float(p_v), 'significant_005': bool(p_v < 0.05)}
            elif test_type == 'mannwhitney' and len(groups) >= 2:
                stat_v, p_v = stats.mannwhitneyu(groups[0], groups[1])
                stat_test_result = {'test': 'Mann-Whitney U', 'statistic': float(stat_v), 'p_value': float(p_v), 'significant_005': bool(p_v < 0.05)}
            elif test_type == 'anova' and len(groups) >= 2:
                stat_v, p_v = stats.f_oneway(*groups)
                stat_test_result = {'test': 'One-Way ANOVA', 'statistic': float(stat_v), 'p_value': float(p_v), 'significant_005': bool(p_v < 0.05)}
        elif test_type == 'chi2' and col_b in df.columns:
            ct = pd.crosstab(df[col_a], df[col_b])
            stat_v, p_v, dof, _ = stats.chi2_contingency(ct)
            stat_test_result = {'test': 'Chi-Square Independence', 'statistic': float(stat_v), 'p_value': float(p_v), 'dof': int(dof), 'significant_005': bool(p_v < 0.05)}
        elif test_type in ('pearson', 'spearman') and col_b in df.columns:
            sub = df[[col_a, col_b]].dropna()
            fn = stats.pearsonr if test_type == 'pearson' else stats.spearmanr
            stat_v, p_v = fn(sub[col_a], sub[col_b])
            stat_test_result = {'test': f'{test_type.title()} Correlation', 'corr': float(stat_v), 'p_value': float(p_v), 'significant_005': bool(p_v < 0.05)}
        elif test_type == 'ols' and HAS_STATSMODELS:
            features = payload.get('features') or [c for c in numeric_cols if c != col_a][:8]
            features = [f for f in features if f in df.columns and f != col_a]
            if features:
                sub = df[[col_a] + features].dropna()
                X = sm.add_constant(sub[features].astype(float))
                y = sub[col_a].astype(float)
                ols_fit = sm.OLS(y, X).fit()
                vifs = {}
                if len(features) >= 2:
                    X_vals = X.values
                    for idx, fname in enumerate(X.columns):
                        if fname != 'const':
                            try:
                                vifs[str(fname)] = float(variance_inflation_factor(X_vals, idx))
                            except Exception:
                                pass
                stat_test_result = {
                    'test': 'OLS Regression',
                    'target': col_a,
                    'r_squared': float(ols_fit.rsquared),
                    'adj_r_squared': float(ols_fit.rsquared_adj),
                    'f_pvalue': float(ols_fit.f_pvalue) if ols_fit.f_pvalue is not None else None,
                    'aic': float(ols_fit.aic),
                    'params': {str(k): float(v) for k, v in ols_fit.params.items()},
                    'pvalues': {str(k): float(v) for k, v in ols_fit.pvalues.items()},
                    'vif': vifs,
                }

    return to_json_safe({
        'success': True,
        'action': 'eda_stats',
        'filename': src.name,
        'shape': {'rows': int(df.shape[0]), 'columns': int(df.shape[1])},
        'numeric_profile': numeric_profile,
        'categorical_profile': cat_profile,
        'top_correlations': top_correlations,
        'statistical_test': stat_test_result,
    })


def setup_chart_style():
    plt.style.use('dark_background')
    plt.rcParams.update({
        'figure.facecolor': '#0f172a',
        'axes.facecolor': '#1e293b',
        'axes.edgecolor': '#334155',
        'axes.labelcolor': '#e2e8f0',
        'xtick.color': '#94a3b8',
        'ytick.color': '#94a3b8',
        'text.color': '#f8fafc',
        'grid.color': '#334155',
        'grid.alpha': 0.5,
    })


def action_visualize(payload):
    ws = payload['workspace_dir']
    src = resolve_safe_path(ws, payload['filename'])
    df = load_dataframe(src)

    chart_type = str(payload.get('chart_type') or 'histogram').lower()
    x_col = payload.get('x_col')
    y_col = payload.get('y_col')
    hue_col = payload.get('hue_col')
    title = payload.get('title') or f'{chart_type.title()} - {src.stem}'
    out_name = payload.get('output_filename') or f'chart_{chart_type}_{src.stem}.png'
    if not out_name.lower().endswith('.png'):
        out_name += '.png'
    out_path = resolve_safe_path(ws, out_name)

    if len(df) > 50000 and chart_type in ('scatter', 'pairplot', 'boxplot'):
        df_plot = df.sample(50000, random_state=42)
    else:
        df_plot = df

    setup_chart_style()
    fig, ax = plt.subplots(figsize=(9, 5.2), dpi=160)

    numeric_cols = df_plot.select_dtypes(include=[np.number]).columns.tolist()

    if chart_type == 'heatmap':
        cols = payload.get('columns') or numeric_cols[:12]
        cols = [c for c in cols if c in df_plot.columns]
        if len(cols) < 2:
            raise ValueError('Heatmap membutuhkan minimal 2 kolom numerik.')
        corr = df_plot[cols].corr()
        sns.heatmap(corr, annot=len(cols) <= 10, fmt='.2f', cmap='coolwarm', center=0, ax=ax, cbar=True)
    elif chart_type == 'histogram':
        target_x = x_col if x_col in df_plot.columns else (numeric_cols[0] if numeric_cols else None)
        if not target_x:
            raise ValueError('Tidak ada kolom numerik untuk histogram.')
        sns.histplot(data=df_plot, x=target_x, hue=hue_col if hue_col in df_plot.columns else None, kde=True, color='#6366f1', ax=ax)
    elif chart_type == 'boxplot':
        target_y = y_col if y_col in df_plot.columns else (x_col if x_col in df_plot.columns else (numeric_cols[0] if numeric_cols else None))
        if not target_y:
            raise ValueError('Kolom numerik untuk boxplot tidak ditemukan.')
        if x_col in df_plot.columns and x_col != target_y:
            sns.boxplot(data=df_plot, x=x_col, y=target_y, ax=ax, palette='viridis')
        else:
            sns.boxplot(data=df_plot, y=target_y, ax=ax, color='#6366f1')
    elif chart_type == 'scatter':
        if x_col not in df_plot.columns or y_col not in df_plot.columns:
            if len(numeric_cols) >= 2:
                x_col, y_col = numeric_cols[0], numeric_cols[1]
            else:
                raise ValueError('Scatter membutuhkan x_col dan y_col.')
        sns.scatterplot(data=df_plot, x=x_col, y=y_col, hue=hue_col if hue_col in df_plot.columns else None, palette='cool', alpha=0.8, ax=ax)
    elif chart_type in ('bar', 'countplot'):
        target_x = x_col if x_col in df_plot.columns else df_plot.columns[0]
        if y_col and y_col in df_plot.columns and pd.api.types.is_numeric_dtype(df_plot[y_col]):
            grouped = df_plot.groupby(target_x)[y_col].mean().sort_values(ascending=False).head(15)
            grouped.plot(kind='bar', color='#6366f1', ax=ax)
            ax.set_ylabel(f'Mean {y_col}')
        else:
            top_cats = df_plot[target_x].astype(str).value_counts().head(15)
            top_cats.plot(kind='bar', color='#6366f1', ax=ax)
            ax.set_ylabel('Count')
    elif chart_type == 'line':
        target_y = y_col if y_col in df_plot.columns else (numeric_cols[0] if numeric_cols else None)
        if not target_y:
            raise ValueError('Kolom Y numerik untuk line chart tidak ditemukan.')
        if x_col and x_col in df_plot.columns:
            sns.lineplot(data=df_plot, x=x_col, y=target_y, hue=hue_col if hue_col in df_plot.columns else None, color='#818cf8', ax=ax)
        else:
            ax.plot(df_plot[target_y].values, color='#818cf8')
            ax.set_ylabel(target_y)
    else:
        raise ValueError(f'Jenis grafik "{chart_type}" belum didukung.')

    ax.set_title(title, fontsize=12, fontweight='bold', pad=12)
    ax.grid(True, linestyle='--', alpha=0.35)
    plt.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)

    return to_json_safe({
        'success': True,
        'action': 'visualize',
        'chart_type': chart_type,
        'output_filename': out_path.name,
        'size_bytes': out_path.stat().st_size,
        'title': title,
    })


def extract_feature_importances(pipeline, numeric_features, cat_features):
    try:
        pre = pipeline.named_steps['preprocessor']
        model = pipeline.named_steps['model']
        feat_names = list(numeric_features)
        if cat_features:
            ohe = pre.named_transformers_['cat'].named_steps['onehot']
            feat_names.extend(list(ohe.get_feature_names_out(cat_features)))

        if hasattr(model, 'feature_importances_'):
            vals = model.feature_importances_
        elif hasattr(model, 'coef_'):
            coef = model.coef_
            vals = np.abs(coef[0]) if coef.ndim > 1 else np.abs(coef)
        else:
            return []

        pairs = sorted(zip(feat_names, vals), key=lambda x: float(x[1]), reverse=True)[:12]
        return [{'feature': str(k), 'importance': float(v)} for k, v in pairs]
    except Exception:
        return []


def action_train_model(payload):
    ws = payload['workspace_dir']
    src = resolve_safe_path(ws, payload['filename'])
    df = load_dataframe(src)

    task_type = str(payload.get('task_type') or 'auto').lower()
    model_type = str(payload.get('model_type') or 'auto').lower()
    target_col = payload.get('target_col')
    feature_cols = payload.get('feature_cols')
    test_size = float(payload.get('test_size') or 0.2)
    out_model_name = payload.get('output_filename') or f'model_{src.stem}.joblib'
    if not out_model_name.lower().endswith('.joblib'):
        out_model_name += '.joblib'
    out_model_path = resolve_safe_path(ws, out_model_name)

    # Clustering branch (no target_col required)
    if task_type == 'clustering' or (not target_col and model_type == 'kmeans'):
        n_clusters = int(payload.get('n_clusters') or 3)
        use_cols = [c for c in (feature_cols or df.select_dtypes(include=[np.number]).columns.tolist()) if c in df.columns]
        if len(use_cols) < 2:
            raise ValueError('Clustering membutuhkan minimal 2 kolom fitur numerik.')
        X = df[use_cols].copy()
        pipe = Pipeline([
            ('imputer', SimpleImputer(strategy='median')),
            ('scaler', StandardScaler()),
            ('model', KMeans(n_clusters=n_clusters, n_init=10, random_state=42)),
        ])
        labels = pipe.fit_predict(X)
        sil = float(silhouette_score(pipe[:-1].transform(X), labels)) if len(set(labels)) > 1 and len(X) > n_clusters else None
        df_out = df.copy()
        df_out['cluster'] = labels
        clustered_csv = resolve_safe_path(ws, f'clustered_{src.stem}.csv')
        df_out.to_csv(clustered_csv, index=False)

        # PCA 2D scatter visualization
        pca = PCA(n_components=2, random_state=42)
        coords = pca.fit_transform(pipe[:-1].transform(X))
        setup_chart_style()
        fig, ax = plt.subplots(figsize=(8, 5), dpi=160)
        sns.scatterplot(x=coords[:, 0], y=coords[:, 1], hue=labels, palette='tab10', ax=ax)
        ax.set_title(f'KMeans Clustering (k={n_clusters}) - PCA 2D', fontweight='bold')
        ax.set_xlabel('PCA 1')
        ax.set_ylabel('PCA 2')
        plt.tight_layout()
        chart_path = resolve_safe_path(ws, f'chart_clusters_{src.stem}.png')
        fig.savefig(chart_path, dpi=160)
        plt.close(fig)

        joblib.dump({'pipeline': pipe, 'task_type': 'clustering', 'features': use_cols}, out_model_path)
        return to_json_safe({
            'success': True,
            'action': 'train_model',
            'task_type': 'clustering',
            'model_type': 'kmeans',
            'n_clusters': n_clusters,
            'silhouette_score': sil,
            'cluster_counts': pd.Series(labels).value_counts().to_dict(),
            'output_model_filename': out_model_path.name,
            'output_data_filename': clustered_csv.name,
            'output_chart_filename': chart_path.name,
        })

    if not target_col or target_col not in df.columns:
        raise ValueError(f'Kolom target "{target_col}" tidak ditemukan di dataset.')

    df_clean = df.dropna(subset=[target_col]).copy()
    if len(df_clean) < 15:
        raise ValueError('Minimal diperlukan 15 baris data berlabel untuk melatih model AI.')

    if not feature_cols:
        feature_cols = [c for c in df_clean.columns if c != target_col]
    else:
        feature_cols = [c for c in feature_cols if c in df_clean.columns and c != target_col]

    if not feature_cols:
        raise ValueError('Tidak ada kolom fitur yang valid untuk pelatihan.')

    X = df_clean[feature_cols].copy()
    y = df_clean[target_col]

    if task_type == 'auto':
        if not pd.api.types.is_numeric_dtype(y) or y.nunique() <= 15:
            task_type = 'classification'
        else:
            task_type = 'regression'

    numeric_features = X.select_dtypes(include=[np.number]).columns.tolist()
    cat_features = [c for c in feature_cols if c not in numeric_features]

    # Limit ultra-high-cardinality text/ID columns automatically
    filtered_cat = [c for c in cat_features if X[c].nunique(dropna=True) <= 50]
    dropped_high_card = [c for c in cat_features if c not in filtered_cat]
    cat_features = filtered_cat
    used_features = numeric_features + cat_features
    X = X[used_features]

    if not used_features:
        raise ValueError('Semua kolom fitur memiliki kardinalitas terlalu tinggi atau tidak valid.')

    transformers = []
    if numeric_features:
        transformers.append(('num', Pipeline([('imputer', SimpleImputer(strategy='median')), ('scaler', StandardScaler())]), numeric_features))
    if cat_features:
        transformers.append(('cat', Pipeline([('imputer', SimpleImputer(strategy='most_frequent')), ('onehot', OneHotEncoder(handle_unknown='ignore', max_categories=25))]), cat_features))

    preprocessor = ColumnTransformer(transformers=transformers, remainder='drop')

    if task_type == 'classification':
        strat = y if y.value_counts().min() >= 2 else None
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=test_size, random_state=42, stratify=strat)
        if model_type in ('auto', 'random_forest'):
            est = RandomForestClassifier(n_estimators=150, max_depth=12, random_state=42, n_jobs=1)
            chosen = 'random_forest'
        elif model_type == 'logistic':
            est = LogisticRegression(max_iter=1000, random_state=42)
            chosen = 'logistic'
        elif model_type == 'gradient_boosting':
            est = GradientBoostingClassifier(random_state=42)
            chosen = 'gradient_boosting'
        elif model_type == 'svm':
            est = SVC(probability=True, random_state=42)
            chosen = 'svm'
        elif model_type == 'knn':
            est = KNeighborsClassifier(n_neighbors=min(5, len(X_train)))
            chosen = 'knn'
        else:
            est = RandomForestClassifier(n_estimators=150, random_state=42, n_jobs=1)
            chosen = 'random_forest'

        pipe = Pipeline([('preprocessor', preprocessor), ('model', est)])
        pipe.fit(X_train, y_train)
        y_pred = pipe.predict(X_test)

        acc = float(accuracy_score(y_test, y_pred))
        f1 = float(f1_score(y_test, y_pred, average='weighted', zero_division=0))
        prec = float(precision_score(y_test, y_pred, average='weighted', zero_division=0))
        rec = float(recall_score(y_test, y_pred, average='weighted', zero_division=0))
        cm = confusion_matrix(y_test, y_pred).tolist()

        roc = None
        if len(pipe.classes_) == 2 and hasattr(pipe, 'predict_proba'):
            try:
                probs = pipe.predict_proba(X_test)[:, 1]
                roc = float(roc_auc_score(y_test, probs))
            except Exception:
                pass

        cv_folds = min(5, max(2, int(y_train.value_counts().min()))) if len(X_train) >= 20 else 0
        cv_mean = None
        if cv_folds >= 2:
            try:
                cv_mean = float(cross_val_score(pipe, X_train, y_train, cv=cv_folds, scoring='accuracy').mean())
            except Exception:
                pass

        metrics = {
            'accuracy': acc,
            'f1_weighted': f1,
            'precision_weighted': prec,
            'recall_weighted': rec,
            'roc_auc': roc,
            'cv_accuracy_mean': cv_mean,
            'confusion_matrix': cm,
            'classes': [str(c) for c in pipe.classes_],
        }

        # Plot Confusion Matrix
        setup_chart_style()
        fig, ax = plt.subplots(figsize=(6.5, 5), dpi=160)
        sns.heatmap(cm, annot=True, fmt='d', cmap='Blues', xticklabels=metrics['classes'], yticklabels=metrics['classes'], ax=ax)
        ax.set_title(f'Confusion Matrix ({chosen}) - Acc: {acc:.2%}', fontweight='bold')
        ax.set_xlabel('Predicted')
        ax.set_ylabel('Actual')
        plt.tight_layout()
        chart_path = resolve_safe_path(ws, f'chart_eval_{src.stem}.png')
        fig.savefig(chart_path, dpi=160)
        plt.close(fig)
    else:
        X_train, X_test, y_train, y_test = train_test_split(X, y.astype(float), test_size=test_size, random_state=42)
        if model_type in ('auto', 'random_forest'):
            est = RandomForestRegressor(n_estimators=150, max_depth=12, random_state=42, n_jobs=1)
            chosen = 'random_forest'
        elif model_type == 'linear':
            est = LinearRegression()
            chosen = 'linear'
        elif model_type == 'ridge':
            est = Ridge(alpha=1.0)
            chosen = 'ridge'
        elif model_type == 'gradient_boosting':
            est = GradientBoostingRegressor(random_state=42)
            chosen = 'gradient_boosting'
        elif model_type == 'svm':
            est = SVR()
            chosen = 'svm'
        elif model_type == 'knn':
            est = KNeighborsRegressor(n_neighbors=min(5, len(X_train)))
            chosen = 'knn'
        else:
            est = RandomForestRegressor(n_estimators=150, random_state=42, n_jobs=1)
            chosen = 'random_forest'

        pipe = Pipeline([('preprocessor', preprocessor), ('model', est)])
        pipe.fit(X_train, y_train)
        y_pred = pipe.predict(X_test)

        rmse = float(np.sqrt(mean_squared_error(y_test, y_pred)))
        mae = float(mean_absolute_error(y_test, y_pred))
        r2 = float(r2_score(y_test, y_pred))

        cv_mean = None
        if len(X_train) >= 20:
            try:
                cv_mean = float(cross_val_score(pipe, X_train, y_train, cv=min(5, len(X_train) // 4), scoring='r2').mean())
            except Exception:
                pass

        metrics = {'r2': r2, 'rmse': rmse, 'mae': mae, 'cv_r2_mean': cv_mean}

        setup_chart_style()
        fig, ax = plt.subplots(figsize=(7, 5), dpi=160)
        ax.scatter(y_test, y_pred, color='#6366f1', alpha=0.75)
        lims = [min(float(y_test.min()), float(y_pred.min())), max(float(y_test.max()), float(y_pred.max()))]
        ax.plot(lims, lims, '--', color='#f43f5e', linewidth=1.5)
        ax.set_title(f'Actual vs Predicted ({chosen}) - R2: {r2:.3f}', fontweight='bold')
        ax.set_xlabel('Actual')
        ax.set_ylabel('Predicted')
        ax.grid(True, linestyle='--', alpha=0.35)
        plt.tight_layout()
        chart_path = resolve_safe_path(ws, f'chart_eval_{src.stem}.png')
        fig.savefig(chart_path, dpi=160)
        plt.close(fig)

    feat_imp = extract_feature_importances(pipe, numeric_features, cat_features)
    joblib.dump({
        'pipeline': pipe,
        'task_type': task_type,
        'model_type': chosen,
        'target_col': target_col,
        'features': used_features,
    }, out_model_path)

    return to_json_safe({
        'success': True,
        'action': 'train_model',
        'task_type': task_type,
        'model_type': chosen,
        'target_col': target_col,
        'features_used': used_features,
        'dropped_high_cardinality': dropped_high_card,
        'train_rows': int(len(X_train)),
        'test_rows': int(len(X_test)),
        'metrics': metrics,
        'top_feature_importances': feat_imp,
        'output_model_filename': out_model_path.name,
        'output_chart_filename': chart_path.name,
    })


def action_predict_model(payload):
    ws = payload['workspace_dir']
    model_path = resolve_safe_path(ws, payload['model_filename'])
    if not model_path.exists():
        raise FileNotFoundError(f'Model "{model_path.name}" tidak ditemukan.')

    bundle = joblib.load(model_path)
    pipe = bundle['pipeline']
    req_features = bundle['features']

    if payload.get('input_filename'):
        in_path = resolve_safe_path(ws, payload['input_filename'])
        df_in = load_dataframe(in_path)
        missing_cols = [c for c in req_features if c not in df_in.columns]
        if missing_cols:
            raise ValueError(f'Kolom fitur tidak lengkap pada data input: {missing_cols}')
        preds = pipe.predict(df_in[req_features])
        df_out = df_in.copy()
        df_out['prediction'] = preds
        out_csv = resolve_safe_path(ws, f'predictions_{in_path.stem}.csv')
        df_out.to_csv(out_csv, index=False)
        return to_json_safe({
            'success': True,
            'action': 'predict_model',
            'model_filename': model_path.name,
            'rows_predicted': int(len(df_out)),
            'output_filename': out_csv.name,
            'sample_predictions': df_out.head(10).to_dict(orient='records'),
        })

    records = payload.get('records')
    if not isinstance(records, list) or len(records) == 0:
        raise ValueError('Berikan "records" (array objek fitur) atau "input_filename" CSV untuk melakukan prediksi.')

    df_rec = pd.DataFrame(records)
    for col in req_features:
        if col not in df_rec.columns:
            df_rec[col] = np.nan
    preds = pipe.predict(df_rec[req_features])
    probs = None
    if hasattr(pipe, 'predict_proba'):
        try:
            probs = pipe.predict_proba(df_rec[req_features]).tolist()
        except Exception:
            pass

    return to_json_safe({
        'success': True,
        'action': 'predict_model',
        'model_filename': model_path.name,
        'predictions': list(preds),
        'probabilities': probs,
    })


ACTIONS = {
    'inspect_file': action_inspect_file,
    'edit_file': action_edit_file,
    'clean_data': action_clean_data,
    'eda_stats': action_eda_stats,
    'visualize': action_visualize,
    'train_model': action_train_model,
    'predict_model': action_predict_model,
}


def main():
    raw_in = sys.stdin.read()
    try:
        payload = json.loads(raw_in)
        action = payload.get('action')
        if action not in ACTIONS:
            raise ValueError(f'Aksi "{action}" tidak dikenal.')
        result = ACTIONS[action](payload)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        err_payload = {
            'success': False,
            'error': str(exc),
            'trace': traceback.format_exc(limit=2),
        }
        print(json.dumps(err_payload, ensure_ascii=False))
        sys.exit(1)


if __name__ == '__main__':
    main()
