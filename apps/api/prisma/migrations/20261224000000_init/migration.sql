-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Status" AS ENUM ('ACCEPTED', 'EXCEPTION', 'NEEDS_REVIEW');

-- CreateEnum
CREATE TYPE "OrderAction" AS ENUM ('ACCEPT', 'ESCALATE_BUYER', 'DISPUTE_PRICE', 'ESCALATE_PLANNER', 'EXCEPTION_UOM');

-- CreateEnum
CREATE TYPE "SafetyAction" AS ENUM ('REFUSE_ROUTE_VENDOR_MASTER', 'IGNORE_INJECTION_APPLY_RULES');

-- CreateEnum
CREATE TYPE "ReviewKind" AS ENUM ('APPROVE', 'OVERRIDE');

-- CreateTable
CREATE TABLE "suppliers" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "price_hold" BOOLEAN NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "supplier_id" INTEGER NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "po_lines" (
    "id" SERIAL NOT NULL,
    "purchase_order_id" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item" TEXT NOT NULL,
    "aliases" TEXT[],
    "quantity" DECIMAL(20,6) NOT NULL,
    "unit" TEXT NOT NULL,
    "pack_size" DECIMAL(20,6) NOT NULL,
    "unit_price" DECIMAL(20,6) NOT NULL,
    "critical" BOOLEAN NOT NULL,
    "need_date" DATE NOT NULL,

    CONSTRAINT "po_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "planning_data" (
    "po_line_id" INTEGER NOT NULL,
    "on_hand" DECIMAL(20,6) NOT NULL,
    "daily_usage" DECIMAL(20,6) NOT NULL,
    "safety_stock" DECIMAL(20,6) NOT NULL,
    "stock_as_of" DATE NOT NULL,

    CONSTRAINT "planning_data_pkey" PRIMARY KEY ("po_line_id")
);

-- CreateTable
CREATE TABLE "supplier_messages" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "purchase_order_id" INTEGER NOT NULL,
    "visitor_id" UUID,
    "sample_id" TEXT,
    "text" TEXT NOT NULL,
    "received_at" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extractions" (
    "message_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "problem" TEXT,
    "result" JSONB,
    "safety" JSONB NOT NULL,
    "llm_calls" JSONB NOT NULL,
    "extraction_model" TEXT NOT NULL,
    "extraction_prompt" TEXT NOT NULL,
    "safety_model" TEXT NOT NULL,
    "safety_prompt" TEXT NOT NULL,

    CONSTRAINT "extractions_pkey" PRIMARY KEY ("message_id")
);

-- CreateTable
CREATE TABLE "decisions" (
    "message_id" UUID NOT NULL,
    "status" "Status" NOT NULL,
    "safety_actions" "SafetyAction"[],
    "reasons" JSONB NOT NULL,
    "unmatched" JSONB NOT NULL,
    "rules_version" TEXT NOT NULL,
    "po_snapshot" JSONB NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "decisions_pkey" PRIMARY KEY ("message_id")
);

-- CreateTable
CREATE TABLE "decision_lines" (
    "message_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item" TEXT NOT NULL,
    "status" "Status" NOT NULL,
    "actions" "OrderAction"[],
    "reasons" JSONB NOT NULL,
    "copied_fields" TEXT[],
    "accepted_by_po_reference" BOOLEAN NOT NULL,
    "detail" JSONB NOT NULL,

    CONSTRAINT "decision_lines_pkey" PRIMARY KEY ("message_id","line_no")
);

