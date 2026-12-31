-- ==============================================================================
-- Migration: 025_account_linking_v2.sql
-- Description: Multi-Channel Account Linking (WhatsApp & Discord) with
--              Inbound (!link) and Outbound (ID + DM/WA OTP) Verification
-- ==============================================================================

ALTER TABLE public.account_link_codes
    ADD COLUMN IF NOT EXISTS channel_type VARCHAR(32) NOT NULL DEFAULT 'WHATSAPP',
    ADD COLUMN IF NOT EXISTS direction VARCHAR(16) NOT NULL DEFAULT 'INBOUND',
    ADD COLUMN IF NOT EXISTS target_external_id VARCHAR(128) NULL;

CREATE INDEX IF NOT EXISTS idx_account_link_codes_auth_dir
    ON public.account_link_codes(auth_user_id, direction, expires_at);
