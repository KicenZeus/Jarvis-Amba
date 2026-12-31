DROP POLICY IF EXISTS workspace_files_user_isolation ON public.workspace_files;
DROP INDEX IF EXISTS idx_workspace_files_expires;
DROP INDEX IF EXISTS idx_workspace_files_user_room;
DROP TABLE IF EXISTS public.workspace_files;
