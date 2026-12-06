-- psql only. For the Supabase SQL Editor use b2_friend_request_dashboard.sql.
-- Two psql sessions connected as postgres to the same project.
-- Paste the labeled blocks individually. Wait for B to block before committing A.
-- In each session set alice and bob with \set to two dedicated synthetic Auth
-- user UUIDs with profiles and no existing requests or chats with each other.
-- These races require commits and leave synthetic requests and one synthetic chat.
-- The final constraint probe is rolled back.

-- Run once as postgres before testing. Expect all true.
SELECT
  (SELECT count(*) = 2 FROM public.profiles WHERE id IN (:'alice'::uuid, :'bob'::uuid)) AS two_profiles,
  NOT EXISTS (
    SELECT 1 FROM public.friend_requests
    WHERE least(sender_id, receiver_id) = least(:'alice'::uuid, :'bob'::uuid)
      AND greatest(sender_id, receiver_id) = greatest(:'alice'::uuid, :'bob'::uuid)
  ) AS no_requests,
  NOT EXISTS (
    SELECT 1 FROM public.chats
    WHERE pair_low = least(:'alice'::uuid, :'bob'::uuid)
      AND pair_high = greatest(:'alice'::uuid, :'bob'::uuid)
  ) AS no_chat;

-- 1A. Alice sends to Bob. Leave this transaction open and run 1B.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'alice', true);
SELECT public.send_friend_request(:'bob'::uuid) AS first_request \gset

-- 1B. Bob sends to Alice. This waits. Run COMMIT in A.
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.send_friend_request(:'alice'::uuid);
-- Expect SQLSTATE PC001 after A commits, then ROLLBACK in B.
\echo :SQLSTATE
ROLLBACK;

-- 1C. As postgres, after 1A committed, verify the unique pending index protects
-- against an opposite-direction write even without the RPC. Expect 23505 and
-- index friend_requests_one_pending_pair.
BEGIN;
INSERT INTO public.friend_requests (sender_id, receiver_id)
VALUES (:'bob'::uuid, :'alice'::uuid);
\echo :SQLSTATE
ROLLBACK;

-- 2A. Bob declines. Leave this transaction open and run 2B.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.reject_friend_request(:'first_request'::uuid);

-- 2B. In B, as postgres, capture the request ID. READ COMMITTED can see the
-- previously committed pending state while the decline is still uncommitted.
SELECT id AS first_request FROM public.friend_requests
WHERE sender_id = :'alice'::uuid AND receiver_id = :'bob'::uuid AND status = 'pending' \gset
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.accept_friend_request(:'first_request'::uuid);
-- Once B waits, COMMIT in A. Expect SQLSTATE PC003 in B, then ROLLBACK.
\echo :SQLSTATE
ROLLBACK;

-- 3A. Alice resends. Expect true because the old rejected request ID survives.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'alice', true);
SELECT public.send_friend_request(:'bob'::uuid) AS resent_request \gset
SELECT :'resent_request'::uuid <> :'first_request'::uuid AS resend_has_new_id;
COMMIT;

-- 4A. Bob accepts. Leave this transaction open and run 4B.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.accept_friend_request(:'resent_request'::uuid) AS first_chat \gset

-- 4B. In B, as postgres, capture the resent request ID and accept it.
SELECT id AS resent_request FROM public.friend_requests
WHERE sender_id = :'alice'::uuid AND receiver_id = :'bob'::uuid AND status = 'pending' \gset
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.accept_friend_request(:'resent_request'::uuid) AS retried_chat \gset
-- Once B waits, COMMIT in A. In B the UUID must equal A's first_chat and
-- both columns below must be true. COMMIT in B.
SELECT :'retried_chat'::uuid AS chat_id,
       (SELECT count(*) = 1 FROM public.chats
        WHERE pair_low = least(:'alice'::uuid, :'bob'::uuid)
          AND pair_high = greatest(:'alice'::uuid, :'bob'::uuid)) AS one_chat,
       (SELECT count(*) = 2 FROM public.chat_participants
        WHERE chat_id = :'retried_chat'::uuid) AS two_members;
COMMIT;

-- 5. In either session, a later decline of the accepted request fails PC003.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'bob', true);
SELECT public.reject_friend_request(:'resent_request'::uuid);
\echo :SQLSTATE
ROLLBACK;

-- 5B. Alice retries sending after they are connected. Expect PC002.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.sub', :'alice', true);
SELECT public.send_friend_request(:'bob'::uuid);
\echo :SQLSTATE
ROLLBACK;

-- 6. As postgres, check terminal history, then verify the database uniqueness
-- constraint itself, independently of the RPC and advisory locks.
SELECT status, count(*) FROM public.friend_requests
WHERE least(sender_id, receiver_id) = least(:'alice'::uuid, :'bob'::uuid)
  AND greatest(sender_id, receiver_id) = greatest(:'alice'::uuid, :'bob'::uuid)
GROUP BY status ORDER BY status;
-- Expect one accepted and one rejected row. The insert should fail with
-- SQLSTATE 23505 and constraint chats_unique_pair.
BEGIN;
INSERT INTO public.chats (pair_low, pair_high)
VALUES (least(:'alice'::uuid, :'bob'::uuid), greatest(:'alice'::uuid, :'bob'::uuid));
\echo :SQLSTATE
ROLLBACK;
