-- Run only after the B2 preflight reports zero blocking conflicts.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolbypassrls
  ) OR pg_catalog.to_regprocedure('privychat_private.is_chat_member(uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'B2 requires verified B1 and the postgres SQL Editor role.';
  END IF;
END;
$$;

-- Freeze request and membership writes while deriving and validating the keys.
LOCK TABLE public.friend_requests, public.chats, public.chat_participants IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.chats ADD COLUMN pair_low uuid, ADD COLUMN pair_high uuid;

WITH chat_members AS (
  SELECT chat_id, array_agg(user_id ORDER BY user_id) AS user_ids
  FROM public.chat_participants GROUP BY chat_id HAVING count(*) = 2
)
UPDATE public.chats AS c
SET pair_low = m.user_ids[1], pair_high = m.user_ids[2]
FROM chat_members AS m WHERE m.chat_id = c.id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.chats WHERE pair_low IS NULL OR pair_high IS NULL) THEN
    RAISE EXCEPTION 'A chat lacks exactly two members. Run the B2 preflight and reconcile privately.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.friend_requests AS fr WHERE fr.status = 'accepted'
      AND NOT EXISTS (
        SELECT 1 FROM public.chats AS c
        WHERE c.pair_low = least(fr.sender_id, fr.receiver_id)
          AND c.pair_high = greatest(fr.sender_id, fr.receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'An accepted request lacks a matching chat. Run the B2 preflight.';
  END IF;
END;
$$;

ALTER TABLE public.chats
  ALTER COLUMN pair_low SET NOT NULL,
  ALTER COLUMN pair_high SET NOT NULL,
  ADD CONSTRAINT chats_ordered_pair CHECK (pair_low < pair_high),
  ADD CONSTRAINT chats_unique_pair UNIQUE (pair_low, pair_high);

ALTER TABLE public.friend_requests
  ALTER COLUMN status SET NOT NULL,
  ADD CONSTRAINT friend_requests_distinct_users CHECK (sender_id <> receiver_id);

CREATE UNIQUE INDEX friend_requests_one_pending_pair
ON public.friend_requests ((least(sender_id, receiver_id)), (greatest(sender_id, receiver_id)))
WHERE status = 'pending';

-- Replace lifetime directional uniqueness with pending-only uniqueness.
-- A resend creates a new request ID, so retries on old IDs stay terminal.
ALTER TABLE public.friend_requests DROP CONSTRAINT friend_requests_sender_id_receiver_id_key;

-- The pair lock protects checks that span requests and chats. Both orderings
-- use one key. A hash collision only serializes two unrelated pairs.
CREATE FUNCTION privychat_private.lock_friend_pair(p_first uuid, p_second uuid)
RETURNS void LANGUAGE sql SET search_path = ''
AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    least(p_first, p_second)::text || ':' || greatest(p_first, p_second)::text, 0
  ));
$$;

CREATE FUNCTION public.send_friend_request(p_receiver_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_sender uuid := auth.uid();
  v_low uuid;
  v_high uuid;
  v_request_id uuid;
BEGIN
  IF v_sender IS NULL OR p_receiver_id IS NULL OR p_receiver_id = v_sender THEN
    RAISE EXCEPTION 'Invalid friend request.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_sender)
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_receiver_id) THEN
    RAISE EXCEPTION 'Both users need a profile.' USING ERRCODE = 'PC004';
  END IF;

  v_low := least(v_sender, p_receiver_id);
  v_high := greatest(v_sender, p_receiver_id);
  PERFORM privychat_private.lock_friend_pair(v_low, v_high);

  IF EXISTS (SELECT 1 FROM public.chats WHERE pair_low = v_low AND pair_high = v_high) THEN
    RAISE EXCEPTION 'A conversation already exists.' USING ERRCODE = 'PC002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.friend_requests WHERE status = 'pending'
      AND least(sender_id, receiver_id) = v_low AND greatest(sender_id, receiver_id) = v_high
  ) THEN
    RAISE EXCEPTION 'A request is already pending.' USING ERRCODE = 'PC001';
  END IF;

  INSERT INTO public.friend_requests (sender_id, receiver_id)
  VALUES (v_sender, p_receiver_id) RETURNING id INTO v_request_id;
  RETURN v_request_id;
END;
$$;

-- The public wrappers enter under their postgres owner. This private function
-- takes the pair lock before the row lock and rechecks state after waiting.
CREATE FUNCTION privychat_private.decide_friend_request(p_request_id uuid, p_accept boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  v_recipient uuid := auth.uid();
  v_sender uuid;
  v_status text;
  v_low uuid;
  v_high uuid;
  v_chat_id uuid;
BEGIN
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT sender_id INTO v_sender FROM public.friend_requests
  WHERE id = p_request_id AND receiver_id = v_recipient;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the recipient can decide this request.' USING ERRCODE = '42501';
  END IF;

  v_low := least(v_sender, v_recipient);
  v_high := greatest(v_sender, v_recipient);
  PERFORM privychat_private.lock_friend_pair(v_low, v_high);

  SELECT status INTO v_status FROM public.friend_requests
  WHERE id = p_request_id AND receiver_id = v_recipient AND sender_id = v_sender
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request is unavailable.' USING ERRCODE = '42501';
  END IF;

  IF p_accept THEN
    IF v_status = 'rejected' THEN
      RAISE EXCEPTION 'This request was declined.' USING ERRCODE = 'PC003';
    END IF;

    SELECT id INTO v_chat_id FROM public.chats WHERE pair_low = v_low AND pair_high = v_high;
    IF v_status = 'accepted' THEN
      IF v_chat_id IS NULL THEN
        RAISE EXCEPTION 'The accepted request has no conversation.' USING ERRCODE = 'PC003';
      END IF;
      RETURN v_chat_id;
    END IF;

    IF v_chat_id IS NULL THEN
      INSERT INTO public.chats (pair_low, pair_high) VALUES (v_low, v_high)
      RETURNING id INTO v_chat_id;
      INSERT INTO public.chat_participants (chat_id, user_id)
      VALUES (v_chat_id, v_sender), (v_chat_id, v_recipient);
    END IF;
    UPDATE public.friend_requests SET status = 'accepted' WHERE id = p_request_id;
    RETURN v_chat_id;
  END IF;

  IF v_status = 'accepted' THEN
    RAISE EXCEPTION 'This request was accepted.' USING ERRCODE = 'PC003';
  END IF;
  IF v_status = 'pending' THEN
    UPDATE public.friend_requests SET status = 'rejected' WHERE id = p_request_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_friend_request(p_request_id uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$ SELECT privychat_private.decide_friend_request(p_request_id, true); $$;

CREATE FUNCTION public.reject_friend_request(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM privychat_private.decide_friend_request(p_request_id, false);
END;
$$;

REVOKE ALL ON FUNCTION privychat_private.lock_friend_pair(uuid, uuid),
  privychat_private.decide_friend_request(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_friend_request(uuid), public.accept_friend_request(uuid),
  public.reject_friend_request(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_friend_request(uuid), public.accept_friend_request(uuid),
  public.reject_friend_request(uuid) TO authenticated;

REVOKE INSERT (sender_id, receiver_id), UPDATE (status)
  ON public.friend_requests FROM PUBLIC, anon, authenticated;
DROP POLICY friend_requests_insert ON public.friend_requests;
DROP POLICY friend_requests_update ON public.friend_requests;

COMMIT;
