-- Run only in an approved rollback; refuses while imported claim items exist.
BEGIN;
LOCK TABLE "channel_external_refs" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "channel_external_refs" WHERE "entity_type" = 'claim_item') THEN
    RAISE EXCEPTION 'Imported claim items exist; restore a backup or preserve the records before rollback';
  END IF;
END $$;
DROP FUNCTION "stock_return"(uuid, uuid, integer, uuid);
ALTER TABLE "channel_external_refs" DROP CONSTRAINT "channel_external_refs_entity_type_known";
ALTER TABLE "channel_external_refs" ADD CONSTRAINT "channel_external_refs_entity_type_known"
  -- Spelled as Postgres stored the original, so the schema compares equal after rollback.
  CHECK (("entity_type")::text = ANY (ARRAY[('order'::character varying)::text, ('product'::character varying)::text, ('variant'::character varying)::text]));
COMMIT;
