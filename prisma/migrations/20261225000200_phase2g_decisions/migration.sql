-- G2: why a waiting place was cancelled. G6: why a doctor took an encounter over.
ALTER TABLE "queue_entry" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "encounter_event" ADD COLUMN "note" TEXT;
