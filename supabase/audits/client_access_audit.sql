-- What can the public (anon) key and any signed-in user reach?
-- Read only: nothing is changed. Every block reads the catalog only, except
-- block 7, which reads payment and lease ids (no personal data). Run each block
-- in the Supabase SQL editor.

-- 1. Tables a client role can touch while row level security is OFF. Every row
--    here is a table anyone with the app's public key can read or change.
SELECT c.relname AS table_name, g.grantee,
       string_agg(DISTINCT g.privilege_type, ', ') AS privileges
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN information_schema.role_table_grants g
  ON g.table_schema = n.nspname AND g.table_name = c.relname
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND NOT c.relrowsecurity
  AND g.grantee IN ('anon', 'authenticated', 'PUBLIC')
GROUP BY 1, 2
ORDER BY 1, 2;

-- 2. Policies open to everyone: "true" as the condition, or the public role.
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (qual = 'true' OR with_check = 'true' OR roles && ARRAY['anon', 'public']::name[])
ORDER BY tablename, policyname;

-- 3. Functions that run with the owner's rights and that a client can call.
--    Expected after 122: current_user_hotel_role, current_user_hotel_group_member
--    and trigger functions only.
SELECT p.oid::regprocedure AS function,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS signed_in
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND (has_function_privilege('anon', p.oid, 'EXECUTE')
    OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
ORDER BY 1;

-- 4. Views that bypass the reader's own rights.
SELECT c.relname AS view_name, c.reloptions
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'v'
  AND NOT coalesce('security_invoker=true' = ANY (c.reloptions)
    OR 'security_invoker=on' = ANY (c.reloptions), false)
  AND (has_table_privilege('anon', c.oid, 'SELECT')
    OR has_table_privilege('authenticated', c.oid, 'SELECT'))
ORDER BY 1;

-- 5. Storage buckets and whether anyone can read them by address.
SELECT id, public, file_size_limit, allowed_mime_types
FROM storage.buckets
ORDER BY public DESC, id;

-- 6. Storage rules that let a client list, read or write files.
SELECT policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
ORDER BY policyname;

-- 7. Payments that already carry more than one lease or more than one deposit
--    hold. Expected: no rows. Migration 122 skips its unique indexes while any
--    row shows here.
SELECT 'lease' AS kind, transaction_id AS payment, count(*) AS copies,
       array_agg(id ORDER BY created_at) AS ids
FROM public.rental_agreements
WHERE transaction_id IS NOT NULL
GROUP BY transaction_id HAVING count(*) > 1
UNION ALL
SELECT 'deposit hold', source_transaction_id, count(*),
       array_agg(id ORDER BY created_at)
FROM public.deposit_holds
WHERE source_transaction_id IS NOT NULL
GROUP BY source_transaction_id HAVING count(*) > 1;

-- 8. Rights that every NEW table or function receives automatically. A client
--    role listed here means the next migration is open until it says otherwise.
SELECT pg_get_userbyid(d.defaclrole) AS created_by,
       coalesce(n.nspname, '(any schema)') AS schema,
       d.defaclobjtype AS kind, d.defaclacl AS rights
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public' OR n.nspname IS NULL
ORDER BY 1, 3;

-- 9. Column rights given to a client role one column at a time. They survive a
--    REVOKE on the whole table, so block 1 does not show them.
SELECT table_name, grantee, privilege_type,
       string_agg(column_name, ', ' ORDER BY column_name) AS columns
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;

-- 10. Tables whose changes are broadcast live to connected apps.
SELECT schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
ORDER BY 1, 2;

-- 11. What the public listing view shows: its definition, to check which
--     listing states and which owner columns anyone with the key can read.
SELECT pg_get_viewdef('public.public_property_details'::regclass, true);
