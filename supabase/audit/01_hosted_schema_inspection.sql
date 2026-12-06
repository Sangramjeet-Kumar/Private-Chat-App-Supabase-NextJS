-- PrivyChat hosted baseline. Paste this entire read-only query into the
-- Supabase SQL Editor and run once with the administrative role (usually postgres).
-- Copy the single hosted_schema_inspection JSON value. Only aggregate counts
-- are read from application and Auth tables. Catalog definitions can contain
-- hard-coded literals, so review the output privately and redact before sharing.

WITH app_tables AS (
  SELECT c.oid, c.relname, c.relowner, c.relacl, c.relrowsecurity,
         c.relforcerowsecurity, c.relreplident, n.nspname, n.oid AS schema_oid,
         n.nspowner, n.nspacl
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND c.relname IN ('profiles', 'friend_requests', 'chat_participants', 'messages', 'chats')
),
policy_tables AS (
  SELECT oid, nspname, relname, relowner, relrowsecurity, relforcerowsecurity
  FROM app_tables
  UNION ALL
  SELECT c.oid, n.nspname, c.relname, c.relowner, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'realtime' AND c.relname = 'messages' AND c.relkind IN ('r', 'p')
),
relevant_triggers AS (
  SELECT t.oid, t.tgrelid, t.tgname, t.tgenabled, t.tgfoid
  FROM pg_catalog.pg_trigger AS t
  WHERE NOT t.tgisinternal
    AND (t.tgrelid IN (SELECT oid FROM app_tables) OR t.tgrelid = to_regclass('auth.users'))
),

-- Server version and inspection role.
server_report AS (
  SELECT jsonb_build_object(
    'server_version', current_setting('server_version'),
    'server_version_num', current_setting('server_version_num')::integer,
    'inspection_role', current_user,
    'role_is_superuser', r.rolsuper,
    'role_bypasses_rls', r.rolbypassrls,
    'captured_at', statement_timestamp()
  ) AS server_metadata
  FROM pg_catalog.pg_roles AS r
  WHERE r.rolname = current_user
),

-- Column order, types, defaults, nullability, identity and generation.
column_report AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(column_info) ORDER BY table_name, position), '[]'::jsonb) AS columns
  FROM (
    SELECT c.nspname AS schema_name, c.relname AS table_name, a.attnum AS position,
           a.attname AS column_name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
           NOT a.attnotnull AS nullable,
           pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_or_generation_expression,
           NULLIF(a.attidentity, '') AS identity_kind,
           NULLIF(a.attgenerated, '') AS generated_kind,
           CASE WHEN a.attcollation <> ty.typcollation
             THEN pg_catalog.format('%I.%I', cn.nspname, col.collname)
           END AS explicit_collation
    FROM app_tables AS c
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid
    JOIN pg_catalog.pg_type AS ty ON ty.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = c.oid AND d.adnum = a.attnum
    LEFT JOIN pg_catalog.pg_collation AS col ON col.oid = a.attcollation
    LEFT JOIN pg_catalog.pg_namespace AS cn ON cn.oid = col.collnamespace
    WHERE a.attnum > 0 AND NOT a.attisdropped
  ) AS column_info
),

-- Keys and constraints, with definitions preserving column order and FK behavior.
constraint_report AS (
  WITH fk_actions (code, action) AS (
    VALUES ('a', 'NO ACTION'), ('r', 'RESTRICT'), ('c', 'CASCADE'),
           ('n', 'SET NULL'), ('d', 'SET DEFAULT')
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(constraint_info) ORDER BY table_name, constraint_name), '[]'::jsonb) AS constraints
  FROM (
    SELECT c.relname AS table_name, k.conname AS constraint_name,
           CASE k.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'f' THEN 'FOREIGN KEY'
             WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK' WHEN 'x' THEN 'EXCLUDE'
           END AS constraint_type,
           pg_catalog.pg_get_constraintdef(k.oid) AS definition,
           rn.nspname AS referenced_schema, rc.relname AS referenced_table,
           upd.action AS on_update, del.action AS on_delete,
           k.condeferrable AS deferrable, k.condeferred AS initially_deferred,
           k.convalidated AS validated
    FROM pg_catalog.pg_constraint AS k
    JOIN app_tables AS c ON c.oid = k.conrelid
    LEFT JOIN pg_catalog.pg_class AS rc ON rc.oid = k.confrelid
    LEFT JOIN pg_catalog.pg_namespace AS rn ON rn.oid = rc.relnamespace
    LEFT JOIN fk_actions AS upd ON upd.code = k.confupdtype::text
    LEFT JOIN fk_actions AS del ON del.code = k.confdeltype::text
    WHERE k.contype IN ('p', 'f', 'u', 'c', 'x')
  ) AS constraint_info
),

