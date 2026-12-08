import { describe, expect, it } from "vitest";
import { deriveAccountSlug } from "../finance-account-slug";
import { buildMerchant, planMerchantFiling } from "../finance-filing";
import {
  buildSettlementTransition,
  computeOutstandingCents,
  deriveSettlementPhase,
  selectFreezeAction,
  selectSettlementRows,
} from "../finance-settlement";
import { resolveStoredShare, resolveTransactionSharing } from "../finance-sharing";

describe("shared finance writes", () => {
  it("shares partner spend and offers an even split without overriding a custom share", () => {
    const expense = { payer: "partner", isHousehold: false, myShareBps: 10000 } as const;
    expect(resolveTransactionSharing(expense, true)).toEqual({
      isHousehold: true,
      myShareBps: 5000,
    });
    expect(resolveTransactionSharing({ ...expense, myShareBps: 2500 }, true).myShareBps).toBe(2500);
    expect(resolveTransactionSharing(expense, false).myShareBps).toBe(10000);
  });

  it("derives a stable unique slug from an account name", () => {
    expect(deriveAccountSlug(" Café Épargne ", [{ slug: "cafe-epargne" }])).toBe("cafe-epargne-2");
  });

  it("teaches an existing merchant without overwriting the other learned fields", () => {
    const merchant = buildMerchant({ id: "merchant", pattern: "COFFEE", timesSeen: 3 });
    const result = planMerchantFiling(
      [{ id: "row", description: "Coffee 12345", txnDate: "2026-12-08" }],
      "food",
      [merchant],
      buildMerchant,
    );
    expect(result.merchants).toEqual([{ ...merchant, defaultCategoryId: "food" }]);
    expect(result.priorRows).toEqual([merchant]);
    expect(result.merchantIdByRow.get("row")).toBe("merchant");
  });

  it("freezes the selected month's exact balance and preserves its snapshot on reopen", () => {
    const expense = {
      payer: "me",
      amountCents: -1,
      myShareBps: 5000,
      txnDate: "2026-12-08",
      isHousehold: true,
      isInternal: false,
    } as const;
    const rows = selectSettlementRows(
      [expense, expense, { ...expense, txnDate: "2026-11-08" }, { ...expense, isInternal: true }],
      "2026-12",
    );
    expect(rows).toHaveLength(2);
    const balance = computeOutstandingCents(rows, 5, 0);
    expect(buildSettlementTransition("settled", balance, "2026-12-08")).toEqual({
      status: "settled",
      settledBalanceCents: 6,
      settledAt: "2026-12-08",
    });
    expect(buildSettlementTransition("open", balance, "2026-12-08")).toEqual({ status: "open" });
  });
});

it("stores full share on personal rows while preserving shared percentages", () => {
  expect(resolveStoredShare(false, 2500)).toBe(10000);
  expect(resolveStoredShare(true, 2500)).toBe(2500);
});

it("offers a freeze only when an open month has rows or its frozen balance was amended", () => {
  expect(selectFreezeAction({ phase: "open", householdRowCount: 0 })).toBeNull();
  expect(selectFreezeAction({ phase: "open", householdRowCount: 1 })).toBe("settle");
  const unchanged = deriveSettlementPhase(true, 0, 100);
  const paidOff = deriveSettlementPhase(true, 50, 0);
  const amended = deriveSettlementPhase(true, 50, 100);
  expect(selectFreezeAction({ phase: unchanged, householdRowCount: 1 })).toBeNull();
  expect(selectFreezeAction({ phase: paidOff, householdRowCount: 1 })).toBeNull();
  expect(selectFreezeAction({ phase: amended, householdRowCount: 1 })).toBe("resettle");
});
