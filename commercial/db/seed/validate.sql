-- Apply after catalog review, using the migration owner. Any invalid historical row
-- aborts validation without deleting or rewriting it.
DO $$
DECLARE c record;
BEGIN
 FOR c IN SELECT conrelid::regclass AS rel,conname FROM pg_constraint
   WHERE NOT convalidated AND connamespace IN (
     SELECT oid FROM pg_namespace WHERE nspname IN ('public','trade','field_learning','terra_brain'))
   ORDER BY conrelid,conname
 LOOP
   EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I',c.rel,c.conname);
 END LOOP;
END $$;