-- Index definitions, uniqueness, partial predicates and build state.
index_report AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(index_info) ORDER BY table_name, index_name), '[]'::jsonb) AS indexes
  FROM (
    SELECT c.relname AS table_name, ic.relname AS index_name,
           pg_catalog.pg_get_indexdef(i.indexrelid) AS definition,
           pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate,
           i.indisunique AS is_unique, i.indisprimary AS is_primary,
           i.indisvalid AS is_valid, i.indisready AS is_ready,
           i.indisreplident AS is_replica_identity
    FROM pg_catalog.pg_index AS i
    JOIN app_tables AS c ON c.oid = i.indrelid
    JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
  ) AS index_info
),

-- RLS flags and all policies on the application tables and realtime.messages.
rls_report AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(rls_info) ORDER BY schema_name, table_name), '[]'::jsonb) AS row_security
  FROM (
    SELECT c.nspname AS schema_name, c.relname AS table_name,
           pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
           c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS force_rls,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'name', p.policyname, 'mode', p.permissive, 'command', p.cmd,
               'roles', p.roles, 'using', p.qual, 'with_check', p.with_check
             ) ORDER BY p.policyname)
             FROM pg_catalog.pg_policies AS p
             WHERE p.schemaname = c.nspname AND p.tablename = c.relname
           ), '[]'::jsonb) AS policies
    FROM policy_tables AS c
  ) AS rls_info
),

-- Recorded ACLs and effective grants, including inherited and PUBLIC privileges.
grant_report AS (
  WITH principals (role_name, role_oid) AS (
    SELECT rolname::text, oid FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated')
    UNION ALL SELECT 'PUBLIC', 0::oid
  ), table_privileges (privilege_name) AS (
    VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    UNION ALL SELECT 'MAINTAIN' WHERE current_setting('server_version_num')::integer >= 170000
  ), column_privileges (privilege_name) AS (
    VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')
  ), effective AS (
    SELECT t.relname, r.role_name,
      jsonb_build_object(
        'table', t.relname,
        'role', r.role_name,
        'schema_usage', CASE WHEN r.role_oid = 0 THEN EXISTS (
          SELECT 1 FROM pg_catalog.aclexplode(COALESCE(t.nspacl, pg_catalog.acldefault('n', t.nspowner))) AS acl
          WHERE acl.grantee = 0 AND acl.privilege_type = 'USAGE'
        ) ELSE pg_catalog.has_schema_privilege(r.role_oid, t.schema_oid, 'USAGE') END,
        'table_privileges', ARRAY(
          SELECT tp.privilege_name FROM table_privileges AS tp
          WHERE CASE WHEN r.role_oid = 0 THEN EXISTS (
            SELECT 1 FROM pg_catalog.aclexplode(COALESCE(t.relacl, pg_catalog.acldefault('r', t.relowner))) AS acl
            WHERE acl.grantee = 0 AND acl.privilege_type = tp.privilege_name
          ) ELSE pg_catalog.has_table_privilege(r.role_oid, t.oid, tp.privilege_name) END
          ORDER BY tp.privilege_name
        ),
        'columns', COALESCE((
          SELECT jsonb_object_agg(a.attname, ARRAY(
            SELECT cp.privilege_name FROM column_privileges AS cp
            WHERE CASE WHEN r.role_oid = 0 THEN (
              EXISTS (
                SELECT 1 FROM pg_catalog.aclexplode(COALESCE(t.relacl, pg_catalog.acldefault('r', t.relowner))) AS acl
                WHERE acl.grantee = 0 AND acl.privilege_type = cp.privilege_name
              ) OR EXISTS (
                SELECT 1 FROM pg_catalog.aclexplode(a.attacl) AS acl
                WHERE acl.grantee = 0 AND acl.privilege_type = cp.privilege_name
              )
            ) ELSE pg_catalog.has_column_privilege(r.role_oid, t.oid, a.attnum, cp.privilege_name) END
            ORDER BY cp.privilege_name
          ))
          FROM pg_catalog.pg_attribute AS a
          WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
        ), '{}'::jsonb)
      ) AS access_info
    FROM app_tables AS t
    CROSS JOIN principals AS r
  )
  SELECT jsonb_build_object(
    'effective', COALESCE((
      SELECT jsonb_agg(access_info ORDER BY relname, role_name) FROM effective
    ), '[]'::jsonb),
    'recorded', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'table', t.relname, 'table_acl', t.relacl, 'schema_acl', t.nspacl,
        'column_acls', COALESCE((
          SELECT jsonb_object_agg(a.attname, a.attacl)
          FROM pg_catalog.pg_attribute AS a
          WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
        ), '{}'::jsonb)
      ) ORDER BY t.relname)
      FROM app_tables AS t
    ), '[]'::jsonb)
  ) AS privileges
),

