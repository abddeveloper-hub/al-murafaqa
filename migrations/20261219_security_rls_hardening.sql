-- ==============================================================================
-- AL MURAFAQA • SECURITY RLS HARDENING MIGRATION (REVIEW BEFORE APPLYING!)
-- ==============================================================================
-- DO NOT run blindly until:
--   1. Real Supabase Auth administrator account(s) exist with app_metadata.role = 'admin'
--      (so public.is_admin() evaluates TRUE for admins).
--   2. Team Leader and Judge portals authenticate exclusively via SECURITY DEFINER RPCs
--      (verify_judge_token, rpc_judge_load_workspace, rpc_leader_get_authorized_results, etc.)
--      instead of direct anon table SELECT/INSERT/UPDATE/DELETE.
--
-- What this migration fixes:
--   * Revokes unrestricted anon write access on sensitive tables (judge_tokens,
--     event_code_letters, fest_media, team_leaders, team_students, team_assignments,
--     team_groups, scores, audit_logs, judgment_entries).
--   * Restricts admin management policies to public.is_admin() (from 20261202 migration)
--     or authenticated service roles.
--   * Keeps public SELECT only on intentionally public content (published fest_media).
-- ==============================================================================

-- 1. fest_media: Public read of published items only; admin-only writes
--    Note: service_role bypasses RLS automatically; avoid deprecated auth.role().
ALTER TABLE IF EXISTS public.fest_media ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read published media" ON public.fest_media;
DROP POLICY IF EXISTS "Authenticated manage media" ON public.fest_media;
DROP POLICY IF EXISTS "Admins manage media" ON public.fest_media;
CREATE POLICY "Public read published media"
  ON public.fest_media FOR SELECT
  TO anon, authenticated
  USING (published = true);
CREATE POLICY "Admins manage media"
  ON public.fest_media FOR ALL
  TO authenticated
  USING (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'))
  WITH CHECK (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'));
REVOKE INSERT, UPDATE, DELETE ON public.fest_media FROM anon;

-- 2. event_code_letters: Confidential blind-judging mapping (admin/service_role only!)
--    Judges receive assigned code_letter through SECURITY DEFINER RPCs, never direct SELECT.
ALTER TABLE IF EXISTS public.event_code_letters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all for event_code_letters" ON public.event_code_letters;
DROP POLICY IF EXISTS "Admins manage event_code_letters" ON public.event_code_letters;
CREATE POLICY "Admins manage event_code_letters"
  ON public.event_code_letters FOR ALL
  TO authenticated
  USING (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'))
  WITH CHECK (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'));
REVOKE ALL ON public.event_code_letters FROM anon;
GRANT ALL ON public.event_code_letters TO authenticated, service_role;

-- 3. judge_tokens: Prevent anonymous listing/theft of judge access tokens!
ALTER TABLE IF EXISTS public.judge_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all for judge_tokens" ON public.judge_tokens;
DROP POLICY IF EXISTS "Admins manage judge_tokens" ON public.judge_tokens;
CREATE POLICY "Admins manage judge_tokens"
  ON public.judge_tokens FOR ALL
  TO authenticated
  USING (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'))
  WITH CHECK (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'));
REVOKE ALL ON public.judge_tokens FROM anon;
GRANT ALL ON public.judge_tokens TO authenticated, service_role;

-- 4. audit_logs: Immutable audit trail — block anonymous reads/writes/deletes
ALTER TABLE IF EXISTS public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all for audit_logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Public read audit_logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Admins read audit_logs" ON public.audit_logs;
CREATE POLICY "Admins read audit_logs"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (((select auth.jwt()) -> 'app_metadata' ->> 'role') IN ('admin', 'superadmin', 'director'));
REVOKE ALL ON public.audit_logs FROM anon;
GRANT SELECT, INSERT ON public.audit_logs TO authenticated, service_role;

-- Enforce append-only immutability on audit_logs (prevents UPDATE/DELETE tampering)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'prevent_mutation_on_append_only'
  ) THEN
    DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
    CREATE TRIGGER trg_audit_logs_immutable
      BEFORE UPDATE OR DELETE ON public.audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_mutation_on_append_only();
  END IF;
END $$;

-- NOTE: Apply equivalent admin-only / RPC-only policies to scores, judgment_entries,
-- team_leaders, team_students, team_assignments, and team_groups once all legacy
-- direct-table client queries are migrated to SECURITY DEFINER RPCs.
