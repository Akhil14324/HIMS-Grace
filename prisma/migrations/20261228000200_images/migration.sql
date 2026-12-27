-- CreateEnum
CREATE TYPE "ImageKind" AS ENUM ('LOGO', 'SIGNATURE', 'SCAN');

-- CreateTable
CREATE TABLE "stored_image" (
    "id" UUID NOT NULL,
    "kind" "ImageKind" NOT NULL,
    "hospitalId" UUID,
    "userId" UUID,
    "serviceRequestId" UUID,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "withdrawnAt" TIMESTAMPTZ(3),
    "withdrawnById" UUID,
    "withdrawReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "stored_image_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stored_image_hospitalId_idx" ON "stored_image"("hospitalId");

-- CreateIndex
CREATE INDEX "stored_image_userId_idx" ON "stored_image"("userId");

-- CreateIndex
CREATE INDEX "stored_image_serviceRequestId_idx" ON "stored_image"("serviceRequestId");

-- AddForeignKey
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written rules.
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_owner" CHECK (
  ("kind" = 'LOGO' AND "hospitalId" IS NOT NULL AND num_nonnulls("userId", "serviceRequestId") = 0)
  OR ("kind" = 'SIGNATURE' AND "userId" IS NOT NULL AND num_nonnulls("hospitalId", "serviceRequestId") = 0)
  OR ("kind" = 'SCAN' AND "serviceRequestId" IS NOT NULL AND num_nonnulls("hospitalId", "userId") = 0));
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_type" CHECK ("contentType" IN ('image/png', 'image/jpeg') AND octet_length("bytes") BETWEEN 1 AND 2500000);
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_withdrawn" CHECK ("withdrawnAt" IS NULL OR length(trim(coalesce("withdrawReason", ''))) > 0);

-- The picture itself never changes: it can only be withdrawn, once.
CREATE FUNCTION guard_stored_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'stored_image: rows cannot be deleted'; END IF;
  IF OLD."withdrawnAt" IS NOT NULL OR NEW."withdrawnAt" IS NULL
    OR (to_jsonb(NEW) - 'bytes' - 'withdrawnAt' - 'withdrawnById' - 'withdrawReason') IS DISTINCT FROM (to_jsonb(OLD) - 'bytes' - 'withdrawnAt' - 'withdrawnById' - 'withdrawReason')
    OR NEW."bytes" IS DISTINCT FROM OLD."bytes" THEN
    RAISE EXCEPTION 'stored_image: a picture can only be withdrawn';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stored_image_guard BEFORE UPDATE OR DELETE ON "stored_image" FOR EACH ROW EXECUTE FUNCTION guard_stored_image();
CREATE TRIGGER stored_image_no_truncate BEFORE TRUNCATE ON "stored_image" FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
