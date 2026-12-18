import { Decimal, roundCurrency } from "@oysta/shared";

export type AgeingBucket = "CURRENT" | "DAYS_1_30" | "DAYS_31_60" | "DAYS_61_90" | "OVER_90";

/**
 * CR1: Approved outstanding = validated invoice gross - allocated payments - applied credits.
 * Payment approval alone never reduces outstanding.
 */
export function computeInvoiceOutstanding(input: {
  grossPayable: Decimal.Value;
  allocatedPaid: Decimal.Value;
  appliedCredit: Decimal.Value;
}): string {
  const outstanding = new Decimal(input.grossPayable)
    .minus(input.allocatedPaid)
    .minus(input.appliedCredit);
  return roundCurrency(Decimal.max(0, outstanding)).toFixed(2);
}

export function classifyAgeingBucket(dueDate: Date, asOfDate: Date): AgeingBucket {
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysOverdue = Math.floor((asOfDate.getTime() - dueDate.getTime()) / msPerDay);
  if (daysOverdue <= 0) return "CURRENT";
  if (daysOverdue <= 30) return "DAYS_1_30";
  if (daysOverdue <= 60) return "DAYS_31_60";
  if (daysOverdue <= 90) return "DAYS_61_90";
  return "OVER_90";
}
