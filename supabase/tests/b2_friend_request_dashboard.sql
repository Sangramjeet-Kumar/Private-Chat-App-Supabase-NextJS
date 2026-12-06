-- Supabase Dashboard SQL Editor. Run the entire file as postgres.
-- Use two dedicated synthetic users with profiles and no requests or chat
-- with each other. Replace both UUID placeholders. All changes roll back.
BEGIN;

DO $$
DECLARE
  alice uuid;
  bob uuid;
BEGIN
  BEGIN
    alice := 'ALICE_UUID'::uuid;
    bob := 'BOB_UUID'::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Replace ALICE_UUID and BOB_UUID with two synthetic Auth user IDs.';
  END;

  IF (SELECT count(*) FROM public.profiles WHERE id IN (alice, bob)) <> 2 THEN
    RAISE EXCEPTION 'Use two distinct synthetic users who have completed profile setup.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.friend_requests
    WHERE least(sender_id, receiver_id) = least(alice, bob)
      AND greatest(sender_id, receiver_id) = greatest(alice, bob)
  ) OR EXISTS (
    SELECT 1 FROM public.chats
    WHERE pair_low = least(alice, bob) AND pair_high = greatest(alice, bob)
  ) THEN
    RAISE EXCEPTION 'Use a synthetic pair with no existing requests or chat with each other.';
  END IF;

  PERFORM set_config('privychat_test.alice', alice::text, true);
  PERFORM set_config('privychat_test.bob', bob::text, true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  alice uuid := current_setting('privychat_test.alice')::uuid;
  bob uuid := current_setting('privychat_test.bob')::uuid;
  first_request uuid;
  resent_request uuid;
  chat uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  first_request := public.send_friend_request(bob);

  PERFORM set_config('request.jwt.claim.sub', bob::text, true);
  BEGIN
    PERFORM public.send_friend_request(alice);
    RAISE EXCEPTION 'Opposite-direction pending request unexpectedly succeeded.';
  EXCEPTION WHEN SQLSTATE 'PC001' THEN NULL;
  END;

  PERFORM public.reject_friend_request(first_request);
  BEGIN
    PERFORM public.accept_friend_request(first_request);
    RAISE EXCEPTION 'A declined request was accepted.';
  EXCEPTION WHEN SQLSTATE 'PC003' THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  resent_request := public.send_friend_request(bob);
  IF resent_request IS NULL OR resent_request = first_request THEN
    RAISE EXCEPTION 'Resend did not create a fresh request.';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', bob::text, true);
  chat := public.accept_friend_request(resent_request);
  IF chat IS NULL OR chat IS DISTINCT FROM public.accept_friend_request(resent_request) THEN
    RAISE EXCEPTION 'Acceptance replay did not return the same non-null chat.';
  END IF;
  BEGIN
    PERFORM public.reject_friend_request(resent_request);
    RAISE EXCEPTION 'An accepted request was declined.';
  EXCEPTION WHEN SQLSTATE 'PC003' THEN NULL;
  END;

  IF (SELECT count(*) FROM public.chats
      WHERE pair_low = least(alice, bob) AND pair_high = greatest(alice, bob)) <> 1
     OR (SELECT count(*) FROM public.chat_participants WHERE chat_id = chat) <> 2
     OR NOT EXISTS (SELECT 1 FROM public.friend_requests WHERE id = first_request AND status = 'rejected')
     OR NOT EXISTS (SELECT 1 FROM public.friend_requests WHERE id = resent_request AND status = 'accepted')
  THEN
    RAISE EXCEPTION 'Chat or request history did not match the expected state.';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  BEGIN
    PERFORM public.send_friend_request(bob);
    RAISE EXCEPTION 'Sending a request to an existing chat peer unexpectedly succeeded.';
  EXCEPTION WHEN SQLSTATE 'PC002' THEN NULL;
  END;
END;
$$;
RESET ROLE;

SELECT 'PASS: B2 sequential friend-request checks' AS result;
ROLLBACK;