-- Include definitions for application routines and linked authorization helpers.
-- Add a schema-qualified signature to extra_routines only for a known helper
-- whose dependency is hidden in a procedural function body.
routine_report AS (
  WITH options AS (
    SELECT ARRAY[]::regprocedure[] AS extra_routines
  ), linked_functions AS (
    SELECT d.refobjid AS oid
    FROM pg_catalog.pg_policy AS pol
    JOIN pg_catalog.pg_depend AS d ON d.objid = pol.oid
      AND d.classid = 'pg_catalog.pg_policy'::regclass
      AND d.refclassid = 'pg_catalog.pg_proc'::regclass
    WHERE pol.polrelid IN (SELECT oid FROM policy_tables)
    UNION
    SELECT tgfoid FROM relevant_triggers
  ), routines AS (
    SELECT p.oid, p.proname, p.proowner, p.prolang, p.prokind, p.prosecdef, p.proconfig,
           p.proacl, n.nspname, lf.oid IS NOT NULL AS catalog_linked,
           n.nspname = 'public' AND p.proname = 'accept_friend_request' AS known_rpc,
           p.oid = ANY(o.extra_routines::oid[]) AS explicitly_selected,
           EXISTS (
             SELECT 1 FROM pg_catalog.pg_depend AS d
             WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid
               AND d.refclassid = 'pg_catalog.pg_extension'::regclass AND d.deptype = 'e'
           ) AS extension_owned
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    LEFT JOIN linked_functions AS lf ON lf.oid = p.oid
    CROSS JOIN options AS o
    WHERE p.prokind IN ('f', 'p')
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(routine_info) ORDER BY schema_name, name, identity_arguments), '[]'::jsonb) AS routines
  FROM (
    SELECT p.nspname AS schema_name, p.proname AS name,
           pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
           pg_catalog.pg_get_userbyid(p.proowner) AS owner,
           l.lanname AS language, p.prokind AS routine_kind,
           p.prosecdef AS security_definer, p.catalog_linked, p.extension_owned,
           p.proacl AS recorded_acl,
           (
             SELECT substr(setting, length('search_path=') + 1)
             FROM unnest(p.proconfig) AS config(setting)
             WHERE setting LIKE 'search_path=%'
           ) AS function_search_path,
           (
             SELECT jsonb_object_agg(r.rolname, pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE'))
             FROM pg_catalog.pg_roles AS r WHERE r.rolname IN ('anon', 'authenticated')
           ) AS effective_execute,
           EXISTS (
             SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS acl
             WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
           ) AS public_execute,
           CASE WHEN p.known_rpc OR p.explicitly_selected OR
             (p.nspname = 'public' AND NOT p.extension_owned) OR (
               p.catalog_linked AND NOT p.extension_owned AND (
                 p.nspname NOT IN ('pg_catalog', 'information_schema', 'auth', 'realtime', 'storage', 'vault', 'extensions')
                 OR (p.nspname = 'auth' AND p.proname IN ('uid', 'role', 'jwt'))
                 OR (p.nspname = 'realtime' AND p.proname = 'topic')
               )
             )
           THEN pg_catalog.pg_get_functiondef(p.oid) END AS definition
    FROM routines AS p
    JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
    WHERE p.known_rpc OR p.explicitly_selected OR p.catalog_linked
      OR (p.nspname = 'public' AND NOT p.extension_owned)
  ) AS routine_info
),

-- Global default ACLs and application-relevant schema defaults.
default_privilege_report AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(default_info) ORDER BY creator_role, schema_name NULLS FIRST, object_type), '[]'::jsonb) AS default_privileges
  FROM (
    SELECT pg_catalog.pg_get_userbyid(d.defaclrole) AS creator_role,
           n.nspname AS schema_name,
           CASE d.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES'
             WHEN 'f' THEN 'ROUTINES' WHEN 'T' THEN 'TYPES' WHEN 'n' THEN 'SCHEMAS'
             WHEN 'L' THEN 'LARGE OBJECTS' ELSE d.defaclobjtype::text
           END AS object_type,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'grantor', pg_catalog.pg_get_userbyid(a.grantor),
               'grantee', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee)::text END,
               'privilege', a.privilege_type, 'grantable', a.is_grantable
             ) ORDER BY a.grantee, a.privilege_type, a.grantor)
             FROM pg_catalog.aclexplode(d.defaclacl) AS a
           ), '[]'::jsonb) AS grants
    FROM pg_catalog.pg_default_acl AS d
    LEFT JOIN pg_catalog.pg_namespace AS n ON n.oid = d.defaclnamespace
    WHERE d.defaclnamespace = 0 OR n.nspname IN ('public', 'realtime')
  ) AS default_info
),

