-- Run with the migration owner against the target database. These queries never change rows.
SELECT n.nspname AS schema_name,c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced,
       array(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid=c.oid
             AND a.attnum>0 AND NOT a.attisdropped
             AND a.attname IN ('org_id','organization_id','hub_id','user_id','seller','buyer','owner','guest','provider','demander')
             ORDER BY a.attnum) AS scope_columns,
       (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid) AS policy_count,
       (SELECT count(*) FROM pg_constraint WHERE conrelid=c.oid AND contype='f') AS foreign_keys,
       (SELECT count(*) FROM pg_constraint WHERE conrelid=c.oid AND contype='c') AS checks,
       (SELECT count(*) FROM pg_index WHERE indrelid=c.oid AND indisunique AND indisvalid) AS unique_indexes,
       (SELECT count(*) FROM pg_index WHERE indrelid=c.oid AND indisvalid) AS indexes,
       array(SELECT tgname::text FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal AND tgenabled<>'D' ORDER BY tgname) AS triggers
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','trade','field_learning','terra_brain')
ORDER BY 1,2;

SELECT conrelid::regclass::text AS relation,conname,pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE NOT convalidated AND connamespace IN (
  SELECT oid FROM pg_namespace WHERE nspname IN ('public','trade','field_learning','terra_brain'))
ORDER BY 1,2;

SELECT schemaname,tablename,policyname,cmd,roles,qual,with_check
FROM pg_policies WHERE schemaname IN ('public','trade','field_learning','terra_brain')
ORDER BY 1,2,3;
