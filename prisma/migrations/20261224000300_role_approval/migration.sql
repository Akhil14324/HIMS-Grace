-- Clinical roles wait for a second person before they grant anything.
ALTER TABLE "user_role" ADD COLUMN "pendingApproval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user_role" ADD COLUMN "approvedById" UUID;
ALTER TABLE "user_role" ADD COLUMN "approvedAt" TIMESTAMPTZ(3);

ALTER TABLE "user_role" ADD CONSTRAINT "user_role_second_person"
  CHECK ("approvedById" <> "createdById" AND "approvedById" <> "userId");
ALTER TABLE "user_role" ADD CONSTRAINT "user_role_approval_complete"
  CHECK (("approvedById" IS NULL) = ("approvedAt" IS NULL) AND NOT ("pendingApproval" AND "approvedById" IS NOT NULL));
