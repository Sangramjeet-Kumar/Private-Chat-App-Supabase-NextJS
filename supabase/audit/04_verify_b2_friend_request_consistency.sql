-- Read-only post-migration checks. Every value should be true.
WITH chat_members AS (
  SELECT chat_id, array_agg(user_id ORDER BY user_id) AS user_ids
  FROM public.chat_participants GROUP BY chat_id
), rpc AS (
  SELECT p.oid, p.proowner, p.prosecdef, p.proconfig, p.proacl
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid IN (
    pg_catalog.to_regprocedure('public.send_friend_request(uuid)'),
    pg_catalog.to_regprocedure('public.accept_friend_request(uuid)'),
    pg_catalog.to_regprocedure('public.reject_friend_request(uuid)')
  )
)
SELECT jsonb_build_object(
  'pending_pair_index_valid', EXISTS (
    SELECT 1 FROM pg_catalog.pg_index AS i
    WHERE i.indexrelid = pg_catalog.to_regclass('public.friend_requests_one_pending_pair')
      AND i.indrelid = 'public.friend_requests'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready
      AND pg_catalog.pg_get_expr(i.indpred, i.indrelid) = '(status = ''pending''::text)'
  ),
  'chat_pair_constraint_valid', EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.chats'::regclass AND conname = 'chats_unique_pair'
      AND contype = 'u' AND convalidated
      AND pg_catalog.pg_get_constraintdef(oid) = 'UNIQUE (pair_low, pair_high)'
  ),
  'all_chat_pairs_match_membership', NOT EXISTS (
    SELECT 1 FROM public.chats AS c LEFT JOIN chat_members AS m ON m.chat_id = c.id
    WHERE ARRAY[c.pair_low, c.pair_high] IS DISTINCT FROM m.user_ids
  ),
  'all_accepted_requests_have_a_chat', NOT EXISTS (
    SELECT 1 FROM public.friend_requests AS fr WHERE fr.status = 'accepted'
      AND NOT EXISTS (
        SELECT 1 FROM public.chats AS c
        WHERE c.pair_low = least(fr.sender_id, fr.receiver_id)
          AND c.pair_high = greatest(fr.sender_id, fr.receiver_id)
      )
  ),
  'friend_requests_read_only_for_clients', (
    NOT pg_catalog.has_any_column_privilege('authenticated', 'public.friend_requests', 'INSERT, UPDATE')
    AND NOT pg_catalog.has_any_column_privilege('anon', 'public.friend_requests', 'SELECT, INSERT, UPDATE')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = 'friend_requests' AND cmd <> 'SELECT'
    )
  ),
  'b1_chat_authorization_retained', (
    NOT pg_catalog.has_any_column_privilege('authenticated', 'public.chats', 'INSERT, UPDATE')
    AND NOT pg_catalog.has_any_column_privilege('authenticated', 'public.chat_participants', 'INSERT, UPDATE')
    AND (SELECT count(*) = 3 AND bool_and(relrowsecurity) FROM pg_catalog.pg_class
      WHERE oid IN ('public.chats'::regclass, 'public.chat_participants'::regclass, 'public.messages'::regclass))
  ),
  'rpc_execution_restricted', (
    SELECT count(*) = 3 AND bool_and(
      prosecdef AND pg_catalog.pg_get_userbyid(proowner) = 'postgres'
      AND COALESCE('search_path=""' = ANY(proconfig), false)
      AND pg_catalog.has_function_privilege('authenticated', oid, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('anon', oid, 'EXECUTE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(COALESCE(proacl, pg_catalog.acldefault('f', proowner))) AS acl
        WHERE acl.privilege_type = 'EXECUTE'
          AND acl.grantee NOT IN (proowner, 'authenticated'::regrole::oid)
      )
    ) FROM rpc
  ),
  'private_helpers_not_executable_by_clients', (
    NOT pg_catalog.has_function_privilege('authenticated',
      'privychat_private.lock_friend_pair(uuid,uuid)', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated',
      'privychat_private.decide_friend_request(uuid,boolean)', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon',
      'privychat_private.lock_friend_pair(uuid,uuid)', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon',
      'privychat_private.decide_friend_request(uuid,boolean)', 'EXECUTE')
  )
) AS b2_verification;
