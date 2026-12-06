-- Apply as postgres before deploying the private-channel client.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF current_user <> 'postgres'
    OR pg_catalog.to_regprocedure('privychat_private.is_chat_member(uuid)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class
      WHERE oid = 'realtime.messages'::regclass AND relrowsecurity)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'realtime' AND tablename = 'messages')
  THEN
    RAISE EXCEPTION 'B3 expects the verified B1 helper and RLS-enabled realtime.messages with no policies.';
  END IF;
  IF NOT pg_catalog.has_table_privilege('authenticated', 'realtime.messages', 'SELECT')
     OR NOT pg_catalog.has_table_privilege('authenticated', 'realtime.messages', 'INSERT')
     OR NOT pg_catalog.has_schema_privilege('authenticated', 'realtime', 'USAGE')
  THEN
    RAISE EXCEPTION 'The managed Realtime grants differ from the expected Supabase defaults. Review them before B3.';
  END IF;
END;
$$;

-- Topics are chat:<chat UUID>:<publisher UUID>. Both members may read either
-- topic, but only its named publisher may write it. Validate before UUID casts.
CREATE FUNCTION privychat_private.can_access_chat_topic(p_topic text, p_publish boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT CASE WHEN p_topic ~
    '^chat:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  THEN privychat_private.is_chat_member(pg_catalog.split_part(p_topic, ':', 2)::uuid)
    AND (NOT p_publish OR (SELECT auth.uid()) = pg_catalog.split_part(p_topic, ':', 3)::uuid)
    AND EXISTS (
      SELECT 1 FROM public.chat_participants AS cp
      WHERE cp.chat_id = pg_catalog.split_part(p_topic, ':', 2)::uuid
        AND cp.user_id = pg_catalog.split_part(p_topic, ':', 3)::uuid
    )
  ELSE false END;
$$;

REVOKE ALL ON FUNCTION privychat_private.can_access_chat_topic(text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privychat_private.can_access_chat_topic(text, boolean) TO authenticated;

CREATE POLICY privychat_chat_realtime_receive ON realtime.messages FOR SELECT TO authenticated
  USING (
    extension IN ('broadcast', 'presence')
    AND topic = (SELECT realtime.topic())
    AND (SELECT privychat_private.can_access_chat_topic(realtime.topic(), false))
  );

CREATE POLICY privychat_chat_realtime_publish ON realtime.messages FOR INSERT TO authenticated
  WITH CHECK (
    extension IN ('broadcast', 'presence')
    AND topic = (SELECT realtime.topic())
    AND (SELECT privychat_private.can_access_chat_topic(realtime.topic(), true))
  );

-- Private feed joins need broadcast read authorization. These channels only
-- subscribe to Postgres Changes, which still checks application table RLS.
CREATE POLICY privychat_feed_realtime_receive ON realtime.messages FOR SELECT TO authenticated
  USING (
    extension = 'broadcast'
    AND topic = (SELECT realtime.topic())
    AND (SELECT realtime.topic()) IN (
      'shell-friend-requests:' || (SELECT auth.uid())::text,
      'shell-fr-updates:' || (SELECT auth.uid())::text,
      'shell-new-chats:' || (SELECT auth.uid())::text,
      'chat-list-messages:' || (SELECT auth.uid())::text
    )
  );

COMMIT;
