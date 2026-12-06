-- Run after B3. All fields under checks should be true.
WITH policies AS (
  SELECT policyname, roles, cmd, qual, with_check
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'realtime' AND tablename = 'messages'
), helper AS (
  SELECT oid, prosecdef, proconfig, proacl, proowner FROM pg_catalog.pg_proc
  WHERE oid = pg_catalog.to_regprocedure('privychat_private.can_access_chat_topic(text,boolean)')
)
SELECT jsonb_build_object(
  'checks', jsonb_build_object(
    'realtime_rls_enabled', (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'realtime.messages'::regclass),
    'expected_realtime_policies_only', (
      SELECT count(*) = 3 AND bool_and(roles = ARRAY['authenticated']::name[])
        AND count(*) FILTER (WHERE cmd = 'SELECT' AND policyname IN
          ('privychat_chat_realtime_receive', 'privychat_feed_realtime_receive')) = 2
        AND count(*) FILTER (WHERE cmd = 'INSERT' AND policyname = 'privychat_chat_realtime_publish') = 1
      FROM policies
    ),
    'topic_helper_restricted', EXISTS (
      SELECT 1 FROM helper
      WHERE NOT prosecdef AND 'search_path=""' = ANY(proconfig)
        AND pg_catalog.has_function_privilege('authenticated', oid, 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', oid, 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.aclexplode(COALESCE(proacl, pg_catalog.acldefault('f', proowner))) AS acl
          WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
        )
    ),
    'b1_membership_helper_available', pg_catalog.has_function_privilege(
      'authenticated', 'privychat_private.is_chat_member(uuid)', 'EXECUTE'
    ),
    'required_postgres_changes_tables_published', (
      SELECT count(*) = 3 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename IN ('messages', 'friend_requests', 'chat_participants')
    )
  ),
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY policyname) FROM policies AS p)
) AS b3_verification;
