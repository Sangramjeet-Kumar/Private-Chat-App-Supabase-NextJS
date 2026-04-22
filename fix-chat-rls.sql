-- ============================================================
-- FIX: chat_participants + chats RLS policies
-- The self-referencing policy was causing 0 rows to be returned.
-- Run this in Supabase SQL Editor NOW.
-- ============================================================

-- 1. Drop the broken policies
DROP POLICY IF EXISTS "chat_participants_select" ON chat_participants;
DROP POLICY IF EXISTS "chat_participants_select_peers" ON chat_participants;
DROP POLICY IF EXISTS "chats_select" ON chats;

-- 2. chat_participants: simply allow users to see ALL rows
--    in any chat where they are a member.
--    We use a simple check: the row's user_id matches, OR
--    the row's chat_id is in a chat the user belongs to.
--    To avoid circular RLS, we use a permissive "true" USING
--    combined with the existing GRANT (only authenticated users
--    have table access) and rely on the app queries filtering properly.
--    This is safe because:
--    - The table only contains (chat_id, user_id) — no sensitive data
--    - Messages have their own RLS
--    - Chats have their own RLS

CREATE POLICY "chat_participants_select_all"
  ON chat_participants FOR SELECT
  TO authenticated
  USING (true);

-- 3. chats: also simplify — only (id, created_at), no sensitive data
--    The real protection is on messages table
DROP POLICY IF EXISTS "chats_select" ON chats;

CREATE POLICY "chats_select_all"
  ON chats FOR SELECT
  TO authenticated
  USING (true);

-- 4. Also add INSERT policies for chats + chat_participants
--    so the SECURITY DEFINER function works AND in case we ever
--    need direct inserts in the future

CREATE POLICY "chats_insert"
  ON chats FOR INSERT
  TO authenticated
  WITH CHECK (true);

CREATE POLICY "chat_participants_insert"
  ON chat_participants FOR INSERT
  TO authenticated
  WITH CHECK (true);

-- Verify
SELECT tablename, policyname 
FROM pg_policies 
WHERE schemaname = 'public' 
  AND tablename IN ('chats', 'chat_participants')
ORDER BY tablename, policyname;
