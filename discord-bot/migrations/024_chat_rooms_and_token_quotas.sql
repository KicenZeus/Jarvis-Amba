-- ==============================================================================
-- Migration: 024_chat_rooms_and_token_quotas.sql
-- Description: Web Multi-Room Chatbot Persistence, Token Usage Ledger & Per-User Quotas
-- ==============================================================================

-- 1. Table: chat_rooms (Isolasi room percakapan web/mobile per pengguna)
CREATE TABLE IF NOT EXISTS public.chat_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id VARCHAR(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL DEFAULT 'Chat Baru',
    mode VARCHAR(32) NOT NULL DEFAULT 'CHAT' CHECK (mode IN ('CHAT', 'TOOLS')),
    response_depth VARCHAR(16) NOT NULL DEFAULT 'NORMAL' CHECK (response_depth IN ('SHORT', 'NORMAL', 'DETAILED')),
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    total_tokens_used BIGINT NOT NULL DEFAULT 0,
    message_count INT NOT NULL DEFAULT 0,
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_rooms_user_active
    ON public.chat_rooms(user_id, is_pinned DESC, last_message_at DESC)
    WHERE deleted_at IS NULL;

-- 2. Alter Table: conversations (hubungkan pesan ke chat_rooms + rekam token & tool)
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS room_id UUID NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS prompt_tokens INT NOT NULL DEFAULT 0;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS completion_tokens INT NOT NULL DEFAULT 0;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS total_tokens INT NOT NULL DEFAULT 0;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS model VARCHAR(64);
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS tool_name VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_conversations_room_id ON public.conversations(room_id, id ASC);

-- 3. Table: user_token_quotas (Batas kuota token & pesan per user)
CREATE TABLE IF NOT EXISTS public.user_token_quotas (
    user_id VARCHAR(64) PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    daily_token_limit INT NOT NULL DEFAULT 20000,
    daily_message_limit INT NOT NULL DEFAULT 40,
    max_input_chars INT NOT NULL DEFAULT 2000,
    is_unlimited BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Table: ai_token_usage_daily (Rekap pemakaian harian berbasis tanggal WIB)
CREATE TABLE IF NOT EXISTS public.ai_token_usage_daily (
    user_id VARCHAR(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    usage_date DATE NOT NULL,
    prompt_tokens BIGINT NOT NULL DEFAULT 0,
    completion_tokens BIGINT NOT NULL DEFAULT 0,
    total_tokens BIGINT NOT NULL DEFAULT 0,
    message_count INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, usage_date)
);

CREATE INDEX IF NOT EXISTS idx_ai_token_usage_date ON public.ai_token_usage_daily(usage_date DESC);

-- 5. Row Level Security (RLS) Default-Deny & Multi-Tenant Isolation
ALTER TABLE public.chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_token_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_token_usage_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_rooms_user_isolation ON public.chat_rooms;
CREATE POLICY chat_rooms_user_isolation ON public.chat_rooms
    FOR ALL
    USING (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'))
    WITH CHECK (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'));

DROP POLICY IF EXISTS user_token_quotas_user_isolation ON public.user_token_quotas;
CREATE POLICY user_token_quotas_user_isolation ON public.user_token_quotas
    FOR ALL
    USING (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'))
    WITH CHECK (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'));

DROP POLICY IF EXISTS ai_token_usage_daily_user_isolation ON public.ai_token_usage_daily;
CREATE POLICY ai_token_usage_daily_user_isolation ON public.ai_token_usage_daily
    FOR ALL
    USING (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'))
    WITH CHECK (user_id = public.current_app_user_id() OR user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'));
