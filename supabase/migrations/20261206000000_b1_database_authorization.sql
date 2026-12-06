-- PrivyChat B1. Apply once as postgres in the hosted Supabase SQL Editor.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Run this migration as the hosted postgres role with BYPASSRLS.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid IN ('public.profiles'::regclass, 'public.friend_requests'::regclass,
      'public.chats'::regclass, 'public.chat_participants'::regclass, 'public.messages'::regclass)
      AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Column grants differ from the verified baseline. Review grants before applying B1.';
  END IF;
END;
$$;

CREATE SCHEMA privychat_private;
REVOKE ALL ON SCHEMA privychat_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA privychat_private TO authenticated;

-- The owner can consult membership without invoking its own RLS policy.
-- The caller can check only their own membership. Keep this schema outside
-- the Data API's exposed schemas.
CREATE FUNCTION privychat_private.is_chat_member(p_chat_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_participants AS cp
    WHERE cp.chat_id = p_chat_id AND cp.user_id = (SELECT auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION privychat_private.is_chat_member(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privychat_private.is_chat_member(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_friend_request(p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_sender uuid;
  v_chat_id uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT fr.sender_id INTO v_sender
  FROM public.friend_requests AS fr
  WHERE fr.id = p_request_id
    AND fr.receiver_id = v_caller
    AND fr.status = 'pending'
    AND fr.sender_id <> v_caller
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the recipient of a pending request can accept it.' USING ERRCODE = '42501';
  END IF;

  SELECT c.id INTO v_chat_id
  FROM public.chats AS c
  JOIN public.chat_participants AS sender ON sender.chat_id = c.id AND sender.user_id = v_sender
  JOIN public.chat_participants AS recipient ON recipient.chat_id = c.id AND recipient.user_id = v_caller
  WHERE NOT EXISTS (
    SELECT 1 FROM public.chat_participants AS other
    WHERE other.chat_id = c.id AND other.user_id NOT IN (v_sender, v_caller)
  )
  ORDER BY c.created_at NULLS LAST, c.id
  LIMIT 1;

  IF v_chat_id IS NULL THEN
    INSERT INTO public.chats DEFAULT VALUES RETURNING id INTO v_chat_id;
    INSERT INTO public.chat_participants (chat_id, user_id)
    VALUES (v_chat_id, v_sender), (v_chat_id, v_caller);
  END IF;

  UPDATE public.friend_requests SET status = 'accepted' WHERE id = p_request_id;
  RETURN v_chat_id;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_friend_request(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_friend_request(uuid) TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY chats_select_all ON public.chats;
DROP POLICY chats_insert ON public.chats;
DROP POLICY chat_participants_select_all ON public.chat_participants;
DROP POLICY chat_participants_insert ON public.chat_participants;

CREATE POLICY chats_select_member ON public.chats FOR SELECT TO authenticated
  USING (privychat_private.is_chat_member(id));
CREATE POLICY chat_participants_select_member ON public.chat_participants FOR SELECT TO authenticated
  USING (privychat_private.is_chat_member(chat_id));

-- Status defaults to pending. Direct updates are only for a recipient declining
-- a pending request. The definer RPC owns the acceptance transition.
ALTER POLICY friend_requests_insert ON public.friend_requests
  WITH CHECK ((SELECT auth.uid()) = sender_id AND receiver_id <> sender_id AND status = 'pending');
ALTER POLICY friend_requests_update ON public.friend_requests
  USING ((SELECT auth.uid()) = receiver_id AND status = 'pending')
  WITH CHECK ((SELECT auth.uid()) = receiver_id AND status = 'rejected');

ALTER POLICY messages_select ON public.messages
  USING (privychat_private.is_chat_member(chat_id));
ALTER POLICY messages_insert ON public.messages
  WITH CHECK ((SELECT auth.uid()) = sender_id AND privychat_private.is_chat_member(chat_id));
ALTER POLICY messages_update ON public.messages
  USING (
    (SELECT auth.uid()) <> sender_id AND seen_at IS NULL
    AND privychat_private.is_chat_member(chat_id)
  )
  WITH CHECK (
    (SELECT auth.uid()) <> sender_id AND seen_at IS NOT NULL
    AND privychat_private.is_chat_member(chat_id)
  );

-- The hosted snapshot has no separate column ACLs on these five tables.
-- Keep SELECT for the app's existing queries and Realtime Postgres Changes.
REVOKE ALL ON TABLE public.profiles, public.friend_requests, public.chats,
  public.chat_participants, public.messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.profiles, public.friend_requests, public.chats,
  public.chat_participants, public.messages TO authenticated;

GRANT INSERT (id, username, full_name), UPDATE (full_name, avatar_url, updated_at)
  ON public.profiles TO authenticated;
GRANT INSERT (sender_id, receiver_id), UPDATE (status)
  ON public.friend_requests TO authenticated;
GRANT INSERT (chat_id, sender_id, content), UPDATE (seen_at)
  ON public.messages TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND ((tablename = 'chats' AND policyname <> 'chats_select_member')
        OR (tablename = 'chat_participants' AND policyname <> 'chat_participants_select_member'))
  ) THEN
    RAISE EXCEPTION 'Unexpected chat or membership policies remain. Review the current policies.';
  END IF;
END;
$$;

COMMIT;
