/** Words for the billing screens and prints. Pure. */
import type { ApprovalKind, ApprovalStatus, BillHeading, ClaimStatus, ConsultationKind, PaymentKind, PaymentMode } from "@/generated/prisma/client";

export const KIND_LABEL: Record<ConsultationKind, string> = {
  FIRST: "First visit", FOLLOW_UP: "Follow-up", EMERGENCY: "Emergency", INPATIENT: "In-patient visit", CROSS: "Cross consultation",
};
/** What a counter may choose. */
export const COUNTER_KINDS: ConsultationKind[] = ["FIRST", "FOLLOW_UP", "EMERGENCY"];
export const HEADING_LABEL: Record<BillHeading, string> = {
  ADMISSION: "Admission", BED: "Bed", CONSULTATION: "Consultation", CROSS_CONSULTATION: "Cross consultation", INVESTIGATION: "Tests and scans", SERVICE: "Services", PHARMACY: "Pharmacy",
  CONSUMABLE: "Consumables", SURGERY: "Surgery", PACKAGE: "Packages", OTHER: "Other",
};
export const MODE_LABEL: Record<PaymentMode, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card", BANK: "Bank transfer", CHEQUE: "Cheque" };
export const PAYMENT_LABEL: Record<PaymentKind, string> = { ADVANCE: "Advance", SETTLEMENT: "Payment", REFUND: "Refund" };
export const APPROVAL_LABEL: Record<ApprovalKind, string> = {
  CONCESSION: "Concession", DUE: "Due", REFUND: "Refund", CANCELLATION: "Cancellation", CREDIT_LIMIT: "Credit limit", DISCHARGE_OVERRIDE: "Discharge without settling",
};
export const APPROVAL_STATUS: Record<ApprovalStatus, string> = { PENDING: "Waiting", APPROVED: "Approved", REFUSED: "Refused", USED: "Approved and used", WITHDRAWN: "Withdrawn" };
export const CLAIM_LABEL: Record<ClaimStatus, string> = {
  PREAUTH_REQUESTED: "Pre-authorisation asked", PREAUTH_APPROVED: "Pre-authorised", SUBMITTED: "Claim sent", SETTLED: "Settled", REJECTED: "Rejected",
};
