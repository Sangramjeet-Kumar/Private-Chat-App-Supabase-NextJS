-- Run as postgres before B2. Every value under blocking_conflicts must be zero.
-- This checks hosted rows without returning account IDs or message content.
WITH chat_members AS (
  SELECT c.id, count(cp.user_id) AS member_count,
         (array_agg(cp.user_id ORDER BY cp.user_id))[1] AS pair_low,
         (array_agg(cp.user_id ORDER BY cp.user_id DESC))[1] AS pair_high
  FROM public.chats AS c
  LEFT JOIN public.chat_participants AS cp ON cp.chat_id = c.id
  GROUP BY c.id
), chat_pairs AS (
  SELECT pair_low, pair_high, count(*) AS chat_count
  FROM chat_members WHERE member_count = 2
  GROUP BY pair_low, pair_high
)
SELECT jsonb_build_object(
  'blocking_conflicts', jsonb_build_object(
    'chats_without_exactly_two_members', (SELECT count(*) FROM chat_members WHERE member_count <> 2),
    'pairs_with_duplicate_chats', (SELECT count(*) FROM chat_pairs WHERE chat_count > 1),
    'self_requests_or_unknown_status', (SELECT count(*) FROM public.friend_requests
      WHERE sender_id = receiver_id OR status IS NULL OR status NOT IN ('pending', 'accepted', 'rejected')),
    'pairs_with_multiple_pending_requests', (
      SELECT count(*) FROM (
        SELECT 1 FROM public.friend_requests WHERE status = 'pending'
        GROUP BY least(sender_id, receiver_id), greatest(sender_id, receiver_id)
        HAVING count(*) > 1
      ) AS duplicates
    ),
    'accepted_requests_without_a_chat', (
      SELECT count(*) FROM public.friend_requests AS fr WHERE fr.status = 'accepted'
        AND NOT EXISTS (
          SELECT 1 FROM chat_pairs AS p
          WHERE p.pair_low = least(fr.sender_id, fr.receiver_id)
            AND p.pair_high = greatest(fr.sender_id, fr.receiver_id)
        )
    )
  ),
  'pending_requests_for_existing_chats', (
    SELECT count(*) FROM public.friend_requests AS fr
    JOIN chat_pairs AS p ON p.pair_low = least(fr.sender_id, fr.receiver_id)
                        AND p.pair_high = greatest(fr.sender_id, fr.receiver_id)
    WHERE fr.status = 'pending'
  )
) AS b2_preflight;