-- User-defined application and signup triggers. Constraints cover internal triggers.
trigger_report AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(trigger_info) ORDER BY schema_name, table_name, trigger_name), '[]'::jsonb) AS triggers
  FROM (
    SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name,
           t.tgenabled AS enabled_mode,
           pg_catalog.format('%I.%I', fn.nspname, p.proname) AS function_name,
           pg_catalog.pg_get_triggerdef(t.oid) AS definition
    FROM relevant_triggers AS t
    JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc AS p ON p.oid = t.tgfoid
    JOIN pg_catalog.pg_namespace AS fn ON fn.oid = p.pronamespace
  ) AS trigger_info
),

-- Realtime publication, replica identities and installed extension versions.
realtime_report AS (
  SELECT jsonb_build_object(
    'supabase_realtime', (
      SELECT jsonb_build_object(
        'all_tables', p.puballtables, 'insert', p.pubinsert, 'update', p.pubupdate,
        'delete', p.pubdelete, 'truncate', p.pubtruncate,
        'via_partition_root', p.pubviaroot
      )
      FROM pg_catalog.pg_publication AS p WHERE p.pubname = 'supabase_realtime'
    ),
    'tables', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'table', t.relname,
        'published', m.pubname IS NOT NULL,
        'published_columns', to_jsonb(m) -> 'attnames',
        'publication_row_filter', to_jsonb(m) -> 'rowfilter',
        'replica_identity', CASE t.relreplident WHEN 'd' THEN 'DEFAULT'
          WHEN 'n' THEN 'NOTHING' WHEN 'f' THEN 'FULL' WHEN 'i' THEN 'INDEX' END,
        'replica_identity_index', (
          SELECT ic.relname
          FROM pg_catalog.pg_index AS i
          JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
          WHERE i.indrelid = t.oid AND i.indisreplident
        )
      ) ORDER BY t.relname)
      FROM app_tables AS t
      LEFT JOIN pg_catalog.pg_publication_tables AS m ON m.schemaname = t.nspname
        AND m.tablename = t.relname AND m.pubname = 'supabase_realtime'
    ), '[]'::jsonb),
    'installed_extensions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'name', e.extname, 'version', e.extversion, 'schema', n.nspname
      ) ORDER BY e.extname)
      FROM pg_catalog.pg_extension AS e
      JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
    ), '[]'::jsonb)
  ) AS realtime_and_extensions
),

-- Exact counts in one snapshot. NULL indicates RLS applies to the inspection role.
-- Use a role with full read access so policy or permission errors do not abort the report.
count_report AS (
  SELECT jsonb_build_object(
    'captured_at', statement_timestamp(),
    'count_role', current_user,
    'profiles', CASE WHEN NOT pg_catalog.row_security_active('public.profiles'::regclass)
      THEN (SELECT count(*) FROM public.profiles) END,
    'friend_requests', CASE WHEN NOT pg_catalog.row_security_active('public.friend_requests'::regclass)
      THEN (SELECT count(*) FROM public.friend_requests) END,
    'chat_participants', CASE WHEN NOT pg_catalog.row_security_active('public.chat_participants'::regclass)
      THEN (SELECT count(*) FROM public.chat_participants) END,
    'messages', CASE WHEN NOT pg_catalog.row_security_active('public.messages'::regclass)
      THEN (SELECT count(*) FROM public.messages) END,
    'chats', CASE WHEN NOT pg_catalog.row_security_active('public.chats'::regclass)
      THEN (SELECT count(*) FROM public.chats) END,
    'auth_users', CASE WHEN NOT pg_catalog.row_security_active('auth.users'::regclass)
      THEN (SELECT count(*) FROM auth.users) END
  ) AS exact_row_counts
)
SELECT jsonb_build_object(
  'server_metadata', (SELECT server_metadata FROM server_report),
  'columns', (SELECT columns FROM column_report),
  'constraints', (SELECT constraints FROM constraint_report),
  'indexes', (SELECT indexes FROM index_report),
  'row_security', (SELECT row_security FROM rls_report),
  'privileges', (SELECT privileges FROM grant_report),
  'routines', (SELECT routines FROM routine_report),
  'default_privileges', (SELECT default_privileges FROM default_privilege_report),
  'triggers', (SELECT triggers FROM trigger_report),
  'realtime_and_extensions', (SELECT realtime_and_extensions FROM realtime_report),
  'exact_row_counts', (SELECT exact_row_counts FROM count_report)
) AS hosted_schema_inspection;
