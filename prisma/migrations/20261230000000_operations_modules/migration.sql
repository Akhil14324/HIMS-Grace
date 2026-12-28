-- CreateEnum
CREATE TYPE "BloodGroup" AS ENUM ('A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG');

-- CreateEnum
CREATE TYPE "BloodComponent" AS ENUM ('WHOLE_BLOOD', 'RED_CELLS', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE');

-- CreateEnum
CREATE TYPE "BloodUnitStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'ISSUED', 'TRANSFUSED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "BloodRequestStatus" AS ENUM ('REQUESTED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ConcernKind" AS ENUM ('COMPLAINT', 'SUGGESTION', 'PRAISE');

-- CreateEnum
CREATE TYPE "ConcernStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "VoucherStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REFUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InfectionKind" AS ENUM ('SURGICAL_SITE', 'URINARY_CATHETER', 'CENTRAL_LINE', 'VENTILATOR', 'OTHER_HOSPITAL', 'COMMUNITY');

-- CreateEnum
CREATE TYPE "ExposureKind" AS ENUM ('NEEDLE_STICK', 'SPLASH', 'INHALATION', 'CONTACT', 'OTHER');

-- CreateEnum
CREATE TYPE "Employment" AS ENUM ('PERMANENT', 'CONTRACT', 'VISITING', 'TRAINEE');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'HALF_DAY', 'ABSENT');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REFUSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "blood_unit" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "component" "BloodComponent" NOT NULL,
    "group" "BloodGroup" NOT NULL,
    "collectedOn" DATE,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "volumeMl" INTEGER,
    "testedBySupplier" BOOLEAN NOT NULL,
    "status" "BloodUnitStatus" NOT NULL DEFAULT 'AVAILABLE',
    "requestId" UUID,
    "discardReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "blood_unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blood_request" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "component" "BloodComponent" NOT NULL,
    "units" INTEGER NOT NULL,
    "urgency" "Priority" NOT NULL DEFAULT 'ROUTINE',
    "reason" TEXT NOT NULL,
    "neededAt" TIMESTAMPTZ(3),
    "orderedById" UUID NOT NULL,
    "patientGroup" "BloodGroup",
    "groupTestedById" UUID,
    "groupTestedAt" TIMESTAMPTZ(3),
    "status" "BloodRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "closeReason" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "blood_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crossmatch" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "compatible" BOOLEAN NOT NULL,
    "note" TEXT,
    "testedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "crossmatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blood_issue" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "issuedById" UUID NOT NULL,
    "takenBy" TEXT NOT NULL,
    "exceptionReason" TEXT,
    "startedAt" TIMESTAMPTZ(3),
    "startedById" UUID,
    "checkedById" UUID,
    "finishedAt" TIMESTAMPTZ(3),
    "finishedById" UUID,
    "givenMl" INTEGER,
    "reaction" BOOLEAN,
    "reactionDetails" TEXT,
    "returnedAt" TIMESTAMPTZ(3),
    "returnReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "blood_issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "concern" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "patientId" UUID,
    "personName" TEXT,
    "phone" TEXT,
    "kind" "ConcernKind" NOT NULL,
    "category" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "channel" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "ConcernStatus" NOT NULL DEFAULT 'OPEN',
    "assignedToId" UUID,
    "dueAt" TIMESTAMPTZ(3),
    "resolution" TEXT,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedById" UUID,
    "timesReopened" INTEGER NOT NULL DEFAULT 0,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "concern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "concern_event" (
    "id" UUID NOT NULL,
    "concernId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "concern_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rating" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "patientId" UUID,
    "channel" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "average" DECIMAL(3,2) NOT NULL,
    "comment" TEXT,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "rating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "vendorId" UUID,
    "payeeName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "invoiceNumber" TEXT,
    "invoiceDate" DATE NOT NULL,
    "dueOn" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "vendorId" UUID,
    "payeeName" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "reference" TEXT,
    "paidOn" DATE NOT NULL,
    "note" TEXT,
    "status" "VoucherStatus" NOT NULL DEFAULT 'REQUESTED',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "supplier_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment_line" (
    "id" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "receiptId" UUID,
    "expenseId" UUID,
    "vendorReturnId" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "supplier_payment_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "infection_case" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "admissionId" UUID,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "kind" "InfectionKind" NOT NULL,
    "onsetOn" DATE NOT NULL,
    "organism" TEXT,
    "multiResistant" BOOLEAN NOT NULL DEFAULT false,
    "isolation" BOOLEAN NOT NULL DEFAULT false,
    "details" TEXT NOT NULL,
    "notifiable" BOOLEAN NOT NULL DEFAULT false,
    "authorityToldOn" DATE,
    "authorityReference" TEXT,
    "closedAt" TIMESTAMPTZ(3),
    "closedById" UUID,
    "closeNote" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "infection_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_exposure" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "personName" TEXT NOT NULL,
    "kind" "ExposureKind" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "description" TEXT NOT NULL,
    "actionTaken" TEXT,
    "followUpOn" DATE,
    "closedAt" TIMESTAMPTZ(3),
    "closeNote" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "staff_exposure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_topic" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "questions" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "audit_topic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_audit" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "topicId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "doneOn" DATE NOT NULL,
    "answers" JSONB NOT NULL,
    "passed" INTEGER NOT NULL,
    "asked" INTEGER NOT NULL,
    "finding" TEXT,
    "action" TEXT,
    "actionDueOn" DATE,
    "actionDoneAt" TIMESTAMPTZ(3),
    "actionNote" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "quality_audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_member" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "userId" UUID,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "phone" TEXT,
    "emergencyContact" TEXT,
    "employment" "Employment" NOT NULL DEFAULT 'PERMANENT',
    "joinedOn" DATE,
    "leftOn" DATE,
    "registrationNumber" TEXT,
    "registrationValidTo" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "staff_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roster_entry" (
    "id" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "roster_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance" (
    "id" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'PRESENT',
    "inAt" TIMESTAMPTZ(3),
    "outAt" TIMESTAMPTZ(3),
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "staffId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "fromDay" DATE NOT NULL,
    "toDay" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'REQUESTED',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "leave_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_training" (
    "id" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "heldOn" DATE NOT NULL,
    "validTo" DATE,
    "cancelledAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "staff_training_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "blood_unit_branchId_status_idx" ON "blood_unit"("branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "blood_unit_branchId_source_number_component_key" ON "blood_unit"("branchId", "source", "number", "component");

-- CreateIndex
CREATE UNIQUE INDEX "blood_request_number_key" ON "blood_request"("number");

-- CreateIndex
CREATE UNIQUE INDEX "blood_request_requestKey_key" ON "blood_request"("requestKey");

-- CreateIndex
CREATE INDEX "blood_request_branchId_status_idx" ON "blood_request"("branchId", "status");

-- CreateIndex
CREATE INDEX "blood_request_patientId_idx" ON "blood_request"("patientId");

-- CreateIndex
CREATE INDEX "crossmatch_requestId_idx" ON "crossmatch"("requestId");

-- CreateIndex
CREATE INDEX "crossmatch_unitId_idx" ON "crossmatch"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "blood_issue_number_key" ON "blood_issue"("number");

-- CreateIndex
CREATE INDEX "blood_issue_requestId_idx" ON "blood_issue"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "blood_issue_one_open" ON "blood_issue"("unitId") WHERE ("returnedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "concern_number_key" ON "concern"("number");

-- CreateIndex
CREATE UNIQUE INDEX "concern_requestKey_key" ON "concern"("requestKey");

-- CreateIndex
CREATE INDEX "concern_branchId_status_idx" ON "concern"("branchId", "status");

-- CreateIndex
CREATE INDEX "concern_assignedToId_idx" ON "concern"("assignedToId");

-- CreateIndex
CREATE INDEX "concern_event_concernId_idx" ON "concern_event"("concernId");

-- CreateIndex
CREATE UNIQUE INDEX "rating_requestKey_key" ON "rating"("requestKey");

-- CreateIndex
CREATE INDEX "rating_branchId_createdAt_idx" ON "rating"("branchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "expense_number_key" ON "expense"("number");

-- CreateIndex
CREATE UNIQUE INDEX "expense_requestKey_key" ON "expense"("requestKey");

-- CreateIndex
CREATE INDEX "expense_branchId_invoiceDate_idx" ON "expense"("branchId", "invoiceDate");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_number_key" ON "supplier_payment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_requestKey_key" ON "supplier_payment"("requestKey");

-- CreateIndex
CREATE INDEX "supplier_payment_branchId_status_idx" ON "supplier_payment"("branchId", "status");

-- CreateIndex
CREATE INDEX "supplier_payment_line_paymentId_idx" ON "supplier_payment_line"("paymentId");

-- CreateIndex
CREATE INDEX "supplier_payment_line_receiptId_idx" ON "supplier_payment_line"("receiptId");

-- CreateIndex
CREATE INDEX "supplier_payment_line_expenseId_idx" ON "supplier_payment_line"("expenseId");

-- CreateIndex
CREATE INDEX "supplier_payment_line_vendorReturnId_idx" ON "supplier_payment_line"("vendorReturnId");

-- CreateIndex
CREATE UNIQUE INDEX "infection_case_number_key" ON "infection_case"("number");

-- CreateIndex
CREATE UNIQUE INDEX "infection_case_requestKey_key" ON "infection_case"("requestKey");

-- CreateIndex
CREATE INDEX "infection_case_branchId_onsetOn_idx" ON "infection_case"("branchId", "onsetOn");

-- CreateIndex
CREATE INDEX "infection_case_admissionId_idx" ON "infection_case"("admissionId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_exposure_number_key" ON "staff_exposure"("number");

-- CreateIndex
CREATE UNIQUE INDEX "staff_exposure_requestKey_key" ON "staff_exposure"("requestKey");

-- CreateIndex
CREATE INDEX "staff_exposure_branchId_occurredAt_idx" ON "staff_exposure"("branchId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "audit_topic_hospitalId_title_key" ON "audit_topic"("hospitalId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "quality_audit_number_key" ON "quality_audit"("number");

-- CreateIndex
CREATE UNIQUE INDEX "quality_audit_requestKey_key" ON "quality_audit"("requestKey");

-- CreateIndex
CREATE INDEX "quality_audit_branchId_doneOn_idx" ON "quality_audit"("branchId", "doneOn");

-- CreateIndex
CREATE UNIQUE INDEX "staff_member_userId_key" ON "staff_member"("userId");

-- CreateIndex
CREATE INDEX "staff_member_branchId_idx" ON "staff_member"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_member_hospitalId_number_key" ON "staff_member"("hospitalId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "shift_branchId_code_key" ON "shift"("branchId", "code");

-- CreateIndex
CREATE INDEX "roster_entry_day_idx" ON "roster_entry"("day");

-- CreateIndex
CREATE INDEX "attendance_day_idx" ON "attendance"("day");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_staffId_day_key" ON "attendance"("staffId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_number_key" ON "leave_request"("number");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_requestKey_key" ON "leave_request"("requestKey");

-- CreateIndex
CREATE INDEX "leave_request_staffId_idx" ON "leave_request"("staffId");

-- CreateIndex
CREATE INDEX "leave_request_status_idx" ON "leave_request"("status");

-- CreateIndex
CREATE INDEX "staff_training_staffId_idx" ON "staff_training"("staffId");

-- AddForeignKey
ALTER TABLE "blood_unit" ADD CONSTRAINT "blood_unit_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_unit" ADD CONSTRAINT "blood_unit_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "blood_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_orderedById_fkey" FOREIGN KEY ("orderedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crossmatch" ADD CONSTRAINT "crossmatch_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "blood_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crossmatch" ADD CONSTRAINT "crossmatch_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "blood_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crossmatch" ADD CONSTRAINT "crossmatch_testedById_fkey" FOREIGN KEY ("testedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_issue" ADD CONSTRAINT "blood_issue_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "blood_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_issue" ADD CONSTRAINT "blood_issue_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "blood_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blood_issue" ADD CONSTRAINT "blood_issue_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concern" ADD CONSTRAINT "concern_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concern" ADD CONSTRAINT "concern_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concern" ADD CONSTRAINT "concern_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concern" ADD CONSTRAINT "concern_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concern_event" ADD CONSTRAINT "concern_event_concernId_fkey" FOREIGN KEY ("concernId") REFERENCES "concern"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rating" ADD CONSTRAINT "rating_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rating" ADD CONSTRAINT "rating_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rating" ADD CONSTRAINT "rating_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense" ADD CONSTRAINT "expense_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense" ADD CONSTRAINT "expense_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_line" ADD CONSTRAINT "supplier_payment_line_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "supplier_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_line" ADD CONSTRAINT "supplier_payment_line_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "goods_receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_line" ADD CONSTRAINT "supplier_payment_line_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_line" ADD CONSTRAINT "supplier_payment_line_vendorReturnId_fkey" FOREIGN KEY ("vendorReturnId") REFERENCES "vendor_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_exposure" ADD CONSTRAINT "staff_exposure_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_exposure" ADD CONSTRAINT "staff_exposure_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_topic" ADD CONSTRAINT "audit_topic_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_audit" ADD CONSTRAINT "quality_audit_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_audit" ADD CONSTRAINT "quality_audit_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "audit_topic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_audit" ADD CONSTRAINT "quality_audit_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_member" ADD CONSTRAINT "staff_member_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_member" ADD CONSTRAINT "staff_member_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_member" ADD CONSTRAINT "staff_member_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_member" ADD CONSTRAINT "staff_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roster_entry" ADD CONSTRAINT "roster_entry_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "staff_member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roster_entry" ADD CONSTRAINT "roster_entry_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "staff_member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "staff_member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_training" ADD CONSTRAINT "staff_training_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "staff_member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Hand-written rules.
-- ───── Blood ─────
ALTER TABLE "blood_unit" ADD CONSTRAINT "blood_unit_held" CHECK (("status" IN ('RESERVED', 'ISSUED', 'TRANSFUSED')) = ("requestId" IS NOT NULL));
ALTER TABLE "blood_unit" ADD CONSTRAINT "blood_unit_discarded" CHECK (("status" = 'DISCARDED') = ("discardReason" IS NOT NULL));
ALTER TABLE "blood_unit" ADD CONSTRAINT "blood_unit_dates" CHECK ("collectedOn" IS NULL OR "collectedOn" < "expiresAt");
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_units" CHECK ("units" BETWEEN 1 AND 50);
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_group" CHECK (num_nonnulls("patientGroup", "groupTestedById", "groupTestedAt") IN (0, 3));
-- Two people check the bag at the bedside, in this order: started, finished. A bag that was started is never taken back.
ALTER TABLE "blood_issue" ADD CONSTRAINT "blood_issue_steps" CHECK (
  num_nonnulls("startedAt", "startedById", "checkedById") IN (0, 3) AND ("checkedById" IS NULL OR "checkedById" <> "startedById")
  AND num_nonnulls("finishedAt", "finishedById", "reaction") IN (0, 3) AND ("finishedAt" IS NULL OR "startedAt" IS NOT NULL)
  AND ("returnedAt" IS NULL OR ("startedAt" IS NULL AND "returnReason" IS NOT NULL))
  AND (NOT coalesce("reaction", false) OR length(trim(coalesce("reactionDetails", ''))) > 0));

-- ───── Staff ─────
ALTER TABLE "shift" ADD CONSTRAINT "shift_times" CHECK ("startMinute" BETWEEN 0 AND 1439 AND "minutes" BETWEEN 30 AND 1440);
ALTER TABLE "roster_entry" ADD CONSTRAINT "roster_entry_times" CHECK ("startsAt" < "endsAt");
ALTER TABLE "roster_entry" ADD CONSTRAINT "roster_entry_no_overlap" EXCLUDE USING gist ("staffId" WITH =, tstzrange("startsAt", "endsAt") WITH &&) WHERE ("cancelledAt" IS NULL);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_times" CHECK (("outAt" IS NULL OR ("inAt" IS NOT NULL AND "inAt" <= "outAt")) AND ("status" <> 'ABSENT' OR "inAt" IS NULL));
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_days" CHECK ("fromDay" <= "toDay");
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_decided" CHECK (("status" IN ('APPROVED', 'REFUSED')) <= ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL));
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_no_overlap" EXCLUDE USING gist ("staffId" WITH =, daterange("fromDay", "toDay", '[]') WITH &&) WHERE ("status" IN ('REQUESTED', 'APPROVED'));
ALTER TABLE "staff_member" ADD CONSTRAINT "staff_member_dates" CHECK ("leftOn" IS NULL OR "joinedOn" IS NULL OR "joinedOn" <= "leftOn");

-- ───── Quality ─────
ALTER TABLE "infection_case" ADD CONSTRAINT "infection_case_closed" CHECK (num_nonnulls("closedAt", "closedById", "closeNote") IN (0, 3));
ALTER TABLE "staff_exposure" ADD CONSTRAINT "staff_exposure_closed" CHECK (num_nonnulls("closedAt", "closeNote") IN (0, 2));
ALTER TABLE "quality_audit" ADD CONSTRAINT "quality_audit_score" CHECK ("asked" >= 0 AND "passed" BETWEEN 0 AND "asked");
ALTER TABLE "quality_audit" ADD CONSTRAINT "quality_audit_action" CHECK (("actionDueOn" IS NULL OR "action" IS NOT NULL) AND num_nonnulls("actionDoneAt", "actionNote") IN (0, 2));

-- ───── What the hospital owes ─────
ALTER TABLE "expense" ADD CONSTRAINT "expense_amounts" CHECK ("amount" > 0 AND "taxAmount" >= 0 AND "taxAmount" < "amount");
ALTER TABLE "expense" ADD CONSTRAINT "expense_cancelled" CHECK (num_nonnulls("cancelledAt", "cancelReason") IN (0, 2));
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_amount" CHECK ("amount" > 0);
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_reference" CHECK ("mode" = 'CASH' OR length(trim(coalesce("reference", ''))) > 0);
-- Nobody approves their own payment, whatever the application does.
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_two_people" CHECK ("status" <> 'APPROVED' OR ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL AND "createdById" IS NOT NULL AND "decidedById" <> "createdById"));
ALTER TABLE "supplier_payment_line" ADD CONSTRAINT "supplier_payment_line_for" CHECK (
  num_nonnulls("receiptId", "expenseId", "vendorReturnId") = 1 AND CASE WHEN "vendorReturnId" IS NULL THEN "amount" > 0 ELSE "amount" < 0 END);

-- A decided payment is an entry in the books: it can only be cancelled, with a reason, and what it paid never changes.
CREATE FUNCTION guard_supplier_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'supplier_payment: rows cannot be deleted'; END IF;
  IF (NEW."amount", NEW."branchId", NEW."payeeName", NEW."mode", NEW."paidOn", NEW."number") IS DISTINCT FROM (OLD."amount", OLD."branchId", OLD."payeeName", OLD."mode", OLD."paidOn", OLD."number")
    OR NEW."vendorId" IS DISTINCT FROM OLD."vendorId" OR NEW."reference" IS DISTINCT FROM OLD."reference" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
    OR (OLD."status" IN ('REFUSED', 'CANCELLED') AND NEW."status" <> OLD."status") OR (OLD."status" = 'APPROVED' AND NEW."status" NOT IN ('APPROVED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'supplier_payment: a payment can only be decided or cancelled';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER supplier_payment_guard BEFORE UPDATE OR DELETE ON "supplier_payment" FOR EACH ROW EXECUTE FUNCTION guard_supplier_payment();
CREATE TRIGGER supplier_payment_no_truncate BEFORE TRUNCATE ON "supplier_payment" FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- ───── Feedback ─────
ALTER TABLE "concern" ADD CONSTRAINT "concern_resolved" CHECK (("status" IN ('RESOLVED', 'CLOSED')) <= (num_nonnulls("resolution", "resolvedAt", "resolvedById") = 3));
ALTER TABLE "rating" ADD CONSTRAINT "rating_average" CHECK ("average" BETWEEN 1 AND 5);

-- ───── Append-only tables ─────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crossmatch', 'supplier_payment_line', 'concern_event', 'rating'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t || '_no_truncate', t);
    EXECUTE format('REVOKE UPDATE ON %I FROM hims_app', t);
  END LOOP;
END;
$$;
