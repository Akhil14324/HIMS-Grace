-- CreateEnum
CREATE TYPE "EnhancementStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SurgerySide" AS ENUM ('LEFT', 'RIGHT', 'BOTH', 'NOT_APPLICABLE');

-- AlterTable
ALTER TABLE "stored_image" ADD COLUMN     "branchId" UUID,
ADD COLUMN     "documentDate" DATE,
ADD COLUMN     "patientId" UUID,
ADD COLUMN     "title" TEXT;

-- AlterTable
ALTER TABLE "surgery_booking_procedure" ADD COLUMN     "side" "SurgerySide",
ADD COLUMN     "sideChangedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "claim_enhancement" (
    "id" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "status" "EnhancementStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedAmount" DECIMAL(12,2) NOT NULL,
    "approvedAmount" DECIMAL(12,2),
    "approvalNumber" TEXT,
    "reason" TEXT NOT NULL,
    "answer" TEXT,
    "requestKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "claim_enhancement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "claim_enhancement_requestKey_key" ON "claim_enhancement"("requestKey");

-- CreateIndex
CREATE INDEX "claim_enhancement_claimId_idx" ON "claim_enhancement"("claimId");

-- CreateIndex
CREATE INDEX "stored_image_patientId_idx" ON "stored_image"("patientId");

-- AddForeignKey
ALTER TABLE "claim_enhancement" ADD CONSTRAINT "claim_enhancement_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "insurance_claim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Hand-written rules.
-- A consented side changes only through setSide, which moves this moment forward.
ALTER TABLE "surgery_booking_procedure" ADD CONSTRAINT "surgery_booking_procedure_side_set" CHECK ("sideChangedAt" IS NULL OR "side" IS NOT NULL);

ALTER TABLE "claim_enhancement" ADD CONSTRAINT "claim_enhancement_amounts" CHECK (
  "requestedAmount" > 0 AND ("status" = 'APPROVED') = ("approvedAmount" IS NOT NULL) AND ("approvedAmount" IS NULL OR "approvedAmount" > 0));
-- One question to the payer at a time.
CREATE UNIQUE INDEX "claim_enhancement_one_open" ON "claim_enhancement"("claimId") WHERE "status" = 'REQUESTED';

ALTER TABLE "stored_image" DROP CONSTRAINT "stored_image_owner";
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_owner" CHECK (
  ("kind" = 'LOGO' AND "hospitalId" IS NOT NULL AND num_nonnulls("userId", "serviceRequestId", "patientId", "branchId", "title", "documentDate") = 0)
  OR ("kind" = 'SIGNATURE' AND "userId" IS NOT NULL AND num_nonnulls("hospitalId", "serviceRequestId", "patientId", "branchId", "title", "documentDate") = 0)
  OR ("kind" = 'SCAN' AND "serviceRequestId" IS NOT NULL AND num_nonnulls("hospitalId", "userId", "patientId", "branchId", "title", "documentDate") = 0)
  OR ("kind" = 'DOCUMENT' AND num_nonnulls("patientId", "branchId") = 2 AND length(trim(coalesce("title", ''))) > 0 AND num_nonnulls("hospitalId", "userId", "serviceRequestId") = 0));
ALTER TABLE "stored_image" DROP CONSTRAINT "stored_image_type";
ALTER TABLE "stored_image" ADD CONSTRAINT "stored_image_type" CHECK (
  ("contentType" IN ('image/png', 'image/jpeg') OR ("kind" = 'DOCUMENT' AND "contentType" = 'application/pdf')) AND octet_length("bytes") BETWEEN 1 AND 2500000);
