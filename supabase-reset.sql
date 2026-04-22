-- ============================================================
-- PrivyChat — Clean Schema Apply Script
-- Run AFTER the drop/cleanup script.
-- All policies, function, and realtime setup from scratch.
-- ============================================================


-- ────────────────────────────────────────────────────────────
-- 1. GRANTS (safe to re-run, idempotent)
-- ────────────────────────────────────────────────────────────

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT ALL ON profiles          TO authenticated;
GRANT ALL ON friend_requests   TO authenticated;
GRANT ALL ON chats             TO authenticated;
GRANT ALL ON chat_participants TO authenticated;
GRANT ALL ON messages          TO authenticated;


-- ────────────────────────────────────────────────────────────
-- 2. ENABLE RLS (already done, but idempotent)
-- ────────────────────────────────────────────────────────────

ALTER TABLE profiles          ENABLE ROW LEVEL SECURITY;
ALTER TABLE friend_requests   ENABLE ROW LEVEL SECURITY;
ALTER TABLE chats             ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages          ENABLE ROW LEVEL SECURITY;


-- ────────────────────────────────────────────────────────────
-- 3. RLS POLICIES — profiles
-- ────────────────────────────────────────────────────────────

-- All logged-in users can search/read any profile (needed for username lookup)
CREATE POLICY "profiles_select"
  ON profiles FOR SELECT
  TO authenticated
  USING (true);

-- Users can only create their own profile row
CREATE POLICY "profiles_insert"
  ON profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

-- Users can only edit their own profile row
CREATE POLICY "profiles_update"
  ON profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);


-- ────────────────────────────────────────────────────────────
-- 4. RLS POLICIES — friend_requests
-- ────────────────────────────────────────────────────────────

-- See requests you sent or received
CREATE POLICY "friend_requests_select"
  ON friend_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

-- Only the sender can create a request
CREATE POLICY "friend_requests_insert"
  ON friend_requests FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = sender_id);

-- Only the receiver can update status (accept/reject)
-- NOTE: accept_friend_request() bypasses this via SECURITY DEFINER
CREATE POLICY "friend_requests_update"
  ON friend_requests FOR UPDATE
  TO authenticated
  USING (auth.uid() = receiver_id);


-- ────────────────────────────────────────────────────────────
-- 5. RLS POLICIES — chats
-- ────────────────────────────────────────────────────────────

-- Only participants can see the chat row
CREATE POLICY "chats_select"
  ON chats FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM chat_participants cp
      WHERE cp.chat_id = chats.id
        AND cp.user_id = auth.uid()
    )
  );

-- ⚠️ No INSERT policy on chats — all inserts go through
-- the SECURITY DEFINER function below.


-- ────────────────────────────────────────────────────────────
-- 6. RLS POLICIES — chat_participants
-- ────────────────────────────────────────────────────────────

-- Only existing participants can see participant rows for their chats
CREATE POLICY "chat_participants_select"
  ON chat_participants FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM chat_participants cp2
      WHERE cp2.chat_id = chat_participants.chat_id
        AND cp2.user_id = auth.uid()
    )
  );

-- ⚠️ No INSERT policy on chat_participants — all inserts go through
-- the SECURITY DEFINER function below.


-- ────────────────────────────────────────────────────────────
-- 7. RLS POLICIES — messages
-- ────────────────────────────────────────────────────────────

-- Participants can read messages in their chats
CREATE POLICY "messages_select"
  ON messages FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM chat_participants cp
      WHERE cp.chat_id = messages.chat_id
        AND cp.user_id = auth.uid()
    )
  );

-- Participants can send messages (must be the sender)
CREATE POLICY "messages_insert"
  ON messages FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND EXISTS (
      SELECT 1 FROM chat_participants cp
      WHERE cp.chat_id = messages.chat_id
        AND cp.user_id = auth.uid()
    )
  );

-- Participants can update messages (needed for seen_at marking)
CREATE POLICY "messages_update"
  ON messages FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM chat_participants cp
      WHERE cp.chat_id = messages.chat_id
        AND cp.user_id = auth.uid()
    )
  );


-- ────────────────────────────────────────────────────────────
-- 8. SECURITY DEFINER FUNCTION — accept_friend_request
--
-- Runs as DB owner (bypasses RLS entirely).
-- Atomically:
--   1. Validates caller is the receiver of a pending request
--   2. Prevents duplicate chats (checks if 1:1 chat already exists)
--   3. Creates chat + adds both participants
--   4. Marks friend_request as accepted
--   5. Returns the chat_id
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION accept_friend_request(p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sender_id     uuid;
  v_receiver_id   uuid;
  v_chat_id       uuid;
  v_existing_chat uuid;
BEGIN
  -- 1. Load the request and make sure it's pending
  SELECT sender_id, receiver_id
  INTO v_sender_id, v_receiver_id
  FROM friend_requests
  WHERE id = p_request_id
    AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Friend request not found or already processed.';
  END IF;

  -- 2. Caller must be the receiver
  IF auth.uid() != v_receiver_id THEN
    RAISE EXCEPTION 'Only the receiver can accept this request.';
  END IF;

  -- 3. Check if a 1:1 chat already exists between these two users
  SELECT cp1.chat_id INTO v_existing_chat
  FROM chat_participants cp1
  JOIN chat_participants cp2
    ON cp1.chat_id = cp2.chat_id
  WHERE cp1.user_id = v_sender_id
    AND cp2.user_id = v_receiver_id
  LIMIT 1;

  IF v_existing_chat IS NOT NULL THEN
    -- Already have a chat — just mark accepted and return existing chat
    UPDATE friend_requests SET status = 'accepted' WHERE id = p_request_id;
    RETURN v_existing_chat;
  END IF;

  -- 4. Create the chat
  INSERT INTO chats DEFAULT VALUES RETURNING id INTO v_chat_id;

  -- 5. Add both users as participants
  INSERT INTO chat_participants (chat_id, user_id)
  VALUES (v_chat_id, v_sender_id), (v_chat_id, v_receiver_id)
  ON CONFLICT DO NOTHING;

  -- 6. Mark request accepted
  UPDATE friend_requests SET status = 'accepted' WHERE id = p_request_id;

  RETURN v_chat_id;
END;
$$;

GRANT EXECUTE ON FUNCTION accept_friend_request(uuid) TO authenticated;


-- ────────────────────────────────────────────────────────────
-- 9. REALTIME — add tables only if not already a member
-- ────────────────────────────────────────────────────────────

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['messages','friend_requests','chat_participants','profiles']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', tbl);
    END IF;
  END LOOP;
END $$;


-- ────────────────────────────────────────────────────────────
-- DONE ✓  Verify policies:
--
-- SELECT tablename, policyname
-- FROM pg_policies
-- WHERE schemaname = 'public'
-- ORDER BY tablename, policyname;
--
-- Expected: 3 on profiles, 3 on friend_requests,
--           1 on chats, 1 on chat_participants, 3 on messages
-- ────────────────────────────────────────────────────────────

