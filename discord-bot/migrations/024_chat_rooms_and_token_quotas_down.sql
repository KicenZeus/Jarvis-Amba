-- Rollback Migration 024: Chat Rooms & Token Quotas
DROP POLICY IF EXISTS ai_token_usage_daily_user_isolation ON public.ai_token_usage_daily;
DROP POLICY IF EXISTS user_token_quotas_user_isolation ON public.user_token_quotas;
DROP POLICY IF EXISTS chat_rooms_user_isolation ON public.chat_rooms;

DROP TABLE IF EXISTS public.ai_token_usage_daily;
DROP TABLE IF EXISTS public.user_token_quotas;

ALTER TABLE public.conversations DROP COLUMN IF EXISTS tool_name;
ALTER TABLE public.conversations DROP COLUMN IF EXISTS model;
ALTER TABLE public.conversations DROP COLUMN IF EXISTS total_tokens;
ALTER TABLE public.conversations DROP COLUMN IF EXISTS completion_tokens;
ALTER TABLE public.conversations DROP COLUMN IF EXISTS prompt_tokens;
ALTER TABLE public.conversations DROP COLUMN IF EXISTS room_id;

DROP TABLE IF EXISTS public.chat_rooms;
