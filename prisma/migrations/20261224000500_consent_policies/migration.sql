-- Configurable consent wording, and who gave each consent.
-- CreateEnum
CREATE TYPE "ConsentGiver" AS ENUM ('PATIENT', 'GUARDIAN');

-- AlterTable
ALTER TABLE "patient_consent" ADD COLUMN     "contactId" UUID,
ADD COLUMN     "givenBy" "ConsentGiver",
ADD COLUMN     "note" TEXT;

-- CreateTable
CREATE TABLE "consent_policy" (
    "id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "isNotice" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "consent_policy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consent_policy_purpose_version_key" ON "consent_policy"("purpose", "version");

-- AddForeignKey
ALTER TABLE "consent_policy" ADD CONSTRAINT "consent_policy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_policy" ADD CONSTRAINT "consent_policy_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_consent" ADD CONSTRAINT "patient_consent_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "patient_contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Who gave it: nobody when it could not be obtained, and then the reason is required.
ALTER TABLE "patient_consent" ADD CONSTRAINT "patient_consent_giver"
  CHECK (("status"::text = 'UNAVAILABLE') = ("givenBy" IS NULL) AND ("status"::text <> 'UNAVAILABLE' OR "note" IS NOT NULL));
ALTER TABLE "patient_consent" ADD CONSTRAINT "patient_consent_guardian"
  CHECK (("givenBy" IS NOT DISTINCT FROM 'GUARDIAN') = ("contactId" IS NOT NULL));

ALTER TABLE "consent_policy" ADD CONSTRAINT "consent_policy_approval"
  CHECK (("approvedById" IS NULL) = ("approvedAt" IS NULL) AND "approvedById" <> "createdById");

-- Approved wording is what patients were asked about, so it never changes: draft a new version.
CREATE FUNCTION keep_approved_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."approvedAt" IS NOT NULL AND ROW(NEW."purpose", NEW."version", NEW."title", NEW."statement", NEW."isNotice", NEW."approvedById", NEW."approvedAt")
    IS DISTINCT FROM ROW(OLD."purpose", OLD."version", OLD."title", OLD."statement", OLD."isNotice", OLD."approvedById", OLD."approvedAt") THEN
    RAISE EXCEPTION 'approved consent wording cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consent_policy_keep_approved BEFORE UPDATE ON "consent_policy" FOR EACH ROW EXECUTE FUNCTION keep_approved_policy();
