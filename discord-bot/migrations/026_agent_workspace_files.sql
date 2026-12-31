-- ==============================================================================
-- Migration: 026_agent_workspace_files.sql
-- Description: Metadata file workspace per user & chat room (Dataset, Cleaned,
--              Charts PNG, Trained AI Models .joblib) dengan penyimpanan
--              Cloudflare R2 (S3-compatible) + cache lokal + Auto-TTL
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.workspace_files (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    room_id UUID NULL REFERENCES public.chat_rooms(id) ON DELETE SET NULL,
    filename VARCHAR(255) NOT NULL,
    stored_key TEXT NOT NULL,
    mime_type VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    category VARCHAR(32) NOT NULL DEFAULT 'other'
        CHECK (category IN ('dataset_raw', 'dataset_clean', 'chart', 'model', 'report', 'other')),
    storage_provider VARCHAR(16) NOT NULL DEFAULT 'LOCAL'
        CHECK (storage_provider IN ('R2', 'LOCAL')),
    source_url TEXT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    expires_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_files_user_room
    ON public.workspace_files(user_id, room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_files_expires
    ON public.workspace_files(expires_at)
    WHERE expires_at IS NOT NULL;

ALTER TABLE public.workspace_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_files_user_isolation ON public.workspace_files;
CREATE POLICY workspace_files_user_isolation ON public.workspace_files
    FOR ALL
    USING (user_id = public.current_app_user_id())
    WITH CHECK (user_id = public.current_app_user_id());
