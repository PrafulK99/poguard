-- The reply as the buyer left it, saved with the decision. No email is sent.
-- Like the rest of the row it cannot be changed, and the 24-hour cleanup deletes it.
ALTER TABLE "human_reviews" ADD COLUMN "reply" TEXT;
