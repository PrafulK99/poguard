-- One row for each submission, review or live LLM try, to count the limits. The address is saved only as a
-- code that cannot be turned back without a key. The cleanup deletes every row after 24 hours.
CREATE TABLE "usage_counts" (
  "id" SERIAL NOT NULL,
  "kind" TEXT NOT NULL,
  "visitor_id" UUID NOT NULL,
  "ip_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT "usage_counts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "usage_counts_kind_created_at_idx" ON "usage_counts" ("kind", "created_at");

-- ---------- Written by hand. Prisma cannot describe these. ----------

ALTER TABLE "usage_counts" ADD CONSTRAINT "usage_counts_kind_check" CHECK ("kind" IN ('save', 'live'));

-- Still the one way to delete visitor data, and it still takes no arguments. Any scheduler can call it:
-- pg_cron inside the database, or a GitHub Action from outside.
CREATE OR REPLACE FUNCTION "delete_expired_visitor_data"(OUT "messages" INTEGER, OUT "reviews" INTEGER) LANGUAGE plpgsql AS $$
DECLARE
  cutoff CONSTANT TIMESTAMPTZ := now() - interval '24 hours';
  expired UUID[];
BEGIN
  PERFORM set_config('poguard.cleanup', 'on', true);
  -- The lock makes a review that arrives now wait, and then fail because its message is gone.
  SELECT coalesce(array_agg("id"), '{}') INTO expired FROM (
    SELECT "id" FROM "supplier_messages"
    WHERE "visitor_id" IS NOT NULL AND "created_at" < cutoff
    ORDER BY "id" FOR UPDATE
  ) AS "locked";
  DELETE FROM "human_reviews" WHERE "message_id" = ANY (expired) OR "created_at" < cutoff;
  GET DIAGNOSTICS "reviews" = ROW_COUNT;
  DELETE FROM "decision_lines" WHERE "message_id" = ANY (expired);
  DELETE FROM "decisions" WHERE "message_id" = ANY (expired);
  DELETE FROM "extractions" WHERE "message_id" = ANY (expired);
  DELETE FROM "supplier_messages" WHERE "id" = ANY (expired);
  GET DIAGNOSTICS "messages" = ROW_COUNT;
  DELETE FROM "usage_counts" WHERE "created_at" < cutoff;
  PERFORM set_config('poguard.cleanup', 'off', true);
END $$;

-- Supabase can publish every table through its own web API. That must be turned off there. This is a second
-- lock: with no policies, only the tables' owner, which is POGuard itself, can read or write a row.
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "po_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "planning_data" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "extractions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "decision_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "human_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_counts" ENABLE ROW LEVEL SECURITY;
