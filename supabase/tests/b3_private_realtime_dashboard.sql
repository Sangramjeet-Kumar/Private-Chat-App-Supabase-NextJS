-- SQL Editor, postgres role. Use a synthetic chat with Alice and Bob,
-- and a synthetic non-member Carol. Run the whole file. All probes roll back.
BEGIN;

DO $$
DECLARE
  chat uuid;
  alice uuid;
  bob uuid;
  carol uuid;
BEGIN
  BEGIN
    chat := 'CHAT_UUID'::uuid;
    alice := 'ALICE_UUID'::uuid;
    bob := 'BOB_UUID'::uuid;
    carol := 'CAROL_UUID'::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Replace the four UUID placeholders with the synthetic chat and account IDs.';
  END;

  IF (SELECT count(*) FROM auth.users WHERE id IN (alice, bob, carol)) <> 3
     OR (SELECT count(*) FROM public.chat_participants
         WHERE chat_id = chat AND user_id IN (alice, bob)) <> 2
     OR (SELECT count(*) FROM public.chat_participants WHERE chat_id = chat) <> 2 THEN
    RAISE EXCEPTION 'The chat must have exactly Alice and Bob as members and Carol as a non-member.';
  END IF;

  PERFORM set_config('privychat_test.alice', alice::text, true);
  PERFORM set_config('privychat_test.bob', bob::text, true);
  PERFORM set_config('privychat_test.carol', carol::text, true);
  PERFORM set_config('privychat_test.alice_topic', 'chat:' || chat || ':' || alice, true);
  PERFORM set_config('privychat_test.bob_topic', 'chat:' || chat || ':' || bob, true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  alice_topic text := current_setting('privychat_test.alice_topic');
  bob_topic text := current_setting('privychat_test.bob_topic');
  test_event text := 'b3-authorization-' || gen_random_uuid();
  extension_name text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('privychat_test.alice'), true);
  PERFORM set_config('realtime.topic', alice_topic, true);
  INSERT INTO realtime.messages (topic, extension, event, payload, private)
    VALUES (alice_topic, 'broadcast', test_event, '{}', true),
           (alice_topic, 'presence', test_event, '{}', true);

  PERFORM set_config('realtime.topic', bob_topic, true);
  FOREACH extension_name IN ARRAY ARRAY['broadcast', 'presence'] LOOP
    BEGIN
      INSERT INTO realtime.messages (topic, extension, event, private)
      VALUES (bob_topic, extension_name, test_event, true);
      RAISE EXCEPTION 'A participant published on the peer topic.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', current_setting('privychat_test.bob'), true);
  PERFORM set_config('realtime.topic', alice_topic, true);
  IF (SELECT count(*) FROM realtime.messages WHERE topic = alice_topic AND event = test_event) <> 2 THEN
    RAISE EXCEPTION 'The other participant could not read both private extensions.';
  END IF;

  PERFORM set_config('realtime.topic', 'chat-list-messages:' || current_setting('privychat_test.bob'), true);
  BEGIN
    INSERT INTO realtime.messages (topic, extension, event, private)
    VALUES (realtime.topic(), 'broadcast', test_event, true);
    RAISE EXCEPTION 'The read-only sidebar feed allowed client publishing.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', current_setting('privychat_test.carol'), true);
  PERFORM set_config('realtime.topic', alice_topic, true);
  IF EXISTS (SELECT 1 FROM realtime.messages WHERE topic = alice_topic AND event = test_event) THEN
    RAISE EXCEPTION 'A non-member could read private events.';
  END IF;
  FOREACH extension_name IN ARRAY ARRAY['broadcast', 'presence'] LOOP
    BEGIN
      INSERT INTO realtime.messages (topic, extension, event, private)
      VALUES (alice_topic, extension_name, test_event, true);
      RAISE EXCEPTION 'A non-member published on a private topic.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  PERFORM set_config('realtime.topic', 'chat:invalid:invalid', true);
  IF privychat_private.can_access_chat_topic(realtime.topic(), false) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'A malformed topic was authorized.';
  END IF;
END;
$$;
RESET ROLE;

SELECT 'PASS: B3 private Realtime authorization checks' AS result;
ROLLBACK;
