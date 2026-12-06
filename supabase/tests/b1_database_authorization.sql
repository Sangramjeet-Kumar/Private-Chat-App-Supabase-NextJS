-- Run manually as postgres after every check in 02_verify_b1 is true.
-- Replace the three placeholders with UUIDs of dedicated synthetic Auth users.
-- All test rows are rolled back. Run the whole file together.
BEGIN;

DO $$
DECLARE
  alice_input CONSTANT text := 'ALICE_UUID';
  bob_input CONSTANT text := 'BOB_UUID';
  carol_input CONSTANT text := 'CAROL_UUID';
  alice uuid;
  bob uuid;
  carol uuid;
BEGIN
  BEGIN
    alice := alice_input::uuid;
    bob := bob_input::uuid;
    carol := carol_input::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Replace the three UUID placeholders at the top of this file with the IDs of dedicated synthetic users from Authentication > Users.';
  END;

  IF (SELECT count(*) FROM auth.users WHERE id IN (alice, bob, carol)) <> 3 THEN
    RAISE EXCEPTION 'Supply three distinct, existing synthetic Auth user IDs.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.chat_participants WHERE user_id IN (alice, bob, carol))
     OR EXISTS (SELECT 1 FROM public.friend_requests
                WHERE sender_id IN (alice, bob, carol) OR receiver_id IN (alice, bob, carol)) THEN
    RAISE EXCEPTION 'Use dedicated synthetic accounts with no existing chats or requests.';
  END IF;

  IF pg_catalog.has_table_privilege('authenticated', 'public.chat_participants', 'INSERT')
    OR pg_catalog.has_any_column_privilege('authenticated', 'public.chat_participants', 'INSERT')
    OR pg_catalog.has_function_privilege('anon', 'public.accept_friend_request(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'B1 verification must pass before running this test.';
  END IF;

  PERFORM set_config('privychat_test.alice', alice::text, true);
  PERFORM set_config('privychat_test.bob', bob::text, true);
  PERFORM set_config('privychat_test.carol', carol::text, true);
END;
$$;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF current_user <> 'anon' THEN
    RAISE EXCEPTION 'Expected the anon role.';
  END IF;
  BEGIN
    PERFORM public.accept_friend_request(NULL::uuid);
    RAISE EXCEPTION 'Anonymous RPC unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  alice uuid := current_setting('privychat_test.alice')::uuid;
  bob uuid := current_setting('privychat_test.bob')::uuid;
  carol uuid := current_setting('privychat_test.carol')::uuid;
  request_id uuid;
  decline_id uuid;
  chat_id_created uuid;
  message_id uuid;
BEGIN
  IF current_user <> 'authenticated' THEN
    RAISE EXCEPTION 'Expected the authenticated role.';
  END IF;

  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  IF auth.uid() IS DISTINCT FROM alice THEN
    RAISE EXCEPTION 'Could not establish the synthetic Alice identity.';
  END IF;

  INSERT INTO public.friend_requests (sender_id, receiver_id)
  VALUES (alice, bob) RETURNING id INTO request_id;
  BEGIN
    PERFORM public.accept_friend_request(request_id);
    RAISE EXCEPTION 'The sender accepted their own request.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', carol::text, true);
  BEGIN
    PERFORM public.accept_friend_request(request_id);
    RAISE EXCEPTION 'An unrelated user accepted the request.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.chats DEFAULT VALUES;
    RAISE EXCEPTION 'Direct chat creation unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM public.accept_friend_request(request_id);
    RAISE EXCEPTION 'Acceptance without a user identity unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', bob::text, true);
  BEGIN
    UPDATE public.friend_requests SET status = 'accepted' WHERE id = request_id;
    RAISE EXCEPTION 'Direct acceptance unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  chat_id_created := public.accept_friend_request(request_id);
  IF NOT EXISTS (SELECT 1 FROM public.friend_requests WHERE id = request_id AND status = 'accepted')
    OR NOT EXISTS (SELECT 1 FROM public.chats WHERE id = chat_id_created)
    OR (SELECT count(*) FROM public.chat_participants
        WHERE chat_id = chat_id_created AND user_id IN (alice, bob)) <> 2 THEN
    RAISE EXCEPTION 'The recipient could not accept and see the two chat participants.';
  END IF;
  BEGIN
    PERFORM public.accept_friend_request(request_id);
    RAISE EXCEPTION 'A processed request was accepted again.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  INSERT INTO public.friend_requests (sender_id, receiver_id)
  VALUES (bob, carol) RETURNING id INTO decline_id;

  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.chats WHERE id = chat_id_created)
    OR (SELECT count(*) FROM public.chat_participants WHERE chat_id = chat_id_created) <> 2 THEN
    RAISE EXCEPTION 'The sender cannot see the accepted conversation and both participants.';
  END IF;
  INSERT INTO public.messages (chat_id, sender_id, content)
  VALUES (chat_id_created, alice, 'Synthetic B1 authorization fixture') RETURNING id INTO message_id;
  UPDATE public.messages SET seen_at = now() WHERE id = message_id;
  IF FOUND THEN
    RAISE EXCEPTION 'A sender marked their own message seen.';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', carol::text, true);
  UPDATE public.friend_requests SET status = 'rejected' WHERE id = decline_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The recipient could not decline a pending request.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chats WHERE id = chat_id_created)
    OR EXISTS (SELECT 1 FROM public.chat_participants WHERE chat_id = chat_id_created)
    OR EXISTS (SELECT 1 FROM public.messages WHERE id = message_id) THEN
    RAISE EXCEPTION 'An unrelated user can read private chat data.';
  END IF;
  BEGIN
    INSERT INTO public.chat_participants (chat_id, user_id) VALUES (chat_id_created, carol);
    RAISE EXCEPTION 'Direct membership creation unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.messages (chat_id, sender_id, content)
    VALUES (chat_id_created, carol, 'Synthetic denied fixture');
    RAISE EXCEPTION 'An unrelated user sent a message.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', bob::text, true);
  UPDATE public.messages SET seen_at = now() WHERE id = message_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The message recipient could not record a receipt.';
  END IF;
  BEGIN
    UPDATE public.messages SET content = 'Synthetic changed fixture' WHERE id = message_id;
    RAISE EXCEPTION 'The recipient could edit message content.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;

SELECT 'PASS: authenticated authorization checks' AS result;
ROLLBACK;
