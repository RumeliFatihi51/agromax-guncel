BEGIN;
SET LOCAL lock_timeout='10s';
SELECT pg_advisory_xact_lock(17711717);
DO $$
DECLARE tables text;
BEGIN
  IF current_database() !~ '^agromax_seed_[a-z0-9_]+$'
     OR to_regclass('agromax_lab.seed_manifest') IS NULL THEN
    RAISE EXCEPTION 'Refusing cleanup outside the isolated seed database';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM agromax_lab.seed_manifest
    WHERE tag='demo/seed:agromax-postgres17-v1' AND db=current_database()) THEN
    RAISE EXCEPTION 'Workspace seed marker is missing';
  END IF;
  LOCK TABLE organizations,auth_users IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM organizations o WHERE NOT EXISTS (
    SELECT 1 FROM agromax_lab.seed_manifest s WHERE s.db=current_database() AND o.id=ANY(s.org_ids)))
    OR EXISTS (SELECT 1 FROM auth_users u WHERE NOT EXISTS (
    SELECT 1 FROM agromax_lab.seed_manifest s WHERE s.db=current_database() AND u.id=ANY(s.user_ids))) THEN
    RAISE EXCEPTION 'Unmanaged accounts present. No records removed.';
  END IF;
  SELECT string_agg(format('%I.%I',n.nspname,c.relname),', ' ORDER BY n.nspname,c.relname) INTO tables
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind='r' AND n.nspname IN ('public','trade','terra_brain','field_learning')
    AND (n.nspname,c.relname) NOT IN (('trade','admission_gate'),('field_learning','clearing_gate'))
    AND c.relname<>'__drizzle_migrations';
  IF tables IS NOT NULL THEN
    -- A lab reset is the only bulk removal path for these append-only rows.
    -- This operation is superuser-only, database-bound, and transactional.
    PERFORM set_config('session_replication_role','replica',true);
    EXECUTE 'TRUNCATE TABLE '||tables||' RESTART IDENTITY RESTRICT';
  END IF;
  DELETE FROM agromax_lab.seed_manifest WHERE db=current_database();
END $$;
COMMIT;
