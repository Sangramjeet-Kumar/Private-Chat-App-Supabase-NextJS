-- Apply before deploying browser-generated message IDs.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS a
    JOIN pg_catalog.pg_class AS t ON t.oid = a.attrelid
    JOIN pg_catalog.pg_constraint AS c ON c.conrelid = t.oid
    WHERE t.oid = 'public.messages'::regclass AND t.relrowsecurity
      AND a.attname = 'id' AND a.atttypid = 'uuid'::regtype
      AND a.atthasdef AND NOT a.attisdropped
      AND c.contype = 'p' AND c.conkey = ARRAY[a.attnum]
  ) THEN
    RAISE EXCEPTION 'Expected public.messages.id to be the UUID primary key with a default and messages RLS enabled.';
  END IF;
END;
$$;

-- Existing membership and sender INSERT policies still apply.
GRANT INSERT (id) ON public.messages TO authenticated;

COMMIT;
