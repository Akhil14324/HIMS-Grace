/** Money arithmetic. Exact decimals, rounded half up to paise. Pure. */
import { Prisma } from "@/generated/prisma/client";

export type Amount = Prisma.Decimal;
export type Numeric = Amount | number | string;
export const D = (value: Numeric) => new Prisma.Decimal(value);
export const ZERO = D(0);
export const paise = (value: Numeric): Amount => D(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export const sum = (values: Numeric[]): Amount => values.reduce<Amount>((t, v) => t.plus(v), ZERO);
export const rupees = (value: Numeric): string =>
  `₹${D(value).toNumber().toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface LineInput {
  quantity: Amount;
  unitPrice: Amount;
  /** Taken off by hand at the counter, before the payer's agreed discount. */
  discount?: Amount;
  payerDiscountPercent?: Amount;
  payerSharePercent?: Amount;
  /** How much of the quantity a package covers. */
  coveredQuantity?: Amount;
  /** The most the package pays for this line. */
  coveredLimit?: Amount | null;
  taxPercent: Amount;
  taxIncluded: boolean;
}

/** The amounts of one charge. They satisfy the database's rule that a charge adds up. */
export function lineAmounts(input: LineInput) {
  const gross = paise(input.quantity.times(input.unitPrice));
  const byHand = paise(input.discount ?? 0);
  const discountAmount = byHand.plus(paise(gross.minus(byHand).times(input.payerDiscountPercent ?? 0).div(100)));
  const net = gross.minus(discountAmount);
  let coveredAmount = input.coveredQuantity?.gt(0) ? paise(net.times(Prisma.Decimal.min(input.coveredQuantity, input.quantity)).div(input.quantity)) : ZERO;
  if (input.coveredLimit) coveredAmount = Prisma.Decimal.min(coveredAmount, paise(input.coveredLimit));
  const taxable = net.minus(coveredAmount);
  const rate = input.taxPercent.div(100);
  const taxAmount = input.taxIncluded ? taxable.minus(paise(taxable.div(rate.plus(1)))) : paise(taxable.times(rate));
  const total = input.taxIncluded ? taxable : taxable.plus(taxAmount);
  const payerAmount = paise(total.times(input.payerSharePercent ?? 0).div(100));
  return { discountAmount, coveredAmount, taxAmount, total, payerAmount, patientAmount: total.minus(payerAmount) };
}

type Money = Record<"unitPrice" | "discountAmount" | "coveredAmount" | "taxAmount" | "total" | "payerAmount" | "doctorShare", Amount> & { quantity: Amount; taxIncluded: boolean };

/** The negative amounts that take back part of a charge. Taking back the rest leaves exactly nothing. */
export function reversalAmounts(original: Money, earlier: Money[], quantity: Amount) {
  const left = (name: keyof Omit<Money, "taxIncluded">) => original[name].plus(sum(earlier.map((e) => e[name])));
  const last = quantity.gte(left("quantity"));
  const part = (name: "coveredAmount" | "taxAmount" | "total" | "payerAmount" | "doctorShare") =>
    (last ? left(name) : paise(original[name].times(quantity).div(original.quantity))).negated();
  const coveredAmount = part("coveredAmount");
  const taxAmount = part("taxAmount");
  const total = part("total");
  const payerAmount = part("payerAmount");
  const gross = paise(quantity.negated().times(original.unitPrice));
  // The discount takes up any paisa of rounding, so that the line still adds up.
  const discountAmount = gross.minus(coveredAmount).plus(original.taxIncluded ? ZERO : taxAmount).minus(total);
  return {
    quantity: quantity.negated(), unitPrice: original.unitPrice, discountAmount, coveredAmount, taxAmount, total,
    payerAmount, patientAmount: total.minus(payerAmount), doctorShare: part("doctorShare"),
  };
}
