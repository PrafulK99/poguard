-- Notes about the whole email, such as "the chosen PO was used".
ALTER TABLE "decisions" ADD COLUMN "notes" JSONB NOT NULL DEFAULT '[]';

-- Which provider answered. Every answer so far was a stored one.
ALTER TABLE "extractions" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'fake';
ALTER TABLE "extractions" ALTER COLUMN "provider" DROP DEFAULT;

-- Each visitor has their own review of a message. Older reviews had no owner, so each gets a random
-- one: nobody sees them, and the cleanup below removes them.
ALTER TABLE "human_reviews" ADD COLUMN "visitor_id" UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "human_reviews" ALTER COLUMN "visitor_id" DROP DEFAULT;
ALTER TABLE "human_reviews" DROP CONSTRAINT "human_reviews_pkey",
  ADD CONSTRAINT "human_reviews_pkey" PRIMARY KEY ("message_id", "visitor_id");

-- The database sets these times itself. With CURRENT_TIMESTAMP as the default, Prisma would send its own.
ALTER TABLE "supplier_messages" ALTER COLUMN "created_at" SET DEFAULT statement_timestamp();
ALTER TABLE "decisions" ALTER COLUMN "created_at" SET DEFAULT statement_timestamp();
ALTER TABLE "human_reviews" ALTER COLUMN "created_at" SET DEFAULT statement_timestamp();

-- ---------- Written by hand. Prisma cannot describe these. ----------

-- Updates and TRUNCATE stay forbidden everywhere. Deletes are now checked row by row.
DROP TRIGGER "append_only" ON "supplier_messages";
DROP TRIGGER "append_only" ON "extractions";
DROP TRIGGER "append_only" ON "decisions";
DROP TRIGGER "append_only" ON "decision_lines";
DROP TRIGGER "append_only" ON "human_reviews";
CREATE TRIGGER "append_only" BEFORE UPDATE OR TRUNCATE ON "supplier_messages"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR TRUNCATE ON "extractions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR TRUNCATE ON "decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR TRUNCATE ON "decision_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();
CREATE TRIGGER "append_only" BEFORE UPDATE OR TRUNCATE ON "human_reviews"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_change"();

-- Only the cleanup function may delete, and even then only visitor data older than 24 hours.
-- So a mistake in the cleanup still cannot remove the log of a shared sample.
CREATE FUNCTION "check_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cutoff CONSTANT TIMESTAMPTZ := now() - interval '24 hours';
  message "supplier_messages"%ROWTYPE;
BEGIN
  IF current_setting('poguard.cleanup', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'supplier_messages' THEN
    message := OLD;
  ELSE
    SELECT * INTO message FROM "supplier_messages" WHERE "id" = OLD."message_id";
  END IF;
  IF message."visitor_id" IS NOT NULL AND message."created_at" < cutoff THEN
    RETURN OLD;
  END IF;
  -- A visitor's review of a shared sample is visitor data too. The sample and its log are not.
  IF TG_TABLE_NAME = 'human_reviews' THEN
    IF OLD."created_at" < cutoff THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% row is not expired visitor data', TG_TABLE_NAME;
END $$;
CREATE TRIGGER "check_delete" BEFORE DELETE ON "supplier_messages" FOR EACH ROW EXECUTE FUNCTION "check_delete"();
CREATE TRIGGER "check_delete" BEFORE DELETE ON "extractions" FOR EACH ROW EXECUTE FUNCTION "check_delete"();
CREATE TRIGGER "check_delete" BEFORE DELETE ON "decisions" FOR EACH ROW EXECUTE FUNCTION "check_delete"();
CREATE TRIGGER "check_delete" BEFORE DELETE ON "decision_lines" FOR EACH ROW EXECUTE FUNCTION "check_delete"();
CREATE TRIGGER "check_delete" BEFORE DELETE ON "human_reviews" FOR EACH ROW EXECUTE FUNCTION "check_delete"();

-- The one way to delete visitor data. It takes no arguments, so the 24 hours cannot be shortened.
CREATE FUNCTION "delete_expired_visitor_data"(OUT "messages" INTEGER, OUT "reviews" INTEGER) LANGUAGE plpgsql AS $$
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
  PERFORM set_config('poguard.cleanup', 'off', true);
END $$;
