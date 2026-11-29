-- INT-TY-03b: marketplace returns (claims). Accepted claim items are imported once
-- (channel_external_refs, entity 'claim_item') and put the goods back into the
-- warehouse the order line shipped from, as a 'return' movement.

ALTER TABLE "channel_external_refs" DROP CONSTRAINT "channel_external_refs_entity_type_known";
ALTER TABLE "channel_external_refs" ADD CONSTRAINT "channel_external_refs_entity_type_known"
  CHECK ("entity_type" IN ('order', 'product', 'variant', 'claim_item'));

-- Restocks p_quantity units of an order line that has shipped (consumed reservations).
-- Never more than shipped minus already returned for that line (TS007). Returns the
-- number of movements written: 0 when the line never consumed stock (unmatched line,
-- company without warehouses), so the caller can count it as not restocked.
CREATE FUNCTION "stock_return"(p_tenant uuid, p_order_item uuid, p_quantity integer, p_created_by uuid)
  RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r stock_reservations%ROWTYPE;
  shipped integer;
  returned integer;
BEGIN
  IF p_tenant IS NULL OR p_tenant::text IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
    RAISE EXCEPTION 'STOCK_TENANT_MISMATCH' USING ERRCODE = 'TS006';
  END IF;
  IF p_order_item IS NULL OR p_quantity IS NULL OR p_quantity < 1 THEN
    RAISE EXCEPTION 'STOCK_INVALID_REQUEST' USING ERRCODE = 'TS005';
  END IF;
  -- Lock every consumed reservation of the line: concurrent returns of it serialise here.
  PERFORM 1 FROM stock_reservations
    WHERE tenant_id = p_tenant AND order_item_id = p_order_item AND status = 'consumed'
    FOR UPDATE;
  SELECT COALESCE(SUM(quantity), 0) INTO shipped FROM stock_reservations
    WHERE tenant_id = p_tenant AND order_item_id = p_order_item AND status = 'consumed';
  IF shipped = 0 THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO returned FROM stock_movements
    WHERE tenant_id = p_tenant AND reason = 'return' AND reference_type = 'order_item'
      AND reference_id = p_order_item;
  IF returned + p_quantity > shipped THEN
    RAISE EXCEPTION 'STOCK_RETURN_EXCEEDS' USING ERRCODE = 'TS007';
  END IF;
  -- Goods go back to the warehouse that shipped most of the line.
  SELECT * INTO r FROM stock_reservations
    WHERE tenant_id = p_tenant AND order_item_id = p_order_item AND status = 'consumed'
    ORDER BY quantity DESC, warehouse_id LIMIT 1;
  UPDATE stock_levels SET on_hand = on_hand + p_quantity, updated_at = now()
   WHERE tenant_id = p_tenant AND warehouse_id = r.warehouse_id AND variant_id = r.variant_id;
  INSERT INTO stock_movements (id, tenant_id, company_id, warehouse_id, variant_id, quantity, reason, reference_type, reference_id, created_by, created_at)
  VALUES (gen_random_uuid(), p_tenant, r.company_id, r.warehouse_id, r.variant_id, p_quantity, 'return', 'order_item', p_order_item, p_created_by, now());
  RETURN 1;
END $$;

REVOKE ALL ON FUNCTION "stock_return"(uuid, uuid, integer, uuid) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    GRANT EXECUTE ON FUNCTION "stock_return"(uuid, uuid, integer, uuid) TO tm_app;
  END IF;
END $$;
