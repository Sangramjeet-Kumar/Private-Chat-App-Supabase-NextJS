-- Read-only checks. Run after applying B1 as postgres.
-- All fields in checks should be true. Review the policy details separately.
WITH app_tables AS (
  SELECT c.oid, c.relname, c.relrowsecurity
  FROM pg_catalog.pg_class AS c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relname IN ('profiles', 'friend_requests', 'chats', 'chat_participants', 'messages')
), expected_writes (table_name, privilege, column_names) AS (
  VALUES
    ('profiles', 'INSERT', ARRAY['id', 'username', 'full_name']),
    ('profiles', 'UPDATE', ARRAY['full_name', 'avatar_url', 'updated_at']),
    ('friend_requests', 'INSERT', ARRAY['sender_id', 'receiver_id']),
    ('friend_requests', 'UPDATE', ARRAY['status']),
    ('messages', 'INSERT', ARRAY['chat_id', 'sender_id', 'content']),
    ('messages', 'UPDATE', ARRAY['seen_at'])
), routines AS (
  SELECT p.oid, p.proname, p.proowner, p.prosecdef, p.proconfig, p.proacl
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid IN (pg_catalog.to_regprocedure('public.accept_friend_request(uuid)'),
    pg_catalog.to_regprocedure('privychat_private.is_chat_member(uuid)'))
), policies AS (
  SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public' AND tablename IN (SELECT relname FROM app_tables)
)
SELECT jsonb_build_object(
  'checks', jsonb_build_object(
    'rls_enabled', (SELECT count(*) = 5 AND bool_and(relrowsecurity) FROM app_tables),
    'chat_policies_select_only', (
      SELECT count(*) = 2 AND bool_and(cmd = 'SELECT' AND roles = ARRAY['authenticated']::name[])
        AND bool_and(qual LIKE '%is_chat_member%')
      FROM policies WHERE tablename IN ('chats', 'chat_participants')
    ),
    'authenticated_select_only_at_table_level', (
      SELECT bool_and(pg_catalog.has_table_privilege('authenticated', t.oid, privilege) = (privilege = 'SELECT'))
      FROM app_tables AS t
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE',
        'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS p(privilege)
    ),
    'anonymous_has_no_table_or_column_privileges', (
      SELECT NOT EXISTS (
        SELECT 1 FROM app_tables AS t
        WHERE pg_catalog.has_table_privilege('anon', t.oid,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
          OR pg_catalog.has_any_column_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
      )
    ),
    'authenticated_column_writes_match_app', (
      SELECT NOT EXISTS (
        SELECT 1 FROM app_tables AS t
        JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) AS p(privilege)
        LEFT JOIN expected_writes AS w ON w.table_name = t.relname::text AND w.privilege = p.privilege
        WHERE pg_catalog.has_column_privilege('authenticated', t.oid, a.attnum, p.privilege)
          IS DISTINCT FROM COALESCE(a.attname::text = ANY(w.column_names), false)
      )
    ),
    'definer_routines_owned_and_pinned', (
      SELECT count(*) = 2 AND bool_and(
        pg_catalog.pg_get_userbyid(proowner) = 'postgres' AND prosecdef
        AND COALESCE('search_path=""' = ANY(proconfig), false)
      ) FROM routines
    ),
    'routine_execute_restricted', (
      SELECT count(*) = 2 AND bool_and(
        pg_catalog.has_function_privilege('authenticated', oid, 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', oid, 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.aclexplode(COALESCE(proacl, pg_catalog.acldefault('f', proowner))) AS acl
          WHERE acl.privilege_type = 'EXECUTE'
            AND acl.grantee NOT IN (proowner, 'authenticated'::regrole::oid)
        )
      ) FROM routines
    )
  ),
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename, policyname) FROM policies AS p)
) AS b1_verification;
