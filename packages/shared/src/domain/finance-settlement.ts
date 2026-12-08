import type { FinanceSettlement } from "../entities/finance-settlement";
import type { FinanceTransaction } from "../entities/finance-transaction";
import { addCentsFractions, computeShareFraction, roundToCents, ZERO_CENTS } from "./finance-money";

const LEADING_MONTH = /^\d{4}-(?:0[1-9]|1[0-2])-/;

/**
 * An ISO date already opens with its month, and this runs per row per render — round-tripping it
 * through `parseISO` costs ~100×. An unreadable date still throws, so a card reports a failure
 * rather than quietly leaving the row out of the month's total.
 */
export function monthOfISO(isoDate: string): string {
  if (!LEADING_MONTH.test(isoDate)) throw new RangeError(`not an ISO date: ${isoDate}`);
  return isoDate.slice(0, 7);
}

export function selectSettlementRows<
  Row extends Pick<FinanceTransaction, "txnDate" | "isHousehold" | "isInternal">,
>(rows: readonly Row[], month: string): Row[] {
  return rows.filter(
    (row) => !row.isInternal && row.isHousehold && monthOfISO(row.txnDate) === month,
  );
}

type SettlementRow = Pick<FinanceTransaction, "amountCents" | "myShareBps" | "payer">;

export function computeHouseholdShareCents(rows: readonly SettlementRow[]): number {
  let total = ZERO_CENTS;
  for (const row of rows)
    total = addCentsFractions(total, computeShareFraction(-row.amountCents, row.myShareBps));
  return roundToCents(total);
}

export function computeOutstandingCents(
  rows: readonly SettlementRow[],
  carriedCents: number,
  paidCents: number,
): number {
  let ownerPaid = 0;
  for (const row of rows) if (row.payer === "me") ownerPaid -= row.amountCents;
  return ownerPaid - computeHouseholdShareCents(rows) + carriedCents - paidCents;
}

export function buildSettlementTransition(
  status: FinanceSettlement["status"],
  currentBalanceCents: number,
  today: string,
): Partial<FinanceSettlement> {
  return status === "open"
    ? { status }
    : { status, settledBalanceCents: currentBalanceCents, settledAt: today };
}
