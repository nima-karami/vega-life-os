import {
  buildMerchant,
  buildSettlementTransition,
  computeOutstandingCents,
  deriveAccountSlug,
  deriveSettlementPhase,
  FULL_SHARE_BPS,
  planMerchantFiling,
  resolveStoredShare,
  resolveTransactionSharing,
  selectFreezeAction,
  selectSettlementRows,
  shiftISO,
} from "@vega/shared";
import type { ChangeSet } from "../../../core/change-set";
import { ToolError } from "../../../core/tool-error";
import type { McpClock } from "../mcp-context";
import { getLoaded, type LoadedDataset } from "./dataset-loader";
import { buildCheck, buildClaimGuard, buildGuard, buildInsert, buildUpdate } from "./plan-support";

type FinanceRecord = Record<string, unknown> & { id: string };

export function planFinanceAccountSlug(
  dataset: LoadedDataset,
  record: FinanceRecord,
  prior?: Record<string, unknown>,
) {
  if (prior) {
    if (prior.slug !== record.slug)
      throw new ToolError("BAD_REQUEST", "financeAccounts.slug is fixed after creation");
    return { record, guards: [] };
  }
  const accounts = getLoaded(dataset, "financeAccounts").rows;
  const name = typeof record.displayName === "string" ? record.displayName : "";
  const slug = typeof record.slug === "string" ? record.slug : deriveAccountSlug(name, accounts);
  if (accounts.some((account) => account.slug === slug))
    throw new ToolError("CONFLICT", "financeAccounts.slug is already in use");
  return {
    record: { ...record, slug },
    guards: [buildClaimGuard("financeAccounts", "slug", slug, record.id)],
  };
}

export function planTransactionFiling(
  dataset: LoadedDataset,
  record: FinanceRecord,
  patch: Record<string, unknown>,
  prior?: Record<string, unknown>,
): { record: FinanceRecord; related: ChangeSet } {
  const share = typeof record.myShareBps === "number" ? record.myShareBps : FULL_SHARE_BPS;
  const sharing = resolveTransactionSharing(
    {
      payer: record.payer === "partner" ? "partner" : "me",
      isHousehold: record.isHousehold === true,
      myShareBps: share,
    },
    prior?.isHousehold !== true && patch.myShareBps === undefined,
  );
  const next = {
    ...record,
    ...sharing,
    myShareBps: resolveStoredShare(sharing.isHousehold, sharing.myShareBps),
  };
  const categoryId = patch.categoryId;
  if (typeof categoryId !== "string")
    return { record: next, related: { operations: [], guards: [] } };

  const merchants = getLoaded(dataset, "financeMerchants");
  // The app teaches from the description and date the row had when the edit began.
  const source = prior ?? record;
  const plan = planMerchantFiling(
    [
      {
        id: record.id,
        description: typeof source.description === "string" ? source.description : "",
        txnDate: typeof source.txnDate === "string" ? source.txnDate : "",
      },
    ],
    categoryId,
    merchants.rows,
    buildMerchant,
  );
  const [merchant] = plan.merchants;
  const [existing] = plan.priorRows;
  return {
    record: { ...next, merchantId: merchant.id },
    related: {
      operations: [
        existing
          ? buildUpdate("financeMerchants", merchants, merchant)
          : buildInsert("financeMerchants", merchants, merchant),
      ],
      guards: existing
        ? []
        : [buildClaimGuard("financeMerchants", "pattern", merchant.pattern, merchant.id)],
    },
  };
}

export function planSettlementTransition(
  dataset: LoadedDataset,
  record: FinanceRecord,
  patch: Record<string, unknown>,
  clock: McpClock,
  prior?: Record<string, unknown>,
): { record: FinanceRecord; related: ChangeSet } {
  const related: ChangeSet = { operations: [], guards: [] };
  if (patch.status === "open") {
    return {
      record: {
        ...record,
        ...buildSettlementTransition("open", 0, clock.today),
        settledAt: prior?.settledAt ?? null,
        settledBalanceCents: prior?.settledBalanceCents ?? null,
      },
      related,
    };
  }
  if (patch.status === "settled") return planSettlementFreeze(dataset, record, clock, prior);
  if (
    ("settledAt" in patch || "settledBalanceCents" in patch) &&
    (patch.settledAt != null || patch.settledBalanceCents != null || prior?.status === "settled")
  )
    throw new ToolError(
      "BAD_REQUEST",
      "financeSettlements: set status to settled to freeze the balance and date",
    );
  return { record, related };
}

function planSettlementFreeze(
  dataset: LoadedDataset,
  record: FinanceRecord,
  clock: McpClock,
  prior?: Record<string, unknown>,
) {
  const month = String(record.month);
  const snapshot = planSettlementSnapshot(dataset, month);
  const rows = selectSettlementRows(snapshot.monthRows, month);
  const storedSnapshot = readSettlementSnapshot(prior);
  const carried = typeof record.carriedDeltaCents === "number" ? record.carriedDeltaCents : 0;
  const paid = typeof record.paidCents === "number" ? record.paidCents : 0;
  const outstanding = computeOutstandingCents(rows, carried, paid);
  const currentBalance = outstanding + paid;
  const frozenBalance = storedSnapshot.settledBalanceCents;
  const phase = deriveSettlementPhase(
    storedSnapshot.status === "settled" && frozenBalance !== null,
    frozenBalance === null ? 0 : currentBalance - frozenBalance,
    outstanding,
  );
  const freezeAction = selectFreezeAction({ phase, householdRowCount: rows.length });
  const transition =
    freezeAction === null
      ? storedSnapshot
      : buildSettlementTransition("settled", currentBalance, clock.today);
  return { record: { ...record, ...transition }, related: snapshot.related };
}

function readSettlementSnapshot(prior?: Record<string, unknown>) {
  return {
    status: prior?.status === "settled" ? "settled" : "open",
    settledAt: typeof prior?.settledAt === "string" ? prior.settledAt : null,
    settledBalanceCents:
      typeof prior?.settledBalanceCents === "number" ? prior.settledBalanceCents : null,
  };
}

function planSettlementSnapshot(dataset: LoadedDataset, month: string) {
  const transactions = getLoaded(dataset, "financeTransactions");
  const monthRows = transactions.rows.filter((row) => row.txnDate.startsWith(`${month}-`));
  const idsByDate = new Map<string, string[]>();
  const monthStart = `${month}-01`;
  idsByDate.set(monthStart, []);
  for (let offset = 1; offset < 31; offset += 1) {
    const date = shiftISO(monthStart, offset);
    if (!date.startsWith(`${month}-`)) break;
    idsByDate.set(date, []);
  }
  for (const row of monthRows) {
    const ids = idsByDate.get(row.txnDate);
    if (ids) ids.push(row.id);
    else idsByDate.set(row.txnDate, [row.id]);
  }
  const guards = Array.from(idsByDate, ([date, ids]) =>
    buildGuard("financeTransactions", "txnDate", date, ids),
  );
  const operations = monthRows.map((row) =>
    buildCheck("financeTransactions", transactions, row.id),
  );
  return { monthRows, related: { operations, guards } };
}
