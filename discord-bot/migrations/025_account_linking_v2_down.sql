-- Rollback Migration 025: Account Linking V2
DROP INDEX IF EXISTS idx_account_link_codes_auth_dir;

ALTER TABLE public.account_link_codes
    DROP COLUMN IF EXISTS target_external_id,
    DROP COLUMN IF EXISTS direction,
    DROP COLUMN IF EXISTS channel_type;
