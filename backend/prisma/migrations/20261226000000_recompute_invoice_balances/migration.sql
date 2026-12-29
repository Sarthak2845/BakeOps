-- #45: payments on an invoice used to ignore the order's advance, leaving
-- fully paid orders PARTIAL with the advance still "due". Recompute every
-- invoiced order with the corrected rule:
--   received   = advance + payments on its invoice
--   balanceDue = max(0, total - received)
--   status     = UNPAID if nothing received, PAID if nothing due, else PARTIAL
-- Only these derived fields change; running it again changes nothing.

WITH settled AS (
  SELECT
    o."id" AS "orderId",
    GREATEST(0, o."totalAmount" - (o."advancePaid" + COALESCE(p."paid", 0))) AS "balanceDue"
  FROM "Invoice" i
  JOIN "Order" o ON o."id" = i."orderId"
  LEFT JOIN (
    SELECT "invoiceId", SUM("amount") AS "paid" FROM "Payment" GROUP BY "invoiceId"
  ) p ON p."invoiceId" = i."id"
)
UPDATE "Order" o
SET "balanceDue" = s."balanceDue"
FROM settled s
WHERE o."id" = s."orderId";

WITH settled AS (
  SELECT
    i."id" AS "invoiceId",
    o."advancePaid" + COALESCE(p."paid", 0) AS "received",
    o."totalAmount" AS "total"
  FROM "Invoice" i
  JOIN "Order" o ON o."id" = i."orderId"
  LEFT JOIN (
    SELECT "invoiceId", SUM("amount") AS "paid" FROM "Payment" GROUP BY "invoiceId"
  ) p ON p."invoiceId" = i."id"
)
UPDATE "Invoice" i
SET "paymentStatus" = (
  CASE
    WHEN s."received" <= 0 THEN 'UNPAID'
    WHEN s."received" >= s."total" THEN 'PAID'
    ELSE 'PARTIAL'
  END
)::"PaymentStatus"
FROM settled s
WHERE i."id" = s."invoiceId";
