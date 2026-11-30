-- Run only in an approved rollback. Drops the import history; no other table refers to it.
BEGIN;
DROP TABLE "import_jobs";
COMMIT;
