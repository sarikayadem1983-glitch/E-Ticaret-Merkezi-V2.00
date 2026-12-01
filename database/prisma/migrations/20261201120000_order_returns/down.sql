-- Run only in an approved rollback. Drops the return requests; no other table refers to them.
-- Stock movements written by approvals stay (reason 'return'), as for INT-TY-03b.
BEGIN;
DROP TABLE "order_return_items";
DROP TABLE "order_returns";
COMMIT;
