-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "followUpOfId" UUID,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "requestKey" UUID;

-- AlterTable
ALTER TABLE "queue_entry" ADD COLUMN     "completedAt" TIMESTAMPTZ(3),
ADD COLUMN     "encounterId" UUID,
ADD COLUMN     "priority" "Priority" NOT NULL DEFAULT 'ROUTINE',
ADD COLUMN     "prioritySetById" UUID,
ADD COLUMN     "tokenPrefix" TEXT NOT NULL DEFAULT 'T';

-- AlterTable
ALTER TABLE "visit" ADD COLUMN     "departmentId" UUID,
ADD COLUMN     "providerId" UUID,
ADD COLUMN     "walkIn" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "doctor_schedule" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "breakStartMinute" INTEGER,
    "breakEndMinute" INTEGER,
    "slotMinutes" INTEGER NOT NULL DEFAULT 15,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdById" UUID,
    "updatedById" UUID,

    CONSTRAINT "doctor_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_leave" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "cancelledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdById" UUID,
    "updatedById" UUID,

    CONSTRAINT "doctor_leave_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "queue_setting" (
    "departmentId" UUID NOT NULL,
    "tokenPrefix" TEXT NOT NULL,
    "startNumber" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,

    CONSTRAINT "queue_setting_pkey" PRIMARY KEY ("departmentId")
);

-- CreateTable
CREATE TABLE "appointment_event" (
    "id" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "fromStatus" "AppointmentStatus",
    "toStatus" "AppointmentStatus" NOT NULL,
    "fromStart" TIMESTAMPTZ(3),
    "toStart" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,
    "actorId" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "encounter_event" (
    "id" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "fromStatus" "EncounterStatus",
    "toStatus" "EncounterStatus" NOT NULL,
    "actorId" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encounter_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "doctor_schedule_userId_weekday_idx" ON "doctor_schedule"("userId", "weekday");

-- CreateIndex
CREATE INDEX "doctor_schedule_departmentId_idx" ON "doctor_schedule"("departmentId");

-- CreateIndex
CREATE INDEX "doctor_leave_userId_startsAt_idx" ON "doctor_leave"("userId", "startsAt");

-- CreateIndex
CREATE INDEX "appointment_event_appointmentId_occurredAt_idx" ON "appointment_event"("appointmentId", "occurredAt");

-- CreateIndex
CREATE INDEX "encounter_event_encounterId_occurredAt_idx" ON "encounter_event"("encounterId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_requestKey_key" ON "appointment"("requestKey");

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_followUpOfId_fkey" FOREIGN KEY ("followUpOfId") REFERENCES "appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_departmentId_branchId_fkey" FOREIGN KEY ("departmentId", "branchId") REFERENCES "department"("id", "branchId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_entry" ADD CONSTRAINT "queue_entry_encounterId_visitId_fkey" FOREIGN KEY ("encounterId", "visitId") REFERENCES "encounter"("id", "visitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "doctor_schedule" ADD CONSTRAINT "doctor_schedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_schedule" ADD CONSTRAINT "doctor_schedule_departmentId_branchId_fkey" FOREIGN KEY ("departmentId", "branchId") REFERENCES "department"("id", "branchId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "doctor_leave" ADD CONSTRAINT "doctor_leave_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_setting" ADD CONSTRAINT "queue_setting_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_event" ADD CONSTRAINT "appointment_event_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounter_event" ADD CONSTRAINT "encounter_event_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───── Hand-written rules ─────

-- A doctor cannot be booked twice at once, and neither can a patient.
ALTER TABLE "appointment" DROP CONSTRAINT "appointment_no_provider_overlap";
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_no_provider_overlap"
  EXCLUDE USING gist ("providerId" WITH =, tstzrange("scheduledStart", "scheduledEnd") WITH &&)
  WHERE ("providerId" IS NOT NULL AND "status" IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'));
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_no_patient_overlap"
  EXCLUDE USING gist ("patientId" WITH =, tstzrange("scheduledStart", "scheduledEnd") WITH &&)
  WHERE ("status" IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'));
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_not_own_follow_up" CHECK ("followUpOfId" <> "id");

-- Repeated check-in cannot make a second place in a queue.
CREATE UNIQUE INDEX "queue_entry_one_per_appointment" ON "queue_entry" ("appointmentId")
  WHERE ("appointmentId" IS NOT NULL AND "status" <> 'CANCELLED');
CREATE UNIQUE INDEX "queue_entry_one_active_per_patient" ON "queue_entry" ("departmentId", "queueDate", "patientId")
  WHERE ("status" IN ('WAITING', 'CALLED', 'IN_SERVICE', 'ON_HOLD'));

ALTER TABLE "doctor_schedule" ADD CONSTRAINT "doctor_schedule_times" CHECK (
  "weekday" BETWEEN 0 AND 6
  AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "endMinute" > "startMinute"
  AND "slotMinutes" BETWEEN 5 AND 240
  AND ("breakStartMinute" IS NULL) = ("breakEndMinute" IS NULL)
  AND ("breakStartMinute" IS NULL OR
       ("breakStartMinute" >= "startMinute" AND "breakEndMinute" <= "endMinute" AND "breakEndMinute" > "breakStartMinute"))
);
ALTER TABLE "doctor_leave" ADD CONSTRAINT "doctor_leave_period" CHECK ("endsAt" > "startsAt");
ALTER TABLE "queue_setting" ADD CONSTRAINT "queue_setting_values"
  CHECK ("tokenPrefix" ~ '^[A-Z0-9]{1,6}$' AND "startNumber" BETWEEN 1 AND 100000);

-- History is written once.
CREATE TRIGGER appointment_event_append_only BEFORE UPDATE OR DELETE ON "appointment_event" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER appointment_event_no_truncate BEFORE TRUNCATE ON "appointment_event" FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER encounter_event_append_only BEFORE UPDATE OR DELETE ON "encounter_event" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER encounter_event_no_truncate BEFORE TRUNCATE ON "encounter_event" FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
REVOKE UPDATE ON "appointment_event", "encounter_event" FROM hims_app;

-- A finished or cancelled encounter is a closed clinical record. Applies to every login.
CREATE FUNCTION guard_closed_encounter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."status" IN ('COMPLETED', 'CANCELLED') THEN
    RAISE EXCEPTION 'encounter: a closed encounter cannot be changed or removed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER encounter_closed_guard BEFORE UPDATE OR DELETE ON "encounter" FOR EACH ROW EXECUTE FUNCTION guard_closed_encounter();
