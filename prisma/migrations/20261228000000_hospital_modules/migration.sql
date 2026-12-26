-- CreateEnum
CREATE TYPE "PayerType" AS ENUM ('SELF', 'INSURANCE', 'COMPANY', 'SCHEME');

-- CreateEnum
CREATE TYPE "ConsultationKind" AS ENUM ('FIRST', 'FOLLOW_UP', 'EMERGENCY', 'INPATIENT', 'CROSS');

-- CreateEnum
CREATE TYPE "ChargeKind" AS ENUM ('SERVICE', 'ITEM', 'CONSULTATION', 'BED', 'PACKAGE', 'CONCESSION', 'OTHER');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('ADVANCE', 'SETTLEMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('CASH', 'UPI', 'CARD', 'BANK', 'CHEQUE');

-- CreateEnum
CREATE TYPE "ApprovalKind" AS ENUM ('CONCESSION', 'DUE', 'REFUND', 'CANCELLATION', 'CREDIT_LIMIT', 'DISCHARGE_OVERRIDE');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REFUSED', 'USED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('PREAUTH_REQUESTED', 'PREAUTH_APPROVED', 'SUBMITTED', 'SETTLED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PackageKind" AS ENUM ('TESTS', 'SURGERY');

-- CreateEnum
CREATE TYPE "PackageStart" AS ENUM ('ADMISSION', 'SURGERY', 'DAY_BEFORE_SURGERY');

-- CreateEnum
CREATE TYPE "RecordType" AS ENUM ('OP_NOTE', 'MEDICAL_ASSESSMENT', 'NURSING_ASSESSMENT', 'CARE_PLAN', 'PROGRESS_NOTE', 'NURSING_NOTE', 'PRE_ANAESTHESIA', 'THEATRE_NOTE', 'DISCHARGE_SUMMARY', 'LAB_REPORT', 'RADIOLOGY_REPORT');

-- CreateEnum
CREATE TYPE "VersionStatus" AS ENUM ('DRAFT', 'SIGNED');

-- CreateEnum
CREATE TYPE "DiagnosisKind" AS ENUM ('PROVISIONAL', 'FINAL');

-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('DRAFT', 'ISSUED', 'REPLACED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FoodTiming" AS ENUM ('BEFORE', 'AFTER', 'WITH', 'ANY');

-- CreateEnum
CREATE TYPE "DoseStatus" AS ENUM ('GIVEN', 'HELD', 'REFUSED');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('SENT', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "ConditionKind" AS ENUM ('PAST', 'SURGICAL', 'FAMILY', 'SOCIAL', 'MEDICINE');

-- CreateEnum
CREATE TYPE "ParameterKind" AS ENUM ('NUMBER', 'TEXT', 'CHOICE');

-- CreateEnum
CREATE TYPE "SampleStatus" AS ENUM ('COLLECTED', 'RECEIVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ResultFlag" AS ENUM ('NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH', 'ABNORMAL');

-- CreateEnum
CREATE TYPE "StudyStatus" AS ENUM ('BOOKED', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BedState" AS ENUM ('READY', 'CLEANING', 'OUT_OF_USE');

-- CreateEnum
CREATE TYPE "AdmissionKind" AS ENUM ('PLANNED', 'EMERGENCY', 'DAY_CARE');

-- CreateEnum
CREATE TYPE "AdmissionStatus" AS ENUM ('ADMITTED', 'DISCHARGED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AdmissionRequestStatus" AS ENUM ('REQUESTED', 'ADMITTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DischargeOutcome" AS ENUM ('CURED', 'IMPROVED', 'REFERRED', 'AGAINST_ADVICE', 'ABSCONDED', 'DIED');

-- CreateEnum
CREATE TYPE "CareOrderKind" AS ENUM ('DIET', 'INSTRUCTION', 'MONITORING', 'FLUID');

-- CreateEnum
CREATE TYPE "IncidentKind" AS ENUM ('FALL', 'MEDICINE_ERROR', 'NEAR_MISS', 'DRUG_REACTION', 'PRESSURE_SORE', 'OTHER');

-- CreateEnum
CREATE TYPE "BillHeading" AS ENUM ('ADMISSION', 'BED', 'CONSULTATION', 'CROSS_CONSULTATION', 'INVESTIGATION', 'SERVICE', 'PHARMACY', 'CONSUMABLE', 'SURGERY', 'PACKAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "DrugSchedule" AS ENUM ('NONE', 'H', 'H1', 'X');

-- CreateEnum
CREATE TYPE "StoreKind" AS ENUM ('CENTRAL', 'PHARMACY', 'DEPARTMENT', 'QUARANTINE');

-- CreateEnum
CREATE TYPE "MovementKind" AS ENUM ('RECEIPT', 'RECEIPT_REVERSAL', 'ISSUE_OUT', 'ISSUE_IN', 'SALE', 'SALE_RETURN', 'CONSUMPTION', 'CONSUMPTION_REVERSAL', 'VENDOR_RETURN', 'COUNT_GAIN', 'COUNT_LOSS', 'OPENING');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('REQUESTED', 'PART_ISSUED', 'ISSUED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CountStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "InteractionLevel" AS ENUM ('CONTRAINDICATED', 'MAJOR', 'MODERATE', 'MINOR');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('BOOKED', 'IN_THEATRE', 'RECOVERY', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AnaesthesiaType" AS ENUM ('NONE', 'LOCAL', 'REGIONAL', 'SPINAL', 'GENERAL', 'SEDATION');

-- CreateEnum
CREATE TYPE "ConsentKind" AS ENUM ('SURGERY', 'ANAESTHESIA', 'BLOOD', 'PROCEDURE');

-- CreateEnum
CREATE TYPE "ChecklistStage" AS ENUM ('SIGN_IN', 'TIME_OUT', 'SIGN_OUT');

-- AlterTable
ALTER TABLE "branch" ADD COLUMN     "gstin" TEXT,
ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "encounter" ADD COLUMN     "consultationKind" "ConsultationKind",
ADD COLUMN     "followUpOn" DATE;

-- AlterTable
ALTER TABLE "outbox_event" ADD COLUMN     "branchId" UUID,
ADD COLUMN     "claimedAt" TIMESTAMPTZ(3),
ADD COLUMN     "nextAttemptAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "patient" ADD COLUMN     "deceasedAt" TIMESTAMPTZ(3),
ADD COLUMN     "district" TEXT,
ADD COLUMN     "isVip" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mandal" TEXT,
ADD COLUMN     "origin" TEXT,
ADD COLUMN     "preferredLanguage" TEXT,
ADD COLUMN     "requestKey" TEXT,
ADD COLUMN     "title" TEXT;

-- AlterTable
ALTER TABLE "patient_allergy" ADD COLUMN     "genericName" TEXT;

-- AlterTable
ALTER TABLE "patient_condition" ADD COLUMN     "kind" "ConditionKind" NOT NULL DEFAULT 'PAST';

-- AlterTable
ALTER TABLE "patient_contact" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "phone" DROP NOT NULL;

-- AlterTable
ALTER TABLE "patient_coverage" ADD COLUMN     "employeeName" TEXT,
ADD COLUMN     "employeeNumber" TEXT,
ADD COLUMN     "letterDate" DATE,
ADD COLUMN     "letterNumber" TEXT,
ADD COLUMN     "payerId" UUID;

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "billHeading" "BillHeading" NOT NULL DEFAULT 'SERVICE',
ADD COLUMN     "priceEditable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "quantityEditable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "service_request" ADD COLUMN     "clinicalNote" TEXT,
ADD COLUMN     "confirmedAt" TIMESTAMPTZ(3),
ADD COLUMN     "orderedById" UUID,
ADD COLUMN     "quantity" DECIMAL(14,3) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "visit" ADD COLUMN     "caseType" TEXT NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "isConfidential" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "origin" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "referrerId" UUID;

-- CreateTable
CREATE TABLE "payer" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PayerType" NOT NULL,
    "priceListId" UUID,
    "allowsOp" BOOLEAN NOT NULL DEFAULT true,
    "allowsIp" BOOLEAN NOT NULL DEFAULT true,
    "allowsPharmacy" BOOLEAN NOT NULL DEFAULT true,
    "discountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "payerSharePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "letterRequired" BOOLEAN NOT NULL DEFAULT false,
    "bedTypeId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "payer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isStandard" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "price_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price" (
    "id" UUID NOT NULL,
    "priceListId" UUID NOT NULL,
    "serviceId" UUID,
    "packageId" UUID,
    "branchId" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_fee" (
    "id" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "priceListId" UUID NOT NULL,
    "kind" "ConsultationKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sharePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "doctor_fee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PackageKind" NOT NULL,
    "days" INTEGER,
    "countFrom" "PackageStart" NOT NULL DEFAULT 'ADMISSION',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_item" (
    "id" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "serviceId" UUID,
    "itemId" UUID,
    "heading" "BillHeading",
    "maxQuantity" DECIMAL(14,3),
    "maxAmount" DECIMAL(12,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "package_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_package" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "patient_package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_series" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "year" TEXT NOT NULL,
    "nextNumber" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "number_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_account" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "patientId" UUID,
    "visitId" UUID,
    "customerName" TEXT,
    "customerMobile" TEXT,
    "creditLimit" DECIMAL(12,2),
    "status" "AccountStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "patient_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_payer" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "payerId" UUID NOT NULL,
    "coverageId" UUID,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "account_payer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "charge" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "kind" "ChargeKind" NOT NULL,
    "heading" "BillHeading" NOT NULL,
    "description" TEXT NOT NULL,
    "serviceId" UUID,
    "itemId" UUID,
    "batchId" UUID,
    "packageId" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patientPackageId" UUID,
    "coveredAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxIncluded" BOOLEAN NOT NULL DEFAULT false,
    "total" DECIMAL(12,2) NOT NULL,
    "patientAmount" DECIMAL(12,2) NOT NULL,
    "payerAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "payerId" UUID,
    "departmentId" UUID,
    "doctorId" UUID,
    "doctorShare" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceType" TEXT NOT NULL,
    "sourceId" UUID NOT NULL,
    "sourceLine" TEXT NOT NULL DEFAULT '',
    "reversesId" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bill" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "isFinal" BOOLEAN NOT NULL DEFAULT false,
    "total" DECIMAL(12,2) NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL,
    "patientAmount" DECIMAL(12,2) NOT NULL,
    "payerAmount" DECIMAL(12,2) NOT NULL,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "bill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bill_line" (
    "id" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "chargeId" UUID NOT NULL,

    CONSTRAINT "bill_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "billId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "approvalId" UUID,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "credit_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_line" (
    "id" UUID NOT NULL,
    "creditNoteId" UUID NOT NULL,
    "chargeId" UUID NOT NULL,

    CONSTRAINT "credit_note_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" "PaymentKind" NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" TEXT,
    "sessionId" UUID,
    "payerId" UUID,
    "refundOfId" UUID,
    "approvalId" UUID,
    "requestKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocation" (
    "id" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "payment_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" "ApprovalKind" NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "accountId" UUID,
    "billId" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "percent" DECIMAL(5,2),
    "reason" TEXT NOT NULL,
    "details" JSONB,
    "requestedById" UUID NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_limit" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "roleCode" TEXT NOT NULL,
    "kind" "ApprovalKind" NOT NULL,
    "maxPercent" DECIMAL(5,2),
    "maxAmount" DECIMAL(12,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "approval_limit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cashier_session" (
    "id" UUID NOT NULL,
    "cashierId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "counter" TEXT NOT NULL,
    "openingCash" DECIMAL(12,2) NOT NULL,
    "closedAt" TIMESTAMPTZ(3),
    "expectedCash" DECIMAL(12,2),
    "countedCash" DECIMAL(12,2),
    "handedTo" TEXT,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "cashier_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_entry" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "isIncome" BOOLEAN NOT NULL,
    "category" TEXT NOT NULL,
    "personName" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "cash_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_claim" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "payerId" UUID NOT NULL,
    "status" "ClaimStatus" NOT NULL DEFAULT 'PREAUTH_REQUESTED',
    "requestedAmount" DECIMAL(12,2) NOT NULL,
    "approvedAmount" DECIMAL(12,2),
    "settledAmount" DECIMAL(12,2),
    "approvalNumber" TEXT,
    "note" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "insurance_claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estimate" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "visitId" UUID,
    "packageId" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "details" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "estimate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_record" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID,
    "admissionId" UUID,
    "serviceRequestId" UUID,
    "surgeryBookingId" UUID,
    "departmentId" UUID,
    "branchId" UUID NOT NULL,
    "type" "RecordType" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "clinical_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_record_version" (
    "id" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "VersionStatus" NOT NULL DEFAULT 'DRAFT',
    "content" JSONB NOT NULL,
    "reason" TEXT,
    "authorId" UUID NOT NULL,
    "signedById" UUID,
    "signedAt" TIMESTAMPTZ(3),
    "contentHash" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "clinical_record_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vital_reading" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID,
    "admissionId" UUID,
    "surgeryBookingId" UUID,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" UUID NOT NULL,
    "systolic" INTEGER,
    "diastolic" INTEGER,
    "pulse" INTEGER,
    "respiratoryRate" INTEGER,
    "temperatureC" DECIMAL(4,1),
    "spo2" INTEGER,
    "weightKg" DECIMAL(5,1),
    "heightCm" DECIMAL(5,1),
    "painScore" INTEGER,
    "etco2" INTEGER,
    "cardiacRhythm" TEXT,
    "note" TEXT,
    "status" "ClinicalEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "errorReason" TEXT,

    CONSTRAINT "vital_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnosis" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID,
    "admissionId" UUID,
    "kind" "DiagnosisKind" NOT NULL,
    "description" TEXT NOT NULL,
    "icdCode" TEXT,
    "rank" INTEGER NOT NULL DEFAULT 1,
    "status" "ClinicalEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "recordedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "diagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnosis_code" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "diagnosis_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID,
    "admissionId" UUID,
    "branchId" UUID NOT NULL,
    "status" "PrescriptionStatus" NOT NULL DEFAULT 'DRAFT',
    "doctorId" UUID NOT NULL,
    "issuedAt" TIMESTAMPTZ(3),
    "replacesId" UUID,
    "reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "prescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_line" (
    "id" UUID NOT NULL,
    "prescriptionId" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "itemId" UUID,
    "medicineName" TEXT NOT NULL,
    "genericName" TEXT,
    "doseQuantity" DECIMAL(8,3) NOT NULL,
    "doseUnit" TEXT NOT NULL,
    "morning" DECIMAL(6,2),
    "afternoon" DECIMAL(6,2),
    "evening" DECIMAL(6,2),
    "night" DECIMAL(6,2),
    "everyHours" INTEGER,
    "whenNeeded" BOOLEAN NOT NULL DEFAULT false,
    "days" INTEGER,
    "route" TEXT NOT NULL,
    "foodTiming" "FoodTiming" NOT NULL DEFAULT 'ANY',
    "instructions" TEXT,
    "quantity" DECIMAL(14,3),
    "overrideReason" TEXT,
    "stoppedAt" TIMESTAMPTZ(3),
    "stoppedById" UUID,
    "stopReason" TEXT,

    CONSTRAINT "prescription_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_administration" (
    "id" UUID NOT NULL,
    "prescriptionLineId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "dueAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "DoseStatus" NOT NULL,
    "dose" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "reason" TEXT,
    "givenById" UUID NOT NULL,
    "checkedById" UUID,

    CONSTRAINT "medicine_administration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "fromDoctorId" UUID NOT NULL,
    "toDepartmentId" UUID NOT NULL,
    "toDoctorId" UUID,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "urgency" "Priority" NOT NULL DEFAULT 'ROUTINE',
    "sharedRecordIds" TEXT[],
    "status" "ReferralStatus" NOT NULL DEFAULT 'SENT',
    "answeredById" UUID,
    "answeredAt" TIMESTAMPTZ(3),
    "answerNote" TEXT,
    "resultEncounterId" UUID,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_test_setup" (
    "id" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "sampleType" TEXT NOT NULL,
    "container" TEXT,
    "volume" TEXT,
    "instructions" TEXT,
    "outsideLab" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "lab_test_setup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_parameter" (
    "id" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "kind" "ParameterKind" NOT NULL DEFAULT 'NUMBER',
    "choices" TEXT[],
    "secondUnit" TEXT,
    "secondFactor" DECIMAL(14,6),
    "rank" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "test_parameter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_range" (
    "id" UUID NOT NULL,
    "parameterId" UUID NOT NULL,
    "sex" "Sex",
    "ageFromDays" INTEGER NOT NULL DEFAULT 0,
    "ageToDays" INTEGER NOT NULL DEFAULT 54750,
    "low" DECIMAL(14,4),
    "high" DECIMAL(14,4),
    "criticalLow" DECIMAL(14,4),
    "criticalHigh" DECIMAL(14,4),
    "textValue" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "reference_range_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sample" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "branchId" UUID NOT NULL,
    "sampleType" TEXT NOT NULL,
    "status" "SampleStatus" NOT NULL DEFAULT 'COLLECTED',
    "collectedById" UUID NOT NULL,
    "receivedById" UUID,
    "receivedAt" TIMESTAMPTZ(3),
    "rejectReason" TEXT,
    "replacesId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "sample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sample_request" (
    "id" UUID NOT NULL,
    "sampleId" UUID NOT NULL,
    "serviceRequestId" UUID NOT NULL,

    CONSTRAINT "sample_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_result" (
    "id" UUID NOT NULL,
    "recordVersionId" UUID NOT NULL,
    "parameterId" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "numericValue" DECIMAL(14,4),
    "unit" TEXT,
    "low" DECIMAL(14,4),
    "high" DECIMAL(14,4),
    "flag" "ResultFlag" NOT NULL DEFAULT 'NORMAL',
    "method" TEXT,
    "comment" TEXT,

    CONSTRAINT "test_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "critical_notice" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "serviceRequestId" UUID NOT NULL,
    "toldName" TEXT NOT NULL,
    "toldAt" TIMESTAMPTZ(3) NOT NULL,
    "readBack" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "critical_notice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imaging_study" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "serviceRequestId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "roomId" UUID,
    "scheduledStart" TIMESTAMPTZ(3),
    "scheduledEnd" TIMESTAMPTZ(3),
    "status" "StudyStatus" NOT NULL DEFAULT 'BOOKED',
    "safetyAnswers" JSONB,
    "performedById" UUID,
    "performedAt" TIMESTAMPTZ(3),
    "filmsUsed" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "imaging_study_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_template" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "serviceId" UUID,
    "type" "RecordType" NOT NULL,
    "name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "report_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pcpndt_form" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "serviceRequestId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "content" JSONB NOT NULL,
    "signedById" UUID,
    "signedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "pcpndt_form_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_type" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isCritical" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "bed_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_type_charge" (
    "id" UUID NOT NULL,
    "bedTypeId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "bed_type_charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "bedTypeId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "state" "BedState" NOT NULL DEFAULT 'READY',
    "reservedForId" UUID,
    "reservedUntil" TIMESTAMPTZ(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "bed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_request" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "encounterId" UUID,
    "branchId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "expectedDays" INTEGER,
    "bedTypeId" UUID,
    "priority" "Priority" NOT NULL DEFAULT 'ROUTINE',
    "status" "AdmissionRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "cancelReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "admission_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "requestId" UUID,
    "encounterId" UUID,
    "kind" "AdmissionKind" NOT NULL,
    "status" "AdmissionStatus" NOT NULL DEFAULT 'ADMITTED',
    "mainDoctorId" UUID NOT NULL,
    "secondDoctorId" UUID,
    "attendantName" TEXT,
    "attendantRelation" TEXT,
    "attendantPhone" TEXT,
    "diagnosis" TEXT,
    "admittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expectedDischargeOn" DATE,
    "dischargeDecidedAt" TIMESTAMPTZ(3),
    "dischargeDecidedById" UUID,
    "dischargedAt" TIMESTAMPTZ(3),
    "outcome" "DischargeOutcome",
    "causeOfDeath" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "admission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_event" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "details" JSONB,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "admission_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bed_stay" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "bedId" UUID NOT NULL,
    "fromAt" TIMESTAMPTZ(3) NOT NULL,
    "toAt" TIMESTAMPTZ(3),
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "bed_stay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "care_order" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "kind" "CareOrderKind" NOT NULL,
    "description" TEXT NOT NULL,
    "orderedById" UUID NOT NULL,
    "stoppedAt" TIMESTAMPTZ(3),
    "stoppedById" UUID,
    "stopReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "care_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fluid_entry" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "isIntake" BOOLEAN NOT NULL,
    "kind" TEXT NOT NULL,
    "amountMl" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "fluid_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handover" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "situation" TEXT NOT NULL,
    "background" TEXT NOT NULL,
    "assessment" TEXT NOT NULL,
    "recommendation" TEXT NOT NULL,
    "givenById" UUID NOT NULL,
    "takenById" UUID,
    "takenAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "patientId" UUID,
    "kind" "IncidentKind" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "description" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "actionTaken" TEXT,
    "reportedById" UUID NOT NULL,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewNote" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discharge_clearance" (
    "id" UUID NOT NULL,
    "admissionId" UUID NOT NULL,
    "step" TEXT NOT NULL,
    "doneAt" TIMESTAMPTZ(3),
    "doneById" UUID,
    "delayReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "discharge_clearance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medico_legal_case" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "policeStation" TEXT,
    "policeNumber" TEXT,
    "broughtBy" TEXT,
    "injuries" TEXT NOT NULL,
    "informedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "medico_legal_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "print_template" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "layout" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "print_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "printed_document" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "patientId" UUID,
    "templateId" UUID,
    "copyNumber" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "printed_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setting" (
    "id" UUID NOT NULL,
    "hospitalId" UUID,
    "branchId" UUID,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_profile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "registrationNumber" TEXT,
    "qualification" TEXT,
    "speciality" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "doctor_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrer" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DOCTOR',
    "phone" TEXT,
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "referrer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_category" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "item_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "genericName" TEXT,
    "categoryId" UUID,
    "form" TEXT,
    "strength" TEXT,
    "unit" TEXT NOT NULL,
    "packSize" INTEGER NOT NULL DEFAULT 1,
    "hsn" TEXT,
    "taxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "minimumQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "manufacturer" TEXT,
    "schedule" "DrugSchedule" NOT NULL DEFAULT 'NONE',
    "defaultRoute" TEXT,
    "defaultDoseUnit" TEXT,
    "isMedicine" BOOLEAN NOT NULL DEFAULT true,
    "isSellable" BOOLEAN NOT NULL DEFAULT true,
    "hasExpiry" BOOLEAN NOT NULL DEFAULT true,
    "isAntibiotic" BOOLEAN NOT NULL DEFAULT false,
    "isHighRisk" BOOLEAN NOT NULL DEFAULT false,
    "isLookAlike" BOOLEAN NOT NULL DEFAULT false,
    "keepCold" BOOLEAN NOT NULL DEFAULT false,
    "isRestricted" BOOLEAN NOT NULL DEFAULT false,
    "isEmergencyStock" BOOLEAN NOT NULL DEFAULT false,
    "discountAllowed" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restricted_prescriber" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "restricted_prescriber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_interaction" (
    "id" UUID NOT NULL,
    "genericA" TEXT NOT NULL,
    "genericB" TEXT NOT NULL,
    "level" "InteractionLevel" NOT NULL,
    "note" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "medicine_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "departmentId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "StoreKind" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_batch" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "expiry" DATE,
    "mrp" DECIMAL(12,2) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "recalledAt" TIMESTAMPTZ(3),
    "recallReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "item_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "kind" "MovementKind" NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" UUID NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balance" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "gstin" TEXT,
    "drugLicence" TEXT,
    "phone" TEXT,
    "paymentDays" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'DRAFT',
    "expectedOn" DATE,
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "purchase_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_line" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "purchase_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "orderId" UUID,
    "invoiceNumber" TEXT NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "goods_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_line" (
    "id" UUID NOT NULL,
    "receiptId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "freeQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "price" DECIMAL(12,2) NOT NULL,
    "discountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "mrp" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "goods_receipt_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_request" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fromStoreId" UUID NOT NULL,
    "toStoreId" UUID NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "note" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "stock_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_request_line" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "issuedQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_request_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_return" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "vendor_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_return_line" (
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "vendor_return_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "status" "CountStatus" NOT NULL DEFAULT 'DRAFT',
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(3),
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "stock_count_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_line" (
    "id" UUID NOT NULL,
    "countId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "expected" DECIMAL(14,3) NOT NULL,
    "counted" DECIMAL(14,3) NOT NULL,
    "reason" TEXT,

    CONSTRAINT "stock_count_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_request" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "admissionId" UUID,
    "departmentId" UUID NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "priority" "Priority" NOT NULL DEFAULT 'ROUTINE',
    "cancelReason" TEXT,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "medicine_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_request_line" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "prescriptionLineId" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "issuedQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "receivedQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,

    CONSTRAINT "medicine_request_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_sale" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "storeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "patientId" UUID,
    "prescriptionId" UUID,
    "medicineRequestId" UUID,
    "prescriberName" TEXT,
    "prescriberAddress" TEXT,
    "isConsumption" BOOLEAN NOT NULL DEFAULT false,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "pharmacy_sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_sale_line" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "prescriptionLineId" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "substituteReason" TEXT,
    "checkedById" UUID,

    CONSTRAINT "pharmacy_sale_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "saleId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "requestKey" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "sale_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_line" (
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "saleLineId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "restocked" BOOLEAN NOT NULL,

    CONSTRAINT "sale_return_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgery" (
    "id" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "anaesthesia" "AnaesthesiaType" NOT NULL DEFAULT 'GENERAL',
    "minutes" INTEGER NOT NULL DEFAULT 60,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "surgery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgery_booking" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "admissionId" UUID,
    "branchId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "theatreId" UUID NOT NULL,
    "scheduledStart" TIMESTAMPTZ(3) NOT NULL,
    "scheduledEnd" TIMESTAMPTZ(3) NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'BOOKED',
    "diagnosis" TEXT NOT NULL,
    "anaesthesia" "AnaesthesiaType" NOT NULL,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "changeReason" TEXT,
    "timesMoved" INTEGER NOT NULL DEFAULT 0,
    "isReturnToTheatre" BOOLEAN NOT NULL DEFAULT false,
    "patientPackageId" UUID,
    "requestKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "surgery_booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgery_booking_procedure" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "surgeryId" UUID NOT NULL,

    CONSTRAINT "surgery_booking_procedure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surgery_team_member" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "feeServiceId" UUID,

    CONSTRAINT "surgery_team_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "procedure_consent" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "bookingId" UUID,
    "kind" "ConsentKind" NOT NULL,
    "procedure" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "risksExplained" BOOLEAN NOT NULL,
    "givenBy" "ConsentGiver" NOT NULL,
    "contactId" UUID,
    "obtainedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "procedure_consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety_checklist" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "stage" "ChecklistStage" NOT NULL,
    "answers" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "safety_checklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anaesthesia_record" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "type" "AnaesthesiaType" NOT NULL,
    "preInduction" JSONB NOT NULL,
    "medicines" JSONB NOT NULL,
    "events" TEXT,
    "afterStatus" TEXT,
    "fitToLeaveAt" TIMESTAMPTZ(3),
    "anaesthetistId" UUID NOT NULL,
    "signedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "anaesthesia_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payer_hospitalId_code_key" ON "payer"("hospitalId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_hospitalId_code_key" ON "price_list"("hospitalId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_one_standard" ON "price_list"("hospitalId") WHERE ("isStandard");

-- CreateIndex
CREATE INDEX "price_serviceId_priceListId_idx" ON "price"("serviceId", "priceListId");

-- CreateIndex
CREATE INDEX "price_packageId_priceListId_idx" ON "price"("packageId", "priceListId");

-- CreateIndex
CREATE INDEX "doctor_fee_doctorId_branchId_kind_idx" ON "doctor_fee"("doctorId", "branchId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "package_hospitalId_code_key" ON "package"("hospitalId", "code");

-- CreateIndex
CREATE INDEX "package_item_packageId_idx" ON "package_item"("packageId");

-- CreateIndex
CREATE INDEX "patient_package_accountId_idx" ON "patient_package"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "number_series_branchId_kind_year_key" ON "number_series"("branchId", "kind", "year");

-- CreateIndex
CREATE UNIQUE INDEX "patient_account_number_key" ON "patient_account"("number");

-- CreateIndex
CREATE UNIQUE INDEX "patient_account_visitId_key" ON "patient_account"("visitId");

-- CreateIndex
CREATE INDEX "patient_account_patientId_idx" ON "patient_account"("patientId");

-- CreateIndex
CREATE INDEX "patient_account_branchId_status_idx" ON "patient_account"("branchId", "status");

-- CreateIndex
CREATE INDEX "account_payer_accountId_idx" ON "account_payer"("accountId");

-- CreateIndex
CREATE INDEX "charge_accountId_occurredAt_idx" ON "charge"("accountId", "occurredAt");

-- CreateIndex
CREATE INDEX "charge_reversesId_idx" ON "charge"("reversesId");

-- CreateIndex
CREATE INDEX "charge_occurredAt_idx" ON "charge"("occurredAt");

-- CreateIndex
CREATE INDEX "charge_sourceType_sourceId_idx" ON "charge"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "charge_one_per_source" ON "charge"("sourceType", "sourceId", "sourceLine") WHERE ("reversesId" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "bill_number_key" ON "bill"("number");

-- CreateIndex
CREATE UNIQUE INDEX "bill_requestKey_key" ON "bill"("requestKey");

-- CreateIndex
CREATE INDEX "bill_accountId_idx" ON "bill"("accountId");

-- CreateIndex
CREATE INDEX "bill_branchId_createdAt_idx" ON "bill"("branchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "bill_line_chargeId_key" ON "bill_line"("chargeId");

-- CreateIndex
CREATE INDEX "bill_line_billId_idx" ON "bill_line"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_number_key" ON "credit_note"("number");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_requestKey_key" ON "credit_note"("requestKey");

-- CreateIndex
CREATE INDEX "credit_note_billId_idx" ON "credit_note"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_line_chargeId_key" ON "credit_note_line"("chargeId");

-- CreateIndex
CREATE INDEX "credit_note_line_creditNoteId_idx" ON "credit_note_line"("creditNoteId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_number_key" ON "payment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_requestKey_key" ON "payment"("requestKey");

-- CreateIndex
CREATE INDEX "payment_accountId_idx" ON "payment"("accountId");

-- CreateIndex
CREATE INDEX "payment_branchId_createdAt_idx" ON "payment"("branchId", "createdAt");

-- CreateIndex
CREATE INDEX "payment_sessionId_idx" ON "payment"("sessionId");

-- CreateIndex
CREATE INDEX "payment_allocation_paymentId_idx" ON "payment_allocation"("paymentId");

-- CreateIndex
CREATE INDEX "payment_allocation_billId_idx" ON "payment_allocation"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_number_key" ON "approval_request"("number");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_requestKey_key" ON "approval_request"("requestKey");

-- CreateIndex
CREATE INDEX "approval_request_branchId_status_idx" ON "approval_request"("branchId", "status");

-- CreateIndex
CREATE INDEX "approval_request_accountId_idx" ON "approval_request"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "approval_limit_hospitalId_roleCode_kind_key" ON "approval_limit"("hospitalId", "roleCode", "kind");

-- CreateIndex
CREATE INDEX "cashier_session_branchId_createdAt_idx" ON "cashier_session"("branchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "cashier_session_one_open" ON "cashier_session"("cashierId", "branchId") WHERE ("closedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "cash_entry_requestKey_key" ON "cash_entry"("requestKey");

-- CreateIndex
CREATE INDEX "cash_entry_sessionId_idx" ON "cash_entry"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_claim_number_key" ON "insurance_claim"("number");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_claim_requestKey_key" ON "insurance_claim"("requestKey");

-- CreateIndex
CREATE INDEX "insurance_claim_accountId_idx" ON "insurance_claim"("accountId");

-- CreateIndex
CREATE INDEX "insurance_claim_status_idx" ON "insurance_claim"("status");

-- CreateIndex
CREATE INDEX "estimate_patientId_idx" ON "estimate"("patientId");

-- CreateIndex
CREATE INDEX "clinical_record_patientId_type_createdAt_idx" ON "clinical_record"("patientId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "clinical_record_encounterId_idx" ON "clinical_record"("encounterId");

-- CreateIndex
CREATE INDEX "clinical_record_admissionId_type_idx" ON "clinical_record"("admissionId", "type");

-- CreateIndex
CREATE INDEX "clinical_record_serviceRequestId_idx" ON "clinical_record"("serviceRequestId");

-- CreateIndex
CREATE INDEX "clinical_record_version_authorId_idx" ON "clinical_record_version"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_record_version_recordId_number_key" ON "clinical_record_version"("recordId", "number");

-- CreateIndex
CREATE INDEX "vital_reading_visitId_recordedAt_idx" ON "vital_reading"("visitId", "recordedAt");

-- CreateIndex
CREATE INDEX "vital_reading_patientId_recordedAt_idx" ON "vital_reading"("patientId", "recordedAt");

-- CreateIndex
CREATE INDEX "vital_reading_surgeryBookingId_idx" ON "vital_reading"("surgeryBookingId");

-- CreateIndex
CREATE INDEX "diagnosis_visitId_idx" ON "diagnosis"("visitId");

-- CreateIndex
CREATE INDEX "diagnosis_patientId_idx" ON "diagnosis"("patientId");

-- CreateIndex
CREATE INDEX "diagnosis_icdCode_idx" ON "diagnosis"("icdCode");

-- CreateIndex
CREATE UNIQUE INDEX "diagnosis_code_code_key" ON "diagnosis_code"("code");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_number_key" ON "prescription"("number");

-- CreateIndex
CREATE INDEX "prescription_visitId_idx" ON "prescription"("visitId");

-- CreateIndex
CREATE INDEX "prescription_patientId_issuedAt_idx" ON "prescription"("patientId", "issuedAt");

-- CreateIndex
CREATE INDEX "prescription_branchId_status_issuedAt_idx" ON "prescription"("branchId", "status", "issuedAt");

-- CreateIndex
CREATE INDEX "prescription_line_prescriptionId_idx" ON "prescription_line"("prescriptionId");

-- CreateIndex
CREATE INDEX "medicine_administration_admissionId_dueAt_idx" ON "medicine_administration"("admissionId", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_administration_prescriptionLineId_dueAt_key" ON "medicine_administration"("prescriptionLineId", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "referral_number_key" ON "referral"("number");

-- CreateIndex
CREATE UNIQUE INDEX "referral_requestKey_key" ON "referral"("requestKey");

-- CreateIndex
CREATE INDEX "referral_toDepartmentId_status_idx" ON "referral"("toDepartmentId", "status");

-- CreateIndex
CREATE INDEX "referral_patientId_idx" ON "referral"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "lab_test_setup_serviceId_key" ON "lab_test_setup"("serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "test_parameter_serviceId_name_key" ON "test_parameter"("serviceId", "name");

-- CreateIndex
CREATE INDEX "reference_range_parameterId_idx" ON "reference_range"("parameterId");

-- CreateIndex
CREATE UNIQUE INDEX "sample_number_key" ON "sample"("number");

-- CreateIndex
CREATE INDEX "sample_branchId_status_createdAt_idx" ON "sample"("branchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "sample_patientId_idx" ON "sample"("patientId");

-- CreateIndex
CREATE INDEX "sample_request_serviceRequestId_idx" ON "sample_request"("serviceRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "sample_request_sampleId_serviceRequestId_key" ON "sample_request"("sampleId", "serviceRequestId");

-- CreateIndex
CREATE INDEX "test_result_parameterId_idx" ON "test_result"("parameterId");

-- CreateIndex
CREATE UNIQUE INDEX "test_result_recordVersionId_parameterId_key" ON "test_result"("recordVersionId", "parameterId");

-- CreateIndex
CREATE INDEX "critical_notice_serviceRequestId_idx" ON "critical_notice"("serviceRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "imaging_study_number_key" ON "imaging_study"("number");

-- CreateIndex
CREATE UNIQUE INDEX "imaging_study_serviceRequestId_key" ON "imaging_study"("serviceRequestId");

-- CreateIndex
CREATE INDEX "imaging_study_branchId_status_idx" ON "imaging_study"("branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "report_template_hospitalId_type_name_key" ON "report_template"("hospitalId", "type", "name");

-- CreateIndex
CREATE UNIQUE INDEX "pcpndt_form_number_key" ON "pcpndt_form"("number");

-- CreateIndex
CREATE UNIQUE INDEX "pcpndt_form_serviceRequestId_key" ON "pcpndt_form"("serviceRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "bed_type_hospitalId_code_key" ON "bed_type"("hospitalId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "bed_type_charge_bedTypeId_serviceId_key" ON "bed_type_charge"("bedTypeId", "serviceId");

-- CreateIndex
CREATE INDEX "bed_locationId_idx" ON "bed"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "bed_branchId_code_key" ON "bed"("branchId", "code");

-- CreateIndex
CREATE INDEX "admission_request_branchId_status_idx" ON "admission_request"("branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "admission_number_key" ON "admission"("number");

-- CreateIndex
CREATE UNIQUE INDEX "admission_visitId_key" ON "admission"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "admission_accountId_key" ON "admission"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "admission_requestId_key" ON "admission"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "admission_requestKey_key" ON "admission"("requestKey");

-- CreateIndex
CREATE INDEX "admission_branchId_status_idx" ON "admission"("branchId", "status");

-- CreateIndex
CREATE INDEX "admission_patientId_idx" ON "admission"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "admission_one_open_per_patient" ON "admission"("patientId") WHERE (status = 'ADMITTED'::"AdmissionStatus");

-- CreateIndex
CREATE INDEX "admission_event_admissionId_createdAt_idx" ON "admission_event"("admissionId", "createdAt");

-- CreateIndex
CREATE INDEX "bed_stay_admissionId_idx" ON "bed_stay"("admissionId");

-- CreateIndex
CREATE INDEX "bed_stay_bedId_idx" ON "bed_stay"("bedId");

-- CreateIndex
CREATE INDEX "care_order_admissionId_idx" ON "care_order"("admissionId");

-- CreateIndex
CREATE INDEX "fluid_entry_admissionId_occurredAt_idx" ON "fluid_entry"("admissionId", "occurredAt");

-- CreateIndex
CREATE INDEX "handover_admissionId_createdAt_idx" ON "handover"("admissionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "incident_number_key" ON "incident"("number");

-- CreateIndex
CREATE INDEX "incident_branchId_occurredAt_idx" ON "incident"("branchId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "discharge_clearance_admissionId_step_key" ON "discharge_clearance"("admissionId", "step");

-- CreateIndex
CREATE UNIQUE INDEX "medico_legal_case_number_key" ON "medico_legal_case"("number");

-- CreateIndex
CREATE UNIQUE INDEX "medico_legal_case_visitId_key" ON "medico_legal_case"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "print_template_hospitalId_kind_version_key" ON "print_template"("hospitalId", "kind", "version");

-- CreateIndex
CREATE UNIQUE INDEX "printed_document_kind_entityId_copyNumber_key" ON "printed_document"("kind", "entityId", "copyNumber");

-- CreateIndex
CREATE INDEX "setting_key_effectiveFrom_idx" ON "setting"("key", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_profile_userId_key" ON "doctor_profile"("userId");

-- CreateIndex
CREATE INDEX "referrer_hospitalId_name_idx" ON "referrer"("hospitalId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "item_category_name_key" ON "item_category"("name");

-- CreateIndex
CREATE UNIQUE INDEX "item_code_key" ON "item"("code");

-- CreateIndex
CREATE INDEX "item_genericName_idx" ON "item"("genericName");

-- CreateIndex
CREATE UNIQUE INDEX "restricted_prescriber_itemId_userId_key" ON "restricted_prescriber"("itemId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_interaction_genericA_genericB_key" ON "medicine_interaction"("genericA", "genericB");

-- CreateIndex
CREATE UNIQUE INDEX "store_branchId_code_key" ON "store"("branchId", "code");

-- CreateIndex
CREATE INDEX "item_batch_expiry_idx" ON "item_batch"("expiry");

-- CreateIndex
CREATE UNIQUE INDEX "item_batch_itemId_batchNumber_key" ON "item_batch"("itemId", "batchNumber");

-- CreateIndex
CREATE INDEX "stock_movement_batchId_createdAt_idx" ON "stock_movement"("batchId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movement_storeId_createdAt_idx" ON "stock_movement"("storeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_sourceType_sourceId_storeId_batchId_kind_key" ON "stock_movement"("sourceType", "sourceId", "storeId", "batchId", "kind");

-- CreateIndex
CREATE INDEX "stock_balance_batchId_idx" ON "stock_balance"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balance_storeId_batchId_key" ON "stock_balance"("storeId", "batchId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_hospitalId_name_key" ON "vendor"("hospitalId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_number_key" ON "purchase_order"("number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_requestKey_key" ON "purchase_order"("requestKey");

-- CreateIndex
CREATE INDEX "purchase_order_storeId_status_idx" ON "purchase_order"("storeId", "status");

-- CreateIndex
CREATE INDEX "purchase_order_line_orderId_idx" ON "purchase_order_line"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_number_key" ON "goods_receipt"("number");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_requestKey_key" ON "goods_receipt"("requestKey");

-- CreateIndex
CREATE INDEX "goods_receipt_storeId_createdAt_idx" ON "goods_receipt"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "goods_receipt_line_receiptId_idx" ON "goods_receipt_line"("receiptId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_request_number_key" ON "stock_request"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_request_requestKey_key" ON "stock_request"("requestKey");

-- CreateIndex
CREATE INDEX "stock_request_fromStoreId_status_idx" ON "stock_request"("fromStoreId", "status");

-- CreateIndex
CREATE INDEX "stock_request_line_requestId_idx" ON "stock_request_line"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_return_number_key" ON "vendor_return"("number");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_return_requestKey_key" ON "vendor_return"("requestKey");

-- CreateIndex
CREATE INDEX "vendor_return_line_returnId_idx" ON "vendor_return_line"("returnId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_number_key" ON "stock_count"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_line_countId_batchId_key" ON "stock_count_line"("countId", "batchId");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_request_number_key" ON "medicine_request"("number");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_request_requestKey_key" ON "medicine_request"("requestKey");

-- CreateIndex
CREATE INDEX "medicine_request_storeId_status_idx" ON "medicine_request"("storeId", "status");

-- CreateIndex
CREATE INDEX "medicine_request_patientId_idx" ON "medicine_request"("patientId");

-- CreateIndex
CREATE INDEX "medicine_request_line_requestId_idx" ON "medicine_request_line"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_sale_number_key" ON "pharmacy_sale"("number");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_sale_requestKey_key" ON "pharmacy_sale"("requestKey");

-- CreateIndex
CREATE INDEX "pharmacy_sale_branchId_createdAt_idx" ON "pharmacy_sale"("branchId", "createdAt");

-- CreateIndex
CREATE INDEX "pharmacy_sale_accountId_idx" ON "pharmacy_sale"("accountId");

-- CreateIndex
CREATE INDEX "pharmacy_sale_patientId_idx" ON "pharmacy_sale"("patientId");

-- CreateIndex
CREATE INDEX "pharmacy_sale_line_saleId_idx" ON "pharmacy_sale_line"("saleId");

-- CreateIndex
CREATE INDEX "pharmacy_sale_line_batchId_idx" ON "pharmacy_sale_line"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_number_key" ON "sale_return"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_requestKey_key" ON "sale_return"("requestKey");

-- CreateIndex
CREATE INDEX "sale_return_saleId_idx" ON "sale_return"("saleId");

-- CreateIndex
CREATE INDEX "sale_return_line_returnId_idx" ON "sale_return_line"("returnId");

-- CreateIndex
CREATE INDEX "sale_return_line_saleLineId_idx" ON "sale_return_line"("saleLineId");

-- CreateIndex
CREATE UNIQUE INDEX "surgery_serviceId_key" ON "surgery"("serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "surgery_booking_number_key" ON "surgery_booking"("number");

-- CreateIndex
CREATE UNIQUE INDEX "surgery_booking_requestKey_key" ON "surgery_booking"("requestKey");

-- CreateIndex
CREATE INDEX "surgery_booking_branchId_scheduledStart_idx" ON "surgery_booking"("branchId", "scheduledStart");

-- CreateIndex
CREATE INDEX "surgery_booking_patientId_idx" ON "surgery_booking"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "surgery_booking_procedure_bookingId_surgeryId_key" ON "surgery_booking_procedure"("bookingId", "surgeryId");

-- CreateIndex
CREATE UNIQUE INDEX "surgery_team_member_bookingId_userId_role_key" ON "surgery_team_member"("bookingId", "userId", "role");

-- CreateIndex
CREATE INDEX "procedure_consent_bookingId_idx" ON "procedure_consent"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "safety_checklist_bookingId_stage_key" ON "safety_checklist"("bookingId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "anaesthesia_record_bookingId_key" ON "anaesthesia_record"("bookingId");

-- CreateIndex
CREATE INDEX "outbox_event_branchId_name_occurredAt_idx" ON "outbox_event"("branchId", "name", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "patient_requestKey_key" ON "patient"("requestKey");

-- AddForeignKey
ALTER TABLE "payer" ADD CONSTRAINT "payer_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payer" ADD CONSTRAINT "payer_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payer" ADD CONSTRAINT "payer_bedTypeId_fkey" FOREIGN KEY ("bedTypeId") REFERENCES "bed_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price" ADD CONSTRAINT "price_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_fee" ADD CONSTRAINT "doctor_fee_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_fee" ADD CONSTRAINT "doctor_fee_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_fee" ADD CONSTRAINT "doctor_fee_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package" ADD CONSTRAINT "package_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_item" ADD CONSTRAINT "package_item_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_item" ADD CONSTRAINT "package_item_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_item" ADD CONSTRAINT "package_item_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_package" ADD CONSTRAINT "patient_package_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_package" ADD CONSTRAINT "patient_package_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_account" ADD CONSTRAINT "patient_account_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_account" ADD CONSTRAINT "patient_account_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_account" ADD CONSTRAINT "patient_account_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_payer" ADD CONSTRAINT "account_payer_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_payer" ADD CONSTRAINT "account_payer_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_payer" ADD CONSTRAINT "account_payer_coverageId_fkey" FOREIGN KEY ("coverageId") REFERENCES "patient_coverage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_patientPackageId_fkey" FOREIGN KEY ("patientPackageId") REFERENCES "patient_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge" ADD CONSTRAINT "charge_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill" ADD CONSTRAINT "bill_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill" ADD CONSTRAINT "bill_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_line" ADD CONSTRAINT "bill_line_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_line" ADD CONSTRAINT "bill_line_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "approval_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_line" ADD CONSTRAINT "credit_note_line_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "credit_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_line" ADD CONSTRAINT "credit_note_line_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "cashier_session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_refundOfId_fkey" FOREIGN KEY ("refundOfId") REFERENCES "payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "approval_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_limit" ADD CONSTRAINT "approval_limit_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_session" ADD CONSTRAINT "cashier_session_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_session" ADD CONSTRAINT "cashier_session_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_entry" ADD CONSTRAINT "cash_entry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "cashier_session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claim" ADD CONSTRAINT "insurance_claim_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claim" ADD CONSTRAINT "insurance_claim_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate" ADD CONSTRAINT "estimate_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate" ADD CONSTRAINT "estimate_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate" ADD CONSTRAINT "estimate_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate" ADD CONSTRAINT "estimate_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "referrer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_surgeryBookingId_fkey" FOREIGN KEY ("surgeryBookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record" ADD CONSTRAINT "clinical_record_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record_version" ADD CONSTRAINT "clinical_record_version_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "clinical_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record_version" ADD CONSTRAINT "clinical_record_version_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_record_version" ADD CONSTRAINT "clinical_record_version_signedById_fkey" FOREIGN KEY ("signedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_surgeryBookingId_fkey" FOREIGN KEY ("surgeryBookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_reading" ADD CONSTRAINT "vital_reading_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnosis" ADD CONSTRAINT "diagnosis_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnosis" ADD CONSTRAINT "diagnosis_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnosis" ADD CONSTRAINT "diagnosis_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnosis" ADD CONSTRAINT "diagnosis_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnosis" ADD CONSTRAINT "diagnosis_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_line" ADD CONSTRAINT "prescription_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_administration" ADD CONSTRAINT "medicine_administration_prescriptionLineId_fkey" FOREIGN KEY ("prescriptionLineId") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_administration" ADD CONSTRAINT "medicine_administration_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_administration" ADD CONSTRAINT "medicine_administration_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_administration" ADD CONSTRAINT "medicine_administration_givenById_fkey" FOREIGN KEY ("givenById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_fromDoctorId_fkey" FOREIGN KEY ("fromDoctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_toDepartmentId_fkey" FOREIGN KEY ("toDepartmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_toDoctorId_fkey" FOREIGN KEY ("toDoctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_resultEncounterId_fkey" FOREIGN KEY ("resultEncounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_test_setup" ADD CONSTRAINT "lab_test_setup_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_parameter" ADD CONSTRAINT "test_parameter_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_range" ADD CONSTRAINT "reference_range_parameterId_fkey" FOREIGN KEY ("parameterId") REFERENCES "test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample" ADD CONSTRAINT "sample_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample" ADD CONSTRAINT "sample_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample" ADD CONSTRAINT "sample_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample" ADD CONSTRAINT "sample_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample" ADD CONSTRAINT "sample_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "sample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample_request" ADD CONSTRAINT "sample_request_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "sample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sample_request" ADD CONSTRAINT "sample_request_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_result" ADD CONSTRAINT "test_result_recordVersionId_fkey" FOREIGN KEY ("recordVersionId") REFERENCES "clinical_record_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_result" ADD CONSTRAINT "test_result_parameterId_fkey" FOREIGN KEY ("parameterId") REFERENCES "test_parameter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "critical_notice" ADD CONSTRAINT "critical_notice_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "critical_notice" ADD CONSTRAINT "critical_notice_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imaging_study" ADD CONSTRAINT "imaging_study_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imaging_study" ADD CONSTRAINT "imaging_study_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imaging_study" ADD CONSTRAINT "imaging_study_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imaging_study" ADD CONSTRAINT "imaging_study_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_template" ADD CONSTRAINT "report_template_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_template" ADD CONSTRAINT "report_template_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pcpndt_form" ADD CONSTRAINT "pcpndt_form_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pcpndt_form" ADD CONSTRAINT "pcpndt_form_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pcpndt_form" ADD CONSTRAINT "pcpndt_form_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pcpndt_form" ADD CONSTRAINT "pcpndt_form_signedById_fkey" FOREIGN KEY ("signedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_type" ADD CONSTRAINT "bed_type_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_type_charge" ADD CONSTRAINT "bed_type_charge_bedTypeId_fkey" FOREIGN KEY ("bedTypeId") REFERENCES "bed_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_type_charge" ADD CONSTRAINT "bed_type_charge_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_bedTypeId_fkey" FOREIGN KEY ("bedTypeId") REFERENCES "bed_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed" ADD CONSTRAINT "bed_reservedForId_fkey" FOREIGN KEY ("reservedForId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_request" ADD CONSTRAINT "admission_request_bedTypeId_fkey" FOREIGN KEY ("bedTypeId") REFERENCES "bed_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "admission_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_mainDoctorId_fkey" FOREIGN KEY ("mainDoctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission" ADD CONSTRAINT "admission_secondDoctorId_fkey" FOREIGN KEY ("secondDoctorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_event" ADD CONSTRAINT "admission_event_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bed_stay" ADD CONSTRAINT "bed_stay_bedId_fkey" FOREIGN KEY ("bedId") REFERENCES "bed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_order" ADD CONSTRAINT "care_order_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_order" ADD CONSTRAINT "care_order_orderedById_fkey" FOREIGN KEY ("orderedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_entry" ADD CONSTRAINT "fluid_entry_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover" ADD CONSTRAINT "handover_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover" ADD CONSTRAINT "handover_givenById_fkey" FOREIGN KEY ("givenById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover" ADD CONSTRAINT "handover_takenById_fkey" FOREIGN KEY ("takenById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident" ADD CONSTRAINT "incident_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident" ADD CONSTRAINT "incident_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident" ADD CONSTRAINT "incident_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident" ADD CONSTRAINT "incident_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discharge_clearance" ADD CONSTRAINT "discharge_clearance_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medico_legal_case" ADD CONSTRAINT "medico_legal_case_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medico_legal_case" ADD CONSTRAINT "medico_legal_case_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medico_legal_case" ADD CONSTRAINT "medico_legal_case_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_coverage" ADD CONSTRAINT "patient_coverage_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "print_template" ADD CONSTRAINT "print_template_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "printed_document" ADD CONSTRAINT "printed_document_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "printed_document" ADD CONSTRAINT "printed_document_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "print_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "setting" ADD CONSTRAINT "setting_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "setting" ADD CONSTRAINT "setting_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_profile" ADD CONSTRAINT "doctor_profile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrer" ADD CONSTRAINT "referrer_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item" ADD CONSTRAINT "item_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "item_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restricted_prescriber" ADD CONSTRAINT "restricted_prescriber_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restricted_prescriber" ADD CONSTRAINT "restricted_prescriber_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store" ADD CONSTRAINT "store_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store" ADD CONSTRAINT "store_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_batch" ADD CONSTRAINT "item_batch_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor" ADD CONSTRAINT "vendor_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "purchase_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "purchase_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "goods_receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_request" ADD CONSTRAINT "stock_request_fromStoreId_fkey" FOREIGN KEY ("fromStoreId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_request" ADD CONSTRAINT "stock_request_toStoreId_fkey" FOREIGN KEY ("toStoreId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_request_line" ADD CONSTRAINT "stock_request_line_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "stock_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_request_line" ADD CONSTRAINT "stock_request_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return" ADD CONSTRAINT "vendor_return_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return" ADD CONSTRAINT "vendor_return_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return_line" ADD CONSTRAINT "vendor_return_line_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "vendor_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return_line" ADD CONSTRAINT "vendor_return_line_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count" ADD CONSTRAINT "stock_count_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_countId_fkey" FOREIGN KEY ("countId") REFERENCES "stock_count"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request" ADD CONSTRAINT "medicine_request_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request" ADD CONSTRAINT "medicine_request_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request" ADD CONSTRAINT "medicine_request_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request" ADD CONSTRAINT "medicine_request_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request" ADD CONSTRAINT "medicine_request_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request_line" ADD CONSTRAINT "medicine_request_line_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "medicine_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request_line" ADD CONSTRAINT "medicine_request_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_request_line" ADD CONSTRAINT "medicine_request_line_prescriptionLineId_fkey" FOREIGN KEY ("prescriptionLineId") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "patient_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale" ADD CONSTRAINT "pharmacy_sale_medicineRequestId_fkey" FOREIGN KEY ("medicineRequestId") REFERENCES "medicine_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale_line" ADD CONSTRAINT "pharmacy_sale_line_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "pharmacy_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale_line" ADD CONSTRAINT "pharmacy_sale_line_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale_line" ADD CONSTRAINT "pharmacy_sale_line_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "item_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_sale_line" ADD CONSTRAINT "pharmacy_sale_line_prescriptionLineId_fkey" FOREIGN KEY ("prescriptionLineId") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "pharmacy_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "sale_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_saleLineId_fkey" FOREIGN KEY ("saleLineId") REFERENCES "pharmacy_sale_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery" ADD CONSTRAINT "surgery_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_theatreId_fkey" FOREIGN KEY ("theatreId") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking" ADD CONSTRAINT "surgery_booking_patientPackageId_fkey" FOREIGN KEY ("patientPackageId") REFERENCES "patient_package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking_procedure" ADD CONSTRAINT "surgery_booking_procedure_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_booking_procedure" ADD CONSTRAINT "surgery_booking_procedure_surgeryId_fkey" FOREIGN KEY ("surgeryId") REFERENCES "surgery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_team_member" ADD CONSTRAINT "surgery_team_member_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "surgery_team_member" ADD CONSTRAINT "surgery_team_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "patient_contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_obtainedById_fkey" FOREIGN KEY ("obtainedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safety_checklist" ADD CONSTRAINT "safety_checklist_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anaesthesia_record" ADD CONSTRAINT "anaesthesia_record_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "surgery_booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anaesthesia_record" ADD CONSTRAINT "anaesthesia_record_anaesthetistId_fkey" FOREIGN KEY ("anaesthetistId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_request" ADD CONSTRAINT "service_request_orderedById_fkey" FOREIGN KEY ("orderedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

