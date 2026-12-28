-- AlterTable
ALTER TABLE "audit_log" ADD COLUMN     "openedById" UUID;

-- AlterTable
ALTER TABLE "session" ADD COLUMN     "openedFromId" UUID;

-- CreateIndex
CREATE INDEX "session_openedFromId_idx" ON "session"("openedFromId");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_openedFromId_fkey" FOREIGN KEY ("openedFromId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
