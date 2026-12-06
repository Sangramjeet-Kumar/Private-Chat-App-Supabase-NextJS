-- Read-only. Run after applying the message ID migration. Expect all true.
SELECT jsonb_build_object(
  'id_is_uuid_primary_key_with_default', EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS a
    JOIN pg_catalog.pg_constraint AS c ON c.conrelid = a.attrelid
    WHERE a.attrelid = 'public.messages'::regclass
      AND a.attname = 'id' AND a.atttypid = 'uuid'::regtype
      AND a.atthasdef AND NOT a.attisdropped
      AND c.contype = 'p' AND c.conkey = ARRAY[a.attnum]
  ),
  'authenticated_can_insert_id', pg_catalog.has_column_privilege('authenticated', 'public.messages', 'id', 'INSERT'),
  'authenticated_cannot_update_id', NOT pg_catalog.has_column_privilege('authenticated', 'public.messages', 'id', 'UPDATE'),
  'anonymous_cannot_insert_id', NOT pg_catalog.has_column_privilege('anon', 'public.messages', 'id', 'INSERT'),
  'message_rls_enabled', (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.messages'::regclass)
) AS message_send_idempotency;