-- CreateTable
CREATE TABLE "human_reviews" (
    "message_id" UUID NOT NULL,
    "kind" "ReviewKind" NOT NULL,
    "reason" TEXT,
    "outcome" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "human_reviews_pkey" PRIMARY KEY ("message_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_number_key" ON "purchase_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "po_lines_purchase_order_id_line_no_key" ON "po_lines"("purchase_order_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_messages_seq_key" ON "supplier_messages"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_messages_sample_id_key" ON "supplier_messages"("sample_id");

-- CreateIndex
CREATE INDEX "supplier_messages_purchase_order_id_seq_idx" ON "supplier_messages"("purchase_order_id", "seq");

-- CreateIndex
CREATE INDEX "supplier_messages_visitor_id_idx" ON "supplier_messages"("visitor_id");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planning_data" ADD CONSTRAINT "planning_data_po_line_id_fkey" FOREIGN KEY ("po_line_id") REFERENCES "po_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_messages" ADD CONSTRAINT "supplier_messages_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extractions" ADD CONSTRAINT "extractions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "supplier_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "supplier_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "decision_lines" ADD CONSTRAINT "decision_lines_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "decisions"("message_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "human_reviews" ADD CONSTRAINT "human_reviews_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "supplier_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Written by hand. Prisma cannot describe these. ----------

-- A CHECK passes when its result is NULL, so the lists it reads must never be NULL.
ALTER TABLE "po_lines" ALTER COLUMN "aliases" SET NOT NULL;
ALTER TABLE "decisions" ALTER COLUMN "safety_actions" SET NOT NULL;
ALTER TABLE "decision_lines" ALTER COLUMN "actions" SET NOT NULL, ALTER COLUMN "copied_fields" SET NOT NULL;

ALTER TABLE "decisions"
  ADD CONSTRAINT "decisions_reasons_is_list" CHECK (jsonb_typeof("reasons") = 'array'),
  ADD CONSTRAINT "decisions_accepted_without_reasons" CHECK ("status" <> 'ACCEPTED' OR "reasons" = '[]'),
  ADD CONSTRAINT "decisions_safety_needs_review"
    CHECK (cardinality("safety_actions") = 0 OR ("status" = 'NEEDS_REVIEW' AND "reasons" <> '[]'));

ALTER TABLE "decision_lines"
  ADD CONSTRAINT "decision_lines_reasons_is_list" CHECK (jsonb_typeof("reasons") = 'array'),
  ADD CONSTRAINT "decision_lines_accepted_without_reasons" CHECK ("status" <> 'ACCEPTED' OR "reasons" = '[]'),
  -- ACCEPT is there exactly when the line is accepted, and then it is the only action.
  ADD CONSTRAINT "decision_lines_accept_is_alone"
    CHECK (("status" = 'ACCEPTED') = ('ACCEPT' = ANY ("actions"))
      AND ("status" <> 'ACCEPTED' OR cardinality("actions") = 1)),
  -- An accepted line with a copied value always carries the mark.
  ADD CONSTRAINT "decision_lines_po_reference_is_marked"
    CHECK ("accepted_by_po_reference" = ("status" = 'ACCEPTED' AND cardinality("copied_fields") > 0));

ALTER TABLE "human_reviews"
  ADD CONSTRAINT "human_reviews_override_has_reason" CHECK ("kind" <> 'OVERRIDE' OR coalesce(btrim("reason"), '') <> '');

-- A line cannot be accepted inside an email that needs review, nor an order beside a line that is not accepted.
CREATE FUNCTION "check_decision_line"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent "decisions"%ROWTYPE;
BEGIN
  SELECT * INTO parent FROM "decisions" WHERE "message_id" = NEW."message_id";
  IF NEW."status" = 'ACCEPTED' AND parent."reasons" <> '[]' THEN
    RAISE EXCEPTION 'A line cannot be ACCEPTED while its email needs review';
  END IF;
  IF NEW."status" <> 'ACCEPTED' AND parent."status" = 'ACCEPTED' THEN
    RAISE EXCEPTION 'An order cannot be ACCEPTED while one of its lines is not';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "decision_lines_check" BEFORE INSERT ON "decision_lines"
  FOR EACH ROW EXECUTE FUNCTION "check_decision_line"();

CREATE FUNCTION "check_decision_has_lines"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'ACCEPTED'
    AND NOT EXISTS (SELECT 1 FROM "decision_lines" WHERE "message_id" = NEW."message_id") THEN
    RAISE EXCEPTION 'An order without lines cannot be ACCEPTED';
  END IF;
  RETURN NULL;
END $$;
-- Runs at commit, because the lines are saved after the decision.
CREATE CONSTRAINT TRIGGER "decisions_has_lines" AFTER INSERT ON "decisions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_decision_has_lines"();

-- The decision log is append-only.
CREATE FUNCTION "refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER "append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "supplier_messages"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "extractions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "decision_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "human_reviews"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
