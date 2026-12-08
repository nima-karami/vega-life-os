import type { FinanceMerchant } from "../entities/finance-merchant";
import type { FinanceTransaction } from "../entities/finance-transaction";
import { normalizeMerchant } from "./finance-merchant-pattern";
import { uid } from "./id";

export function planMerchantFiling(
  rows: readonly Pick<FinanceTransaction, "id" | "description" | "txnDate">[],
  categoryId: string,
  merchants: readonly FinanceMerchant[],
  createMerchant: (patch: Partial<FinanceMerchant>) => FinanceMerchant,
) {
  const known = new Map(merchants.map((merchant) => [merchant.pattern, merchant]));
  const taught = new Map<string, FinanceMerchant>();
  const merchantIdByRow = new Map<string, string>();

  for (const row of rows) {
    const pattern = normalizeMerchant(row.description);
    const prior = taught.get(pattern) ?? known.get(pattern);
    const merchant = prior
      ? { ...prior, defaultCategoryId: categoryId }
      : createMerchant({
          pattern,
          displayName: pattern,
          timesSeen: 1,
          lastSeenAt: row.txnDate,
          defaultCategoryId: categoryId,
        });
    taught.set(pattern, merchant);
    merchantIdByRow.set(row.id, merchant.id);
  }

  const priorRows = [...taught.keys()].map((pattern) => known.get(pattern));
  return { merchants: [...taught.values()], priorRows, merchantIdByRow };
}

export const buildMerchant = (patch: Partial<FinanceMerchant>): FinanceMerchant => ({
  id: patch.id ?? uid("fmer_"),
  pattern: patch.pattern ?? "",
  displayName: patch.displayName ?? "",
  defaultCategoryId: patch.defaultCategoryId ?? null,
  defaultSpreadMonths: patch.defaultSpreadMonths ?? 1,
  timesSeen: patch.timesSeen ?? 0,
  timesShared: patch.timesShared ?? 0,
  lastSeenAt: patch.lastSeenAt ?? null,
  updatedAt: "",
  fieldUpdatedAt: {},
});
