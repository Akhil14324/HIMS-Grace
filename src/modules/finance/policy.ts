/** Names of the accounts module. Pure. */
import type { PaymentMode, VoucherStatus } from "@/generated/prisma/client";

export const VOUCHER_LABEL: Record<VoucherStatus, string> = { REQUESTED: "Waiting for approval", APPROVED: "Paid", REFUSED: "Refused", CANCELLED: "Cancelled" };
/** How a hospital pays its suppliers. */
export const PAY_MODES = { BANK: "Bank transfer", CHEQUE: "Cheque", UPI: "UPI", CARD: "Card", CASH: "Cash" } as const satisfies Partial<Record<PaymentMode, string>>;
